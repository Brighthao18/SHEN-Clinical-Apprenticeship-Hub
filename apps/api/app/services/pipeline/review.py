"""Review items and the terminal UNRESOLVED ledger."""

from __future__ import annotations

import uuid

from sqlalchemy import func, select

from app.db.base import utcnow
from app.models.domain import Document, Encounter, ProcessingJob, ReviewItem, UnresolvedIngestion
from app.models.enums import JobStatus, ProcessingStatus, ReviewStatus
from app.services.audit import append_audit_event
from app.services.parsers.detector import UNKNOWN_TEMPLATE
from app.services.parsers.types import ParsedDocument
from app.services.pipeline.types import PipelineResult
from app.services.validation_policy import VALIDATION_POLICY_VERSION, classify_review_issue

# Field names recorded on the unresolved ledger per blocking reason code.
_CRITICAL_FIELDS_BY_REASON = {
    "PATIENT_NAME_MISSING": ("patient_identity.real_name",),
    "MEDICAL_RECORD_NUMBER_MISSING": ("patient_identity.medical_record_number", "patient_match"),
    "UNLABELED_HEADER_MRN_INFERRED": ("patient_identity.medical_record_number", "patient_match"),
    "PATIENT_MATCH_REVIEW_REQUIRED": ("patient_match",),
    "PATIENT_IDENTITY_NAME_CONFLICT": ("patient_identity.real_name", "patient_match"),
    "PATIENT_IDENTITY_SEX_CONFLICT": ("patient.sex", "patient_match"),
    "MULTIPLE_PATIENT_NAMES_SUSPECTED": ("patient_identity.real_name", "patient_match"),
    "PACKAGE_UNIT_MISSING_IN_OCR": (
        "prescription.items.package_count",
        "prescription.items.calculated_dose_g",
    ),
    "UNPARSED_PRESCRIPTION_RESIDUAL": ("prescription.item_count",),
    "LEGACY_UNPARSED_RESIDUAL": ("prescription.item_count",),
    "PRESCRIPTION_NOT_FOUND": ("prescription.item_count",),
    "ENCOUNTER_DATE_MISSING": ("encounter.encounter_date",),
    "HOSPITAL_MISSING": ("encounter.hospital", "patient_match"),
    "DRUG_IDENTITY_UNVERIFIABLE": ("prescription.items.raw_drug_name",),
    "AI_EXTRACTION_PROVIDER_FAILED": ("document.structured_snapshot",),
    "AI_EXTRACTION_SCHEMA_REJECTED": ("document.structured_snapshot",),
    "AI_EXTRACTION_LOW_CONFIDENCE": ("document.structured_snapshot",),
    "AI_EXTRACTION_EVIDENCE_MISSING": ("prescription.items.original_text",),
    "DUPLICATED_PRESCRIPTION_ITEM": ("prescription.items",),
    "JNU_PARSER_INCOMPLETE": ("document.structured_snapshot",),
    "LEGACY_PARSER_INCOMPLETE": ("document.structured_snapshot",),
    "UNSUPPORTED_TEMPLATE": ("document.parser_template",),
    "GENERIC_PARSER_REVIEW_REQUIRED": ("document.parser_template",),
    "LLM_STRUCTURING_SCHEMA_REJECTED": ("document.structured_snapshot",),
    "LLM_STRUCTURING_LOW_CONFIDENCE": ("document.structured_snapshot",),
}


