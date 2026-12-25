"""Document ingestion pipeline.

upload -> immutable source -> OCR -> strict clinical extraction -> validation
and deterministic resolution -> imported encounter or unresolved ingestion.

``PipelineService`` keeps the orchestration (``process``); the stages it calls
are grouped by concern in mixins:

- ``structuring`` - AI extraction, legacy parsers, vision re-read
- ``validation``  - issues computable from the parsed document
- ``domain``      - drug resolution and the clinical domain write
- ``jobs``        - processing-job / provider-submission bookkeeping
- ``review``      - review items and the UNRESOLVED ledger
- ``batch``       - import item / batch status sync
- ``types``       - shared result types and constants
"""

from __future__ import annotations

import logging
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.base import utcnow
from app.models.domain import Document, Encounter, OCRProviderSubmission
from app.models.enums import JobStatus, ProcessingStatus
from app.services.audit import append_audit_event
from app.services.ocr import OCRProviderError, get_ocr_provider
from app.services.parsers.detector import UNKNOWN_TEMPLATE, detect_template
from app.services.patient_matching import PatientMatcher, PatientMatchReview
from app.services.pipeline.batch import ImportBatchSyncMixin
from app.services.pipeline.domain import DomainWriteMixin
from app.services.pipeline.jobs import JobTrackingMixin
from app.services.pipeline.review import ReviewMixin
from app.services.pipeline.structuring import StructuringMixin
from app.services.pipeline.types import TERMINAL_STATUSES, DrugResolution, PipelineResult
from app.services.pipeline.validation import ValidationMixin
from app.services.storage import get_storage
from app.services.validation_policy import VALIDATION_POLICY_VERSION

__all__ = [
    "TERMINAL_STATUSES",
    "DrugResolution",
    "PipelineResult",
    "PipelineRetryableError",
    "PipelineService",
]

logger = logging.getLogger(__name__)


# Defined here rather than in ``types`` so the class keeps its historical module
# path: Celery's result backend records it (``exc_module``) for a retried task.
class PipelineRetryableError(RuntimeError):
    pass


