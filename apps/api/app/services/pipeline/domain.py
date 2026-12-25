"""Dictionary-gated drug resolution and the clinical domain write."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, time
from decimal import Decimal
from zoneinfo import ZoneInfo

from app.models.domain import (
    Diagnosis,
    Document,
    Encounter,
    EncounterDocument,
    Prescription,
    PrescriptionItem,
    SymptomObservation,
)
from app.models.enums import DoseScope, DoseSource, ReviewStatus, SourceType
from app.services.ai.extractor import STRUCTURING_SOURCE_AI
from app.services.drug_candidates import upsert_candidate
from app.services.drugs import (
    calculate_dose,
    find_effective_specification,
    raw_identity_verifiable,
    resolve_drug_with_suggestion,
)
from app.services.legacy_structuring import STRUCTURING_SOURCE_LLM
from app.services.parsers.types import ParsedDocument
from app.services.pipeline.types import DrugResolution, _issue

# Structuring sources that must never be stored/displayed as physician records.
_AI_STRUCTURING_SOURCES = {STRUCTURING_SOURCE_LLM, STRUCTURING_SOURCE_AI}


class DomainWriteMixin:
    """Drug identity resolution and Encounter / Prescription creation.

    Mixed into ``PipelineService``, which owns ``self.session`` /
    ``self.settings`` and supplies the methods of the sibling mixins.
    """

    def _resolve_prescription_drugs(
        self, parsed: ParsedDocument, document_id: uuid.UUID
    ) -> tuple[dict[int, DrugResolution], list[dict]]:
        """Dictionary-gated identity resolution (Phase 6.2 semantics).

        A traceable raw name without a canonical mapping is a coverage gap:
        the item is stored as ``normalization_status='pending'`` and a
        PENDING candidate is created/reused (usage + evidence accumulate) so
        the user confirms each new herb exactly once. Blocking is reserved
        for items whose raw identity itself is unproven — not traceable to
        the cited OCR evidence, or suspected garbled/non-drug.

        Runs even when other blocking issues exist: candidates are reference
        data, so the bootstrap list stays complete across cases.
        """

        resolutions: dict[int, DrugResolution] = {}
        blocking: list[dict] = []
        for index, item in enumerate(parsed.prescription_items):
            resolved = resolve_drug_with_suggestion(
                self.session,
                item.raw_drug_name,
                item.processing_method,
                item.suggested_canonical_name,
            )
            if resolved.dictionary is not None:
                resolutions[index] = DrugResolution(resolved, "normalized")
                continue
            if not raw_identity_verifiable(item.raw_drug_name, item.original_text):
                resolutions[index] = DrugResolution(resolved, "unverifiable")
                blocking.append(
                    _issue(
                        "DRUG_IDENTITY_UNVERIFIABLE", f"prescription.items[{index}].raw_drug_name"
                    )
                )
                continue
            resolutions[index] = DrugResolution(resolved, "pending")
            upsert_candidate(
                self.session,
                raw_name=item.raw_drug_name,
                suggested_canonical=item.suggested_canonical_name,
                suggested_processing=item.processing_method,
                evidence_text=item.original_text,
                source_document_id=document_id,
            )
        return resolutions, blocking

    def _create_domain(
        self,
        document: Document,
        parsed: ParsedDocument,
        patient,
        drug_resolutions: dict[int, DrugResolution],
    ) -> Encounter:
        if parsed.encounter_date is None:
            # Unreachable: ENCOUNTER_DATE_MISSING blocks before domain creation.
            raise ValueError("Encounter date missing after validation")
        encounter_at = datetime.combine(
            parsed.encounter_date,
            time.min,
            tzinfo=ZoneInfo(self.settings.app_timezone),
        ).astimezone(UTC)
        # AI-structured encounters carry ai_normalized provenance on every
        # clinical assertion; the deterministic-parser path stays
        # physician_record. AI output is never presented as a physician record.
        ai_structured = parsed.structuring_source in _AI_STRUCTURING_SOURCES
        encounter = Encounter(
            patient_id=patient.id,
            primary_document_id=document.id,
            hospital=parsed.hospital,
            department=parsed.department,
            physician=parsed.physician,
            encounter_at=encounter_at,
            age_at_encounter=parsed.age
            if parsed.age is not None and 0 <= parsed.age <= 130
            else None,
            chief_complaint_raw=parsed.chief_complaint,
            present_illness_raw=parsed.present_illness,
            past_history_raw=parsed.past_history,
            allergy_raw=parsed.allergy,
            vital_signs_raw=parsed.vital_signs,
            advice_raw=parsed.advice,
            treatment_record_raw=parsed.treatment_record,
            raw_source_type=(
                SourceType.AI_NORMALIZED if ai_structured else SourceType.PHYSICIAN_RECORD
            ),
        )
        self.session.add(encounter)
        self.session.flush()
        self.session.add(
            EncounterDocument(encounter_id=encounter.id, document_id=document.id, role="primary")
        )

        for parsed_symptom in parsed.symptoms:
            self.session.add(
                SymptomObservation(
                    encounter_id=encounter.id,
                    symptom_raw=parsed_symptom.raw,
                    symptom_normalized=parsed_symptom.normalized,
                    status=parsed_symptom.status,
                    trend=parsed_symptom.trend,
                    source_type=(
                        SourceType.AI_NORMALIZED if ai_structured else SourceType.PHYSICIAN_RECORD
                    ),
                    confidence=Decimal("0.9500"),
                    evidence_document_id=document.id,
                    normalization_version=parsed.parser_version,
                )
            )
        for parsed_diagnosis in parsed.diagnoses:
            self.session.add(
                Diagnosis(
                    encounter_id=encounter.id,
                    diagnosis_type=parsed_diagnosis.diagnosis_type,
                    name_raw=parsed_diagnosis.raw,
                    name_normalized=parsed_diagnosis.normalized,
                    is_primary=parsed_diagnosis.is_primary,
                    source_type=(
                        SourceType.AI_NORMALIZED if ai_structured else SourceType.PHYSICIAN_RECORD
                    ),
                    confidence=Decimal("0.9700"),
                    evidence_document_id=document.id,
                    normalization_version=parsed.parser_version,
                )
            )

        if parsed.prescription_items or parsed.raw_instruction_text or parsed.total_decoctions:
            prescription = Prescription(
                encounter_id=encounter.id,
                evidence_document_id=document.id,
                total_decoctions=parsed.total_decoctions,
                raw_instruction_text=parsed.raw_instruction_text,
                source_type=(
                    SourceType.AI_NORMALIZED if ai_structured else SourceType.PHYSICIAN_RECORD
                ),
            )
            self.session.add(prescription)
            self.session.flush()
            for line_number, parsed_item in enumerate(parsed.prescription_items, start=1):
                # Identity was resolved pre-commit via the DrugDictionary;
                # only "normalized" and "pending" items reach this loop —
                # "unverifiable" raw identity blocks the whole document.
                resolution = drug_resolutions[line_number - 1]
                normalized = resolution.result
                pending = resolution.status == "pending"
                specification = None
                dose_source = DoseSource.UNKNOWN
                if parsed_item.explicit_package_dose_g is not None:
                    dose_source = DoseSource.EXPLICIT
                elif normalized.dictionary is not None and parsed_item.original_package_unit:
                    specification = find_effective_specification(
                        self.session,
                        hospital=parsed.hospital,
                        dictionary_id=normalized.dictionary.id,
                        processing_method=normalized.processing_method,
                        normalized_package_unit=parsed_item.normalized_package_unit or "package",
                        encounter_date=parsed.encounter_date,
                    )
                    if specification is not None:
                        dose_source = DoseSource.HOSPITAL_SPEC
                calculated = calculate_dose(
                    parsed_item.explicit_package_dose_g,
                    parsed_item.package_count,
                    specification,
                )
                if calculated is None and parsed_item.is_direct_gram_dose:
                    calculated = parsed_item.explicit_package_dose_g
                item = PrescriptionItem(
                    prescription_id=prescription.id,
                    line_number=line_number,
                    original_text=parsed_item.original_text,
                    is_basic_drug=parsed_item.is_basic_drug,
                    raw_drug_name=parsed_item.raw_drug_name,
                    drug_dictionary_id=(
                        normalized.dictionary.id if normalized.dictionary else None
                    ),
                    canonical_drug_name=(
                        normalized.canonical_name if normalized.dictionary else None
                    ),
                    ai_suggested_canonical_name=(
                        parsed_item.suggested_canonical_name if pending else None
                    ),
                    normalization_status="pending" if pending else "normalized",
                    processing_method=normalized.processing_method,
                    explicit_package_dose_g=parsed_item.explicit_package_dose_g,
                    package_count=parsed_item.package_count,
                    original_package_unit=parsed_item.original_package_unit,
                    normalized_package_unit=parsed_item.normalized_package_unit,
                    calculated_dose_g=calculated,
                    dose_source=dose_source,
                    dose_scope=DoseScope.PER_DECOCTION,
                    hospital_specification_id=(specification.id if specification else None),
                    parser_version=parsed.parser_version,
                    normalization_version=self.settings.drug_dictionary_version,
                    confidence=normalized.confidence,
                    review_status=ReviewStatus.RESOLVED,
                )
                self.session.add(item)
                self.session.flush()
                if pending:
                    item.review_status = ReviewStatus.OPEN
                    self._review(
                        document=document,
                        encounter_id=encounter.id,
                        prescription_item_id=item.id,
                        issue_code="UNKNOWN_DRUG",
                        field_path=f"prescription.items[{line_number - 1}].raw_drug_name",
                        observed={
                            "original_text": parsed_item.original_text,
                            "ai_suggested_canonical_name": parsed_item.suggested_canonical_name,
                        },
                    )
                if (
                    parsed_item.package_count is not None
                    and parsed_item.original_package_unit is None
                ):
                    item.review_status = ReviewStatus.OPEN
                    self._review(
                        document=document,
                        encounter_id=encounter.id,
                        prescription_item_id=item.id,
                        issue_code="PACKAGE_UNIT_MISSING_IN_OCR",
                        field_path=f"prescription.items[{line_number - 1}].package_count",
                        observed={
                            "package_count_candidate": str(parsed_item.package_count),
                            "original_package_unit": None,
                        },
                    )
                if (
                    parsed_item.explicit_package_dose_g is None
                    and parsed_item.package_count is not None
                    and specification is None
                ):
                    item.review_status = ReviewStatus.OPEN
                    self._review(
                        document=document,
                        encounter_id=encounter.id,
                        prescription_item_id=item.id,
                        issue_code="HOSPITAL_SPECIFICATION_UNKNOWN",
                        field_path=f"prescription.items[{line_number - 1}].calculated_dose_g",
                        observed={
                            "drug": normalized.canonical_name or parsed_item.raw_drug_name,
                            "package_count": str(parsed_item.package_count),
                            "original_package_unit": parsed_item.original_package_unit,
                        },
                    )

        patient.first_encounter_at = (
            encounter_at
            if patient.first_encounter_at is None
            else min(patient.first_encounter_at, encounter_at)
        )
        patient.last_encounter_at = (
            encounter_at
            if patient.last_encounter_at is None
            else max(patient.last_encounter_at, encounter_at)
        )
        patient.row_version += 1
        self.session.flush()
        return encounter