class ReviewMixin:
    """Issue reviews, open-review queries and unresolved completion.

    Mixed into ``PipelineService``, which owns ``self.session`` /
    ``self.settings`` and supplies the methods of the sibling mixins.
    """

    def _record_issue_reviews(
        self,
        document: Document,
        parsed: ParsedDocument,
        issues: list[dict],
        encounter: Encounter | None = None,
    ) -> None:
        for issue in issues:
            self._review(
                document=document,
                encounter_id=encounter.id if encounter is not None else None,
                issue_code=issue["issue_code"],
                field_path=issue["field_path"],
                observed={"phase": "5.2_policy"},
            )

    def _review(
        self,
        *,
        document: Document,
        issue_code: str,
        field_path: str,
        observed: dict,
        encounter_id: uuid.UUID | None = None,
        prescription_item_id: uuid.UUID | None = None,
    ) -> ReviewItem:
        existing = self.session.scalar(
            select(ReviewItem).where(
                ReviewItem.document_id == document.id,
                ReviewItem.issue_code == issue_code,
                ReviewItem.field_path == field_path,
                ReviewItem.status == ReviewStatus.OPEN,
            )
        )
        if existing:
            return existing
        rule = classify_review_issue(issue_code)
        item = ReviewItem(
            document_id=document.id,
            encounter_id=encounter_id,
            prescription_item_id=prescription_item_id,
            issue_code=issue_code,
            field_path=field_path,
            severity="critical" if rule.blocking else "warning",
            reason_category=rule.category,
            criticality=rule.criticality,
            blocking=rule.blocking,
            observed_value=observed,
            status=ReviewStatus.OPEN,
        )
        self.session.add(item)
        self.session.flush()
        return item

    def _complete_unresolved(
        self,
        document: Document,
        job: ProcessingJob,
        *,
        stage: ProcessingStatus,
        reason_code: str,
    ) -> PipelineResult:
        """Terminal UNRESOLVED: no committed clinical rows, no manual queue.

        The immutable source document, OCR output, and structured snapshot
        stay preserved; an unresolved-ledger row records why ingestion
        failed closed so an explicit parser-upgrade reprocess can replay it.
        """

        rule = classify_review_issue(reason_code)
        if self._open_blocking_review_count(document.id) == 0:
            self._review(
                document=document,
                issue_code=reason_code,
                field_path=_field_path_for_reason(reason_code),
                observed={
                    "stage": stage.value,
                    "validation_policy_version": VALIDATION_POLICY_VERSION,
                },
            )
        ocr_provider, _, ocr_version = (document.ocr_provider or "").partition("/")
        snapshot = document.structured_snapshot or {}
        ledger = self.session.scalar(
            select(UnresolvedIngestion).where(UnresolvedIngestion.document_id == document.id)
        )
        if ledger is None:
            ledger = UnresolvedIngestion(document_id=document.id, retry_count=0)
            self.session.add(ledger)
        ledger.template = document.parser_template or UNKNOWN_TEMPLATE
        ledger.failure_stage = stage
        ledger.failure_reason_code = reason_code
        ledger.reason_category = rule.category
        ledger.critical_fields_affected = list(
            _CRITICAL_FIELDS_BY_REASON.get(reason_code, ("document.ingestion",))
        )
        ledger.parser_name = document.parser_template
        ledger.parser_version = snapshot.get("parser_version") or document.parser_version
        ledger.normalizer_version = self.settings.drug_dictionary_version
        ledger.validation_policy_version = VALIDATION_POLICY_VERSION
        ledger.ocr_provider = ocr_provider or None
        ledger.ocr_version = ocr_version or None
        ledger.retry_count += 1
        ledger.last_attempt_at = utcnow()
        ledger.resolved_at = None
        ledger.resolution = None

        document.failure_code = reason_code
        document.processing_payload = {}
        document.processing_status = ProcessingStatus.UNRESOLVED
        job.stage = ProcessingStatus.UNRESOLVED
        job.status = JobStatus.COMPLETED
        job.finished_at = utcnow()
        self._sync_import_item(document)
        self._update_batch(document)
        append_audit_event(
            self.session,
            action="pipeline.unresolved",
            entity_type="document",
            entity_id=document.id,
            after_redacted={
                "status": ProcessingStatus.UNRESOLVED.value,
                "reason_code": reason_code,
                "reason_category": rule.category,
                "template": ledger.template,
                "validation_policy_version": VALIDATION_POLICY_VERSION,
            },
        )
        self.session.commit()
        return PipelineResult(
            document.id,
            ProcessingStatus.UNRESOLVED,
            review_count=self._open_review_count(document.id),
        )

    def _mark_unresolved_resolved(self, document_id: uuid.UUID, resolution: str) -> None:
        ledger = self.session.scalar(
            select(UnresolvedIngestion).where(UnresolvedIngestion.document_id == document_id)
        )
        if ledger is not None and ledger.resolved_at is None:
            ledger.resolved_at = utcnow()
            ledger.resolution = resolution

    def _open_review_count(self, document_id: uuid.UUID) -> int:
        return int(
            self.session.scalar(
                select(func.count(ReviewItem.id)).where(
                    ReviewItem.document_id == document_id,
                    ReviewItem.status == ReviewStatus.OPEN,
                )
            )
            or 0
        )

    def _open_blocking_review_count(self, document_id: uuid.UUID) -> int:
        return int(
            self.session.scalar(
                select(func.count(ReviewItem.id)).where(
                    ReviewItem.document_id == document_id,
                    ReviewItem.status == ReviewStatus.OPEN,
                    ReviewItem.blocking.is_(True),
                )
            )
            or 0
        )

    def _open_blocking_reason(self, document_id: uuid.UUID) -> str:
        return str(
            self.session.scalar(
                select(ReviewItem.issue_code)
                .where(
                    ReviewItem.document_id == document_id,
                    ReviewItem.status == ReviewStatus.OPEN,
                    ReviewItem.blocking.is_(True),
                )
                .order_by(ReviewItem.created_at)
                .limit(1)
            )
            or "UNSUPPORTED_TEMPLATE"
        )


def _field_path_for_reason(reason_code: str) -> str:
    fields = _CRITICAL_FIELDS_BY_REASON.get(reason_code, ("document.ingestion",))
    return fields[0]