class PipelineService(
    StructuringMixin,
    ValidationMixin,
    DomainWriteMixin,
    JobTrackingMixin,
    ReviewMixin,
    ImportBatchSyncMixin,
):
    def __init__(self, session: Session) -> None:
        self.session = session
        self.settings = get_settings()

    def process(self, document_id: uuid.UUID) -> PipelineResult:
        document = self.session.get(Document, document_id)
        if document is None:
            raise ValueError("Document does not exist")
        existing = self._result_if_terminal(document)
        if existing:
            return existing

        job = self._ensure_job(document)
        if not self._claim_job(job):
            return PipelineResult(document.id, document.processing_status)

        submission_id: uuid.UUID | None = None
        try:
            if document.ocr_text:
                self._set_status(document, job, ProcessingStatus.OCR_COMPLETED)
            else:
                self._set_status(document, job, ProcessingStatus.OCR_RUNNING)
                provider = get_ocr_provider()
                path = get_storage().path_for(document.original_file_path)
                submission = OCRProviderSubmission(
                    document_id=document.id,
                    processing_job_id=job.id,
                    attempt=job.attempt,
                    provider=provider.name,
                    submitted_at=utcnow(),
                    status="submitted",
                )
                self.session.add(submission)
                self.session.flush()
                submission_id = submission.id
                self.session.commit()
                result = provider.extract(
                    path,
                    explicit_text=document.processing_payload.get("mock_ocr_text"),
                    on_submitted=lambda request_id: self._record_provider_request_id(
                        submission_id, job.id, request_id
                    ),
                )
                document.ocr_provider = f"{result.provider}/{result.provider_version}"
                document.ocr_text = result.text
                document.ocr_raw_result = result.raw_result
                job.provider_task_id = result.external_task_id
                self._complete_provider_submission(submission_id, result.external_task_id)
                self._set_status(document, job, ProcessingStatus.OCR_COMPLETED)

            detection = detect_template(document.ocr_text or "")
            document.parser_template = detection.template
            self._set_status(document, job, ProcessingStatus.TEMPLATE_DETECTED)
            # Detection is informational in the AI-primary chain: it only
            # labels the document for reporting and the unresolved ledger.
            # The deterministic parsers remain legacy/fallback and regression
            # reference; both current and legacy layouts structurally go to
            # the same ClinicalAIExtractor when AI extraction is enabled.
            if (
                not self.settings.ai_extraction_enabled
                and detection.template == UNKNOWN_TEMPLATE
            ):
                return self._complete_unresolved(
                    document,
                    job,
                    stage=ProcessingStatus.TEMPLATE_DETECTED,
                    reason_code="UNSUPPORTED_TEMPLATE",
                )

            self._set_status(document, job, ProcessingStatus.PARSING)
            outcome = self._structure_document(detection.template, document)
            if outcome.failure_code is not None or outcome.parsed is None:
                return self._complete_unresolved(
                    document,
                    job,
                    stage=ProcessingStatus.PARSING,
                    reason_code=outcome.failure_code or "AI_EXTRACTION_PROVIDER_FAILED",
                )
            parsed = outcome.parsed
            document.parser_version = parsed.parser_version
            document.structured_snapshot = parsed.to_json()
            self._set_status(document, job, ProcessingStatus.STRUCTURING)

            if "MULTIPLE_PATIENT_NAMES_SUSPECTED" in parsed.warnings:
                return self._complete_unresolved(
                    document,
                    job,
                    stage=ProcessingStatus.STRUCTURING,
                    reason_code="MULTIPLE_PATIENT_NAMES_SUSPECTED",
                )

            # Validator is the safety core. Every blocking gate — identity
            # completeness, encounter date, prescription completeness, dose
            # shape, OCR residue, duplicates — plus the dictionary-gated drug
            # resolution run BEFORE any patient/encounter write, so an
            # UNRESOLVED terminal can never commit clinical rows.
            self._set_status(document, job, ProcessingStatus.VALIDATING)
            blocking_issues = self._blocking_issues(parsed)
            if (
                blocking_issues
                and self.settings.ai_extraction_enabled
                and self.settings.ai_verification_enabled
                and outcome.payload is not None
            ):
                # Optional configurable second pass: re-check the extraction
                # against the original OCR only — never free medical
                # inference. One attempt, then the validator decides again.
                second = self._second_pass_verification(
                    document.ocr_text or "",
                    outcome.payload,
                    [issue["issue_code"] for issue in blocking_issues],
                    detection.template,
                )
                if second.failure_code is not None:
                    self._record_issue_reviews(document, parsed, blocking_issues)
                    return self._complete_unresolved(
                        document,
                        job,
                        stage=ProcessingStatus.VALIDATING,
                        reason_code=second.failure_code,
                    )
                if second.parsed is not None:
                    parsed = second.parsed
                    document.structured_snapshot = parsed.to_json()
                    blocking_issues = self._blocking_issues(parsed)

            # Phase 6.2 Vision Verification Fallback: when blocking issues
            # remain and they mean the OCR SOURCE lost information, the
            # original image may be re-read once, constrained to exactly the
            # missing fields. Patched values carry
            # source=ai_visual_verification provenance and re-enter the SAME
            # validator plus the untouched dictionary/dose/matching chain;
            # unclear or rejected reads leave the document unresolved.
            if (
                blocking_issues
                and self.settings.ai_extraction_enabled
                and outcome.payload is not None
            ):
                parsed = self._vision_verification_fallback(document, parsed, blocking_issues)
                if parsed.vision_verifications:
                    document.structured_snapshot = parsed.to_json()
                blocking_issues = self._blocking_issues(parsed)

            drug_resolutions: dict[int, DrugResolution] | None = None
            # Candidate accumulation runs before the other blocking gates so
            # the dictionary bootstrap stays complete across cases.
            drug_resolutions, drug_issues = self._resolve_prescription_drugs(
                parsed, document_id=document.id
            )
            if drug_issues:
                self._record_issue_reviews(document, parsed, drug_issues)
                return self._complete_unresolved(
                    document,
                    job,
                    stage=ProcessingStatus.VALIDATING,
                    reason_code=drug_issues[0]["issue_code"],
                )

            if blocking_issues:
                self._record_issue_reviews(document, parsed, blocking_issues)
                return self._complete_unresolved(
                    document,
                    job,
                    stage=ProcessingStatus.VALIDATING,
                    reason_code=blocking_issues[0]["issue_code"],
                )

            self._set_status(document, job, ProcessingStatus.PATIENT_MATCHING)
            try:
                match = PatientMatcher(self.session).match_or_create(
                    parsed, evidence_document_id=document.id
                )
            except PatientMatchReview as exc:
                self.session.rollback()
                document = self.session.get(Document, document_id)
                refetched_job = self._get_job(document_id)
                assert document is not None and refetched_job is not None
                job = refetched_job
                return self._complete_unresolved(
                    document,
                    job,
                    stage=ProcessingStatus.PATIENT_MATCHING,
                    reason_code=exc.code,
                )

            # Patient creation/match and all Encounter facts commit atomically below.
            self._set_status(document, job, ProcessingStatus.NORMALIZING, commit=False)
            existing_encounter = self.session.scalar(
                select(Encounter).where(Encounter.primary_document_id == document.id)
            )
            if existing_encounter is not None:
                return self._finish_existing(document, job, existing_encounter)

            assert drug_resolutions is not None
            encounter = self._create_domain(document, parsed, match.patient, drug_resolutions)
            self._set_status(document, job, ProcessingStatus.VALIDATING, commit=False)
            self._record_issue_reviews(document, parsed, self._document_issues(parsed), encounter)
            open_blocking = self._open_blocking_review_count(document.id)
            terminal = ProcessingStatus.UNRESOLVED if open_blocking else ProcessingStatus.ACCEPTED
            if terminal == ProcessingStatus.UNRESOLVED:
                # Defense in depth: _create_domain only flushed (never
                # committed) clinical rows. An UNRESOLVED terminal must never
                # persist them, so discard the pending clinical write before
                # recording the unresolved ledger.
                reason_code = self._open_blocking_reason(document.id)
                self.session.rollback()
                document = self.session.get(Document, document_id)
                refetched_job = self._get_job(document_id)
                assert document is not None and refetched_job is not None
                job = refetched_job
                return self._complete_unresolved(
                    document,
                    job,
                    stage=ProcessingStatus.VALIDATING,
                    reason_code=reason_code,
                )
            document.processing_payload = {}
            document.processing_status = terminal
            job.stage = terminal
            job.status = JobStatus.COMPLETED
            job.finished_at = utcnow()
            self._mark_unresolved_resolved(document.id, "auto_accepted")
            self._sync_import_item(document)
            self._update_batch(document)
            append_audit_event(
                self.session,
                action="pipeline.completed",
                entity_type="document",
                entity_id=document.id,
                patient_id=match.patient.id,
                after_redacted={
                    "status": terminal.value,
                    "encounter_id": str(encounter.id),
                    "review_count": self._open_review_count(document.id),
                    "validation_policy_version": VALIDATION_POLICY_VERSION,
                },
            )
            self.session.commit()
            return PipelineResult(
                document.id,
                terminal,
                patient_id=match.patient.id,
                encounter_id=encounter.id,
                review_count=self._open_review_count(document.id),
            )
        except OCRProviderError as exc:
            self.session.rollback()
            self._fail_provider_submission(submission_id, exc.code)
            self._record_failure(document_id, exc.code, retryable=exc.retryable)
            if exc.retryable:
                raise PipelineRetryableError(exc.code) from exc
            return PipelineResult(document_id, ProcessingStatus.FAILED)
        except Exception:
            self.session.rollback()
            self._fail_provider_submission(submission_id, "PIPELINE_UNEXPECTED")
            self._record_failure(document_id, "PIPELINE_UNEXPECTED", retryable=False)
            logger.exception(
                "Pipeline failed",
                extra={"document_id": str(document_id), "error_code": "PIPELINE_UNEXPECTED"},
            )
            raise
