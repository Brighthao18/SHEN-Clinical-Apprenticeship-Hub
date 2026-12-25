"""Mirroring document status onto import items and their batches."""

from __future__ import annotations

from sqlalchemy import select

from app.models.domain import Document, ImportBatch, ImportItem
from app.models.enums import ProcessingStatus
from app.services.pipeline.types import TERMINAL_STATUSES


class ImportBatchSyncMixin:
    """Import item / batch status synchronisation.

    Mixed into ``PipelineService``, which owns ``self.session`` /
    ``self.settings`` and supplies the methods of the sibling mixins.
    """

    def _sync_import_item(self, document: Document) -> None:
        items = self.session.scalars(
            select(ImportItem).where(ImportItem.document_id == document.id)
        ).all()
        for item in items:
            item.status = document.processing_status
            item.error_code = document.failure_code

    def _update_batch(self, document: Document) -> None:
        items = self.session.scalars(
            select(ImportItem).where(ImportItem.document_id == document.id)
        ).all()
        self.session.flush()
        for batch_id in {item.batch_id for item in items}:
            batch = self.session.get(ImportBatch, batch_id)
            if batch is None:
                continue
            statuses = list(
                self.session.scalars(
                    select(ImportItem.status).where(ImportItem.batch_id == batch.id)
                )
            )
            batch.total_items = len(statuses)
            batch.accepted_items = statuses.count(ProcessingStatus.ACCEPTED)
            batch.review_items = statuses.count(ProcessingStatus.REVIEW_REQUIRED)
            batch.failed_items = statuses.count(ProcessingStatus.FAILED)
            batch.unresolved_items = statuses.count(ProcessingStatus.UNRESOLVED)
            active = [
                status
                for status in statuses
                if status not in TERMINAL_STATUSES | {ProcessingStatus.FAILED}
            ]
            if active:
                batch.status = active[0]
            elif batch.review_items:
                batch.status = ProcessingStatus.REVIEW_REQUIRED
            elif batch.unresolved_items:
                batch.status = ProcessingStatus.UNRESOLVED
            elif batch.failed_items:
                batch.status = ProcessingStatus.FAILED
            else:
                batch.status = ProcessingStatus.ACCEPTED
