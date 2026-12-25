"""Shared value types and constants of the ingestion pipeline."""

from __future__ import annotations

import uuid
from dataclasses import dataclass

from app.models.enums import ProcessingStatus
from app.services.drugs import DrugNormalizationResult
from app.services.parsers.types import ParsedDocument

TERMINAL_STATUSES = {
    ProcessingStatus.ACCEPTED,
    ProcessingStatus.REVIEW_REQUIRED,
    ProcessingStatus.UNRESOLVED,
}


@dataclass(frozen=True)
class PipelineResult:
    document_id: uuid.UUID
    status: ProcessingStatus
    patient_id: uuid.UUID | None = None
    encounter_id: uuid.UUID | None = None
    review_count: int = 0


@dataclass(frozen=True)
class DrugResolution:
    """Per-item drug resolution outcome (Phase 6.1).

    status: "normalized" (canonical resolved), "pending" (traceable raw
    name, no canonical mapping — stored with normalization_status='pending'),
    or "unverifiable" (raw identity unproven — blocks ingestion).
    """

    result: DrugNormalizationResult
    status: str


@dataclass(frozen=True)
class _AIStructuringOutcome:
    """Result of one ClinicalAIExtractor attempt (payload kept for the
    optional second-pass verification against the original OCR)."""

    parsed: ParsedDocument | None = None
    payload: dict | None = None
    failure_code: str | None = None


def _issue(issue_code: str, field_path: str) -> dict:
    return {"issue_code": issue_code, "field_path": field_path}
