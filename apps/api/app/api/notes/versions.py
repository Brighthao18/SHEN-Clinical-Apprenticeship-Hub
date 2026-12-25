"""The append-only note version chain: read model, lookups and appends."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.notes.evidence import (
    _evidence_appendix,
    _evidence_snapshot_summary,
    _strip_system_evidence_appendix,
)
from app.models.domain import ApprenticeshipNoteVersion
from app.models.enums import ApprenticeshipNoteType, NoteVersionType
from app.services.ai.context import DEIDENTIFICATION_VERSION


def _serialize_version(
    db: Session,
    row: ApprenticeshipNoteVersion,
    evidence_dates: dict[str, Any] | None = None,
    *,
    summary: bool = False,
) -> dict[str, Any]:
    """Read model for one note version.

    The stored ``content`` keeps the exact authored bytes (append-only, never
    rewritten). The presented content is that text with the system-maintained
    内容依据 appendix deterministically re-attached from
    ``evidence_encounter_ids``, so deleting the block in the editor cannot
    strip evidence provenance from display, copy, or export. ``summary=True``
    never TOUCHES content/structured output at all — list callers pass
    summary-projection rows where those columns are not even loaded from the
    database (正文与 AI 结构化输出按需在编辑页读取).
    """

    payload = {
        "id": str(row.id),
        "note_id": str(row.note_id),
        "patient_id": str(row.patient_id),
        "note_type": row.note_type.value,
        "version": row.version,
        "version_type": row.version_type.value,
        "title": row.title,
        "evidence_encounters": row.evidence_encounter_ids,
        "source_context_hash": row.source_context_hash,
        "evidence_snapshot": _evidence_snapshot_summary(row.evidence_snapshot),
        "provider": row.provider,
        "model": row.model,
        "prompt_version": row.prompt_version,
        "deidentification_version": row.deidentification_version,
        "based_on_version_id": (str(row.based_on_version_id) if row.based_on_version_id else None),
        "created_at": row.created_at,
        "source": (
            "ai_inferred" if row.version_type == NoteVersionType.AI_DRAFT else "student_note"
        ),
    }
    if summary:
        # 列表只投影摘要：正文与 AI 结构化输出不进响应，也不进列表查询。
        return payload
    presented = _strip_system_evidence_appendix(row.content)
    appendix = _evidence_appendix(db, row.evidence_encounter_ids, evidence_dates)
    if appendix:
        presented = f"{presented}\n\n{appendix}"
    payload["content"] = presented
    payload["structured_output"] = row.structured_output
    return payload


def _note_versions(db: Session, note_id: uuid.UUID) -> list[ApprenticeshipNoteVersion]:
    return list(
        db.scalars(
            select(ApprenticeshipNoteVersion)
            .where(ApprenticeshipNoteVersion.note_id == note_id)
            .order_by(ApprenticeshipNoteVersion.version.asc())
        ).all()
    )


def _latest_version(db: Session, note_id: uuid.UUID) -> ApprenticeshipNoteVersion:
    row = db.scalar(
        select(ApprenticeshipNoteVersion)
        .where(ApprenticeshipNoteVersion.note_id == note_id)
        .order_by(ApprenticeshipNoteVersion.version.desc())
        .limit(1)
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Note not found")
    return row


def _append_version(
    db: Session,
    *,
    patient_id: uuid.UUID,
    note_id: uuid.UUID,
    note_type: ApprenticeshipNoteType,
    version: int,
    version_type: NoteVersionType,
    content: str,
    evidence_encounter_ids: list[str],
    source_context_hash: str,
    structured_output: dict[str, Any] | None,
    provider: str | None,
    model: str | None,
    prompt_version: int | None,
    based_on_version_id: uuid.UUID | None,
    evidence_snapshot: dict[str, Any] | None = None,
    row_id: uuid.UUID | None = None,
) -> ApprenticeshipNoteVersion:
    row = ApprenticeshipNoteVersion(
        id=row_id or uuid.uuid4(),
        note_id=note_id,
        patient_id=patient_id,
        note_type=note_type,
        version=version,
        version_type=version_type,
        content=content,
        evidence_encounter_ids=evidence_encounter_ids,
        source_context_hash=source_context_hash,
        evidence_snapshot=evidence_snapshot,
        structured_output=structured_output,
        provider=provider,
        model=model,
        prompt_version=prompt_version,
        deidentification_version=DEIDENTIFICATION_VERSION,
        based_on_version_id=based_on_version_id,
    )
    db.add(row)
    db.flush()
    return row


_VERSION_CONFLICT_RETRIES = 3


def _next_note_version(db: Session, note_id: uuid.UUID) -> int:
    current = db.scalar(
        select(func.max(ApprenticeshipNoteVersion.version)).where(
            ApprenticeshipNoteVersion.note_id == note_id
        )
    )
    return (current or 0) + 1


def _append_version_resolving_conflicts(
    db: Session,
    *,
    note_id: uuid.UUID,
    build_version_row: Callable[[int], ApprenticeshipNoteVersion],
) -> ApprenticeshipNoteVersion:
    """Append one version, retrying when another window claimed the number.

    "Read latest version, then insert latest + 1" is not atomic across
    windows or double submissions; the ``(note_id, version)`` unique
    constraint catches the race and this loop re-reads the fresh maximum and
    rebuilds the row. A conflict aborts the transaction, so
    ``build_version_row`` must recreate every write the row depends on (the
    prompt-template upsert included). The chain stays append-only: retries
    allocate a new number and never reuse or overwrite an existing version.
    """

    for _ in range(_VERSION_CONFLICT_RETRIES):
        try:
            return build_version_row(_next_note_version(db, note_id))
        except IntegrityError:
            db.rollback()
    raise HTTPException(
        status_code=409,
        detail="保存冲突：另一窗口刚写入了新版本，请重试",
    )
