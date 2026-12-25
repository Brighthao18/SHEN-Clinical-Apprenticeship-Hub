"""Validator gate: issues computable from a parsed document."""

from __future__ import annotations

from app.models.enums import Sex
from app.services.calibration import has_suspicious_prescription_residual
from app.services.parsers.types import ParsedDocument
from app.services.pipeline.types import _issue
from app.services.validation_policy import decide_ingestion


class ValidationMixin:
    """Decision-relevant issues and the blocking subset.

    Mixed into ``PipelineService``, which owns ``self.session`` /
    ``self.settings`` and supplies the methods of the sibling mixins.
    """

    def _document_issues(self, parsed: ParsedDocument) -> list[dict]:
        """All decision-relevant issues computable from the parsed document."""

        issues: list[dict] = []
        if parsed.real_name is None:
            issues.append(_issue("PATIENT_NAME_MISSING", "patient_identity.real_name"))
        if parsed.medical_record_number is None:
            issues.append(
                _issue("MEDICAL_RECORD_NUMBER_MISSING", "patient_identity.medical_record_number")
            )
        elif "UNLABELED_HEADER_MRN_INFERRED" in parsed.warnings:
            issues.append(
                _issue("UNLABELED_HEADER_MRN_INFERRED", "patient_identity.medical_record_number")
            )
        if not parsed.hospital.strip():
            issues.append(_issue("HOSPITAL_MISSING", "encounter.hospital"))
        if parsed.encounter_date is None:
            issues.append(_issue("ENCOUNTER_DATE_MISSING", "encounter.encounter_date"))
        if parsed.sex == Sex.UNKNOWN:
            issues.append(_issue("SEX_UNKNOWN", "patient.sex"))
        if parsed.age is not None and not 0 <= parsed.age <= 130:
            issues.append(_issue("AGE_OUT_OF_RANGE", "encounter.age_at_encounter"))
        if not parsed.prescription_items:
            issues.append(_issue("PRESCRIPTION_NOT_FOUND", "encounter.prescriptions"))
        if "MULTIPLE_PATIENT_NAMES_SUSPECTED" in parsed.warnings:
            issues.append(_issue("MULTIPLE_PATIENT_NAMES_SUSPECTED", "patient_identity.real_name"))
        if has_suspicious_prescription_residual(parsed.raw_instruction_text):
            issues.append(
                _issue("UNPARSED_PRESCRIPTION_RESIDUAL", "prescription.unparsed_residual")
            )
        if "LEGACY_UNPARSED_RESIDUAL" in parsed.warnings:
            issues.append(_issue("LEGACY_UNPARSED_RESIDUAL", "prescription.unparsed_residual"))
        seen_item_keys: dict[tuple, int] = {}
        for index, parsed_item in enumerate(parsed.prescription_items):
            if parsed_item.package_count is not None and parsed_item.original_package_unit is None:
                issues.append(
                    _issue(
                        "PACKAGE_UNIT_MISSING_IN_OCR", f"prescription.items[{index}].package_count"
                    )
                )
            item_key = (
                parsed_item.raw_drug_name,
                parsed_item.processing_method,
                str(parsed_item.explicit_package_dose_g),
                str(parsed_item.package_count),
                parsed_item.original_package_unit,
            )
            if item_key in seen_item_keys:
                issues.append(
                    _issue("DUPLICATED_PRESCRIPTION_ITEM", f"prescription.items[{index}]")
                )
            else:
                seen_item_keys[item_key] = index
        return issues

    def _blocking_issues(self, parsed: ParsedDocument) -> list[dict]:
        issues = self._document_issues(parsed)
        decision = decide_ingestion(issue["issue_code"] for issue in issues)
        if decision.decision == "auto_accept":
            return []
        blocking_codes = set(decision.blocking_reasons)
        return [issue for issue in issues if issue["issue_code"] in blocking_codes]
