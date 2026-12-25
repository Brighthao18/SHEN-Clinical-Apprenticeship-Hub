"""OCR text -> ParsedDocument: AI extraction, legacy parsers, vision re-read.

The clinical-extraction, legacy-structuring and vision-verification providers
are resolved through this module's ``get_*_provider`` names; tests and
``scripts/run_ai_extractor_validation.py`` substitute them here.
"""

from __future__ import annotations

import contextlib
import hashlib
import logging
import mimetypes
from pathlib import Path

from app.models.domain import Document, VisionVerification
from app.models.enums import DiagnosisType, Sex
from app.services.ai.extractor import (
    ClinicalExtractionRejected,
    extraction_to_parsed_document,
    get_clinical_extraction_provider,
    validate_clinical_extraction,
)
from app.services.ai.vision_verifier import (
    SOURCE_AI_VISUAL_VERIFICATION,
    VISION_ELIGIBLE_ISSUE_CODES,
    VisionVerificationProviderError,
    VisionVerificationRejected,
    apply_vision_verifications,
    build_vision_field_requests,
    get_vision_verification_provider,
    parse_vision_verification_response,
)
from app.services.audit import append_audit_event
from app.services.legacy_structuring import (
    STRUCTURING_SOURCE_LLM,
    LegacyStructuringRejected,
    get_legacy_structuring_provider,
    validate_legacy_structuring,
)
from app.services.parsers.detector import CURRENT_TEMPLATE, LEGACY_TEMPLATE
from app.services.parsers.jnu import JNUHospitalOutpatientParser, JNUParserError
from app.services.parsers.jnu_legacy import CANONICAL_HOSPITAL as LEGACY_CANONICAL_HOSPITAL
from app.services.parsers.jnu_legacy import JNULegacyParserError, JNULegacyPrescriptionParser
from app.services.parsers.types import ParsedDiagnosis, ParsedDocument, ParsedPrescriptionItem
from app.services.pipeline.types import _AIStructuringOutcome
from app.services.storage import get_storage

# Same logger as the package module: records keep the name app.services.pipeline.
logger = logging.getLogger("app.services.pipeline")


