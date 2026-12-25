"""Processing-job and OCR provider-submission bookkeeping."""

from __future__ import annotations

import uuid
from typing import Any, cast

from sqlalchemy import CursorResult, select, update

from app.db.base import utcnow
from app.models.domain import Document, Encounter, OCRProviderSubmission, ProcessingJob
from app.models.enums import JobStatus, ProcessingStatus
from app.services.pipeline.types import TERMINAL_STATUSES, PipelineResult


class JobTrackingMixin:
    """Job claim, stage/status transitions, terminal results and failures.

    Mixed into ``PipelineService``, which owns ``self.session`` /
    ``self.settings`` and supplies the methods of the sibling mixins.
    """

    def _ensure_job(self, document: Document) -> ProcessingJob:
        key = f"{document.id}:{self.settings.pipeline_version}"
        job = self.session.scalar(select(ProcessingJob).where(ProcessingJob.idempotency_key == key))
        if job is None:
            job = ProcessingJob(
                document_id=document.id,
                pipeline_version=self.settings.pipeline_version,
                stage=ProcessingStatus.QUEUED,
                status=JobStatus.PENDING,
                idempotency_key=key,
            )
            self.session.add(job)
            document.processing_status = ProcessingStatus.QUEUED
            self._sync_import_item(document)
            self.session.commit()
        return job

    def _record_provider_request_id(
        self,
        submission_id: uuid.UUID,
        job_id: uuid.UUID,
        request_id: str,
    ) -> None:
        submission = self.session.get(OCRProviderSubmission, submission_id)
        job = self.session.get(ProcessingJob, job_id)
        if submission is None or job is None:
            raise RuntimeError("OCR provider submission audit row is missing")
        submission.provider_request_id = request_id
        submission.status = "running"
        job.provider_task_id = request_id
        self.session.commit()

    def _complete_provider_submission(
        self,
        submission_id: uuid.UUID,
        request_id: str | None,
    ) -> None:
        submission = self.session.get(OCRProviderSubmission, submission_id)
        if submission is None:
            raise RuntimeError("OCR provider submission audit row is missing")
        submission.provider_request_id = request_id or submission.provider_request_id
        submission.status = "completed"
        submission.completed_at = utcnow()

    def _fail_provider_submission(self, submission_id: uuid.UUID | None, code: str) -> None:
        if submission_id is None:
            return
        submission = self.session.get(OCRProviderSubmission, submission_id)
        if submission is None:
            return
        submission.status = "failed"
        submission.failure_code = code
        submission.completed_at = utcnow()
        self.session.commit()

    def _claim_job(self, job: ProcessingJob) -> bool:
        result = cast("CursorResult[Any]", self.session.execute(
            update(ProcessingJob)
            .where(
                ProcessingJob.id == job.id,
                ProcessingJob.status.in_([JobStatus.PENDING, JobStatus.RETRY_SCHEDULED]),
            )
            .values(
                status=JobStatus.RUNNING,
                started_at=utcnow(),
                attempt=ProcessingJob.attempt + 1,
                error_code=None,
                error_detail_redacted=None,
            )
        )
        )
        self.session.commit()
        self.session.refresh(job)
        return bool(result.rowcount)

    def _set_status(
        self,
        document: Document,
        job: ProcessingJob,
        status: ProcessingStatus,
        *,
        commit: bool = True,
    ) -> None:
        document.processing_status = status
        job.stage = status
        self._sync_import_item(document)
        if commit:
            self.session.commit()

    def _finish_existing(
        self, document: Document, job: ProcessingJob, encounter: Encounter
    ) -> PipelineResult:
        blocking = self._open_blocking_review_count(document.id)
        terminal = ProcessingStatus.UNRESOLVED if blocking else ProcessingStatus.ACCEPTED
        document.processing_status = terminal
        job.stage = terminal
        job.status = JobStatus.COMPLETED
        job.finished_at = utcnow()
        if terminal == ProcessingStatus.ACCEPTED:
            self._mark_unresolved_resolved(document.id, "auto_accepted")
        self._sync_import_item(document)
        self._update_batch(document)
        self.session.commit()
        return PipelineResult(
            document.id,
            terminal,
            patient_id=encounter.patient_id,
            encounter_id=encounter.id,
            review_count=self._open_review_count(document.id),
        )

    def _result_if_terminal(self, document: Document) -> PipelineResult | None:
        if document.processing_status not in TERMINAL_STATUSES:
            return None
        encounter = self.session.scalar(
            select(Encounter).where(Encounter.primary_document_id == document.id)
        )
        return PipelineResult(
            document.id,
            document.processing_status,
            patient_id=encounter.patient_id if encounter else None,
            encounter_id=encounter.id if encounter else None,
            review_count=self._open_review_count(document.id),
        )

    def _record_failure(self, document_id: uuid.UUID, code: str, *, retryable: bool) -> None:
        document = self.session.get(Document, document_id)
        job = self._get_job(document_id)
        if document is None or job is None:
            return
        document.failure_code = code
        if retryable and job.attempt < 4:
            document.processing_status = ProcessingStatus.QUEUED
            job.status = JobStatus.RETRY_SCHEDULED
            job.stage = ProcessingStatus.QUEUED
        else:
            document.processing_status = ProcessingStatus.FAILED
            job.status = JobStatus.FAILED
            job.stage = ProcessingStatus.FAILED
            job.finished_at = utcnow()
        job.error_code = code
        job.error_detail_redacted = "Provider or pipeline error; inspect protected job metadata"
        self._sync_import_item(document)
        self._update_batch(document)
        self.session.commit()

    def _get_job(self, document_id: uuid.UUID) -> ProcessingJob | None:
        key = f"{document_id}:{self.settings.pipeline_version}"
        return self.session.scalar(
            select(ProcessingJob).where(ProcessingJob.idempotency_key == key)
        )