class StructuringMixin:
    """Structuring stage and its AI / vision fallbacks.

    Mixed into ``PipelineService``, which owns ``self.session`` /
    ``self.settings`` and supplies the methods of the sibling mixins.
    """

    def _parse_for_template(
        self, template: str, document: Document
    ) -> tuple[ParsedDocument | None, str | None]:
        """Run exactly the parser owning this template; never cross-hack."""

        ocr_text = document.ocr_text or ""
        if template == CURRENT_TEMPLATE:
            try:
                return JNUHospitalOutpatientParser().parse(ocr_text), None
            except JNUParserError:
                return None, "JNU_PARSER_INCOMPLETE"
        if template == LEGACY_TEMPLATE:
            try:
                return JNULegacyPrescriptionParser().parse(ocr_text), None
            except JNULegacyParserError:
                return self._legacy_structured_or_failure(ocr_text)
        return None, "UNSUPPORTED_TEMPLATE"

    def _structure_document(
        self, template: str, document: Document
    ) -> _AIStructuringOutcome:
        """AI-primary structuring; deterministic parsers stay as fallback."""

        if self.settings.ai_extraction_enabled:
            return self._structure_with_ai(template, document)
        parsed, failure_code = self._parse_for_template(template, document)
        return _AIStructuringOutcome(parsed=parsed, failure_code=failure_code)

    def _structure_with_ai(self, template: str, document: Document) -> _AIStructuringOutcome:
        """Unified ClinicalAIExtractor path for current and legacy layouts.

        The provider payload must pass the strict schema, confidence floor,
        and OCR-evidence gates before it becomes candidate facts; the AI
        never writes to the database directly.
        """

        ocr_text = document.ocr_text or ""
        try:
            provider = get_clinical_extraction_provider()
            payload = provider.extract(ocr_text)
            extraction = validate_clinical_extraction(payload, ocr_text)
        except ClinicalExtractionRejected as exc:
            return _AIStructuringOutcome(failure_code=exc.issue_code)
        parsed = extraction_to_parsed_document(
            extraction,
            template=template,
            parser_version=f"ai-clinical/{self.settings.ai_extractor_version}",
        )
        return _AIStructuringOutcome(parsed=parsed, payload=payload)

    def _second_pass_verification(
        self,
        ocr_text: str,
        payload: dict,
        issue_codes: list[str],
        template: str,
    ) -> _AIStructuringOutcome:
        """One verification call against the original OCR after blocking issues."""

        try:
            provider = get_clinical_extraction_provider()
            corrected = provider.verify(ocr_text, payload, issue_codes)
            if corrected is None:
                return _AIStructuringOutcome()
            extraction = validate_clinical_extraction(corrected, ocr_text)
        except ClinicalExtractionRejected as exc:
            return _AIStructuringOutcome(failure_code=exc.issue_code)
        parsed = extraction_to_parsed_document(
            extraction,
            template=template,
            parser_version=f"ai-clinical/{self.settings.ai_extractor_version}",
        )
        return _AIStructuringOutcome(parsed=parsed, payload=corrected)

    def _vision_verification_fallback(
        self,
        document: Document,
        parsed: ParsedDocument,
        blocking_issues: list[dict],
    ) -> ParsedDocument:
        """One constrained image re-read for OCR-source incompleteness.

        Runs at most once per ingestion attempt, only for whitelisted
        blocking codes, and only when both the capability flag and the
        backend-only image-upload switch are enabled. Fail-closed on every
        path: an unclear read, a contract violation, or a provider error
        leaves the blocking issues untouched (terminal UNRESOLVED).
        """

        issue_codes = [issue["issue_code"] for issue in blocking_issues]
        eligible = [code for code in issue_codes if code in VISION_ELIGIBLE_ISSUE_CODES]
        if not eligible:
            return parsed
        provider = get_vision_verification_provider()
        if provider is None:
            return parsed
        requests = build_vision_field_requests(parsed, eligible)
        if not requests:
            return parsed

        provider_name = getattr(provider, "name", "unknown")
        provider_model = self.settings.ai_vision_provider_model
        describe = getattr(provider, "describe", None)
        if describe is not None:
            with contextlib.suppress(Exception):  # record metadata only
                provider_name, provider_model = describe()

        image_path = Path(get_storage().path_for(document.original_file_path))
        image_bytes = image_path.read_bytes()
        media_type = mimetypes.guess_type(image_path.name)[0] or "image/jpeg"
        requested = [
            {"field_path": request.field_path, "kind": request.kind} for request in requests
        ]
        record = VisionVerification(
            document_id=document.id,
            attempt=1,
            provider=provider_name,
            model=provider_model,
            image_sha256=hashlib.sha256(image_bytes).hexdigest(),
            image_reference=document.original_file_path,
            issue_codes=eligible,
            requested_fields=requested,
            response={},
            applied_fields=[],
            status="unresolvable",
            source=SOURCE_AI_VISUAL_VERIFICATION,
        )
        self.session.add(record)
        applied_fields: list[dict] = []
        try:
            response_payload = provider.verify_fields(image_bytes, media_type, requests)
            record.response = response_payload
            verification = parse_vision_verification_response(response_payload)
            parsed, applied_fields = apply_vision_verifications(
                parsed, requests, verification
            )
            record.applied_fields = applied_fields
            record.status = (
                "applied" if any(f["applied"] for f in applied_fields) else "unresolvable"
            )
        except VisionVerificationRejected as exc:
            record.status = "rejected"
            logger.info(
                "vision verification rejected",
                extra={"document_id": str(document.id), "reason_code": str(exc)[:120]},
            )
        except VisionVerificationProviderError as exc:
            record.status = "provider_error"
            logger.info(
                "vision verification provider error",
                extra={"document_id": str(document.id), "reason_code": str(exc)[:120]},
            )
        append_audit_event(
            self.session,
            action="pipeline.vision_verification",
            entity_type="document",
            entity_id=document.id,
            after_redacted={
                "status": record.status,
                "issue_codes": eligible,
                "requested_fields": [entry["field_path"] for entry in requested],
                "applied_fields": [
                    entry["field_path"] for entry in applied_fields if entry["applied"]
                ],
                "provider": provider_name,
                "model": provider_model,
                "image_sha256": record.image_sha256,
                "source": SOURCE_AI_VISUAL_VERIFICATION,
            },
        )
        return parsed

    def _legacy_structured_or_failure(
        self, ocr_text: str
    ) -> tuple[ParsedDocument | None, str | None]:
        """LLM-assisted legacy structuring; disabled unless explicitly enabled.

        The structured payload re-enters the same validation gates below;
        provider confidence alone never produces an auto-accept.
        """

        provider = get_legacy_structuring_provider()
        if provider is None:
            return None, "LEGACY_PARSER_INCOMPLETE"
        try:
            structured = validate_legacy_structuring(provider.structure(ocr_text))
        except LegacyStructuringRejected as exc:
            return None, exc.issue_code
        items = [
            ParsedPrescriptionItem(
                original_text=item.original_text,
                is_basic_drug=False,
                raw_drug_name=item.raw_drug_name,
                processing_method=item.processing_method,
                explicit_package_dose_g=item.explicit_dose_g,
                package_count=item.package_count,
                original_package_unit=item.package_unit,
                normalized_package_unit="package" if item.package_unit else None,
                is_direct_gram_dose=item.package_count is None,
            )
            for item in structured.items
        ]
        warnings: list[str] = []
        if structured.real_name is None:
            warnings.append("PATIENT_NAME_MISSING")
        if structured.medical_record_number is None:
            warnings.append("MEDICAL_RECORD_NUMBER_MISSING")
        if structured.sex == "unknown":
            warnings.append("SEX_UNKNOWN")
        parsed = ParsedDocument(
            template=LEGACY_TEMPLATE,
            parser_version=self.settings.jnu_legacy_parser_version,
            hospital=LEGACY_CANONICAL_HOSPITAL,
            real_name=structured.real_name,
            sex=Sex(structured.sex),
            age=structured.age,
            encounter_date=structured.encounter_date,
            medical_record_number=structured.medical_record_number,
            department=structured.department,
            physician=structured.physician,
            chief_complaint=None,
            present_illness=None,
            past_history=None,
            allergy=None,
            vital_signs=None,
            advice=None,
            treatment_record=None,
            diagnoses=[
                ParsedDiagnosis(
                    raw=value,
                    normalized=value,
                    diagnosis_type=DiagnosisType.WESTERN,
                    is_primary=False,
                )
                for value in structured.diagnoses
            ],
            prescription_items=items,
            total_decoctions=structured.total_decoctions,
            warnings=warnings,
            structuring_source=STRUCTURING_SOURCE_LLM,
        )
        return parsed, None
