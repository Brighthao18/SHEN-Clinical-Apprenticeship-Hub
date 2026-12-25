"""Evidence of a note version: snapshots, the 内容依据 appendix, scope and status.

Nothing in this module writes to the database; a snapshot is persisted only
by the callers that append a version.
"""

from __future__ import annotations

import hashlib
import re
import uuid
from collections.abc import Iterable
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.notes.context import (
    _direct_identifiers,
    _ordered_encounters,
    _patient_with_writing_context,
    _require_encounter_in_patient,
)
from app.models.domain import ApprenticeshipNoteVersion, Encounter, Patient
from app.models.enums import ApprenticeshipNoteType
from app.services.ai.context import DEIDENTIFICATION_VERSION
from app.services.ai.gateway import context_hash
from app.services.ai.writing import (
    WRITING_CONTEXT_VERSION,
    CaseRecordContext,
    TeacherNoteContext,
    WritingContextBuilder,
)
from app.services.prescription_diff import (
    PRESCRIPTION_DIFF_ALGORITHM_VERSION,
    AmbiguousPrescriptionDiffError,
)

EVIDENCE_SNAPSHOT_SET_VERSION = 1


def _evidence_preview_token(
    note_id: uuid.UUID,
    based_on_version_id: uuid.UUID,
    evidence_ids: list[str],
    snapshot: dict[str, Any],
) -> str:
    """预览凭证：把“这次预览的前提”整体固化为一个可重算的哈希。

    覆盖笔记、所基于版本、规范化就诊集合、按当时数据库算出的上下文哈希，
    以及各层规则版本。采用时按当前数据库重新计算并比对：期间材料、规则
    或范围只要有一处变化，比对即失败，用户必须重新预览。无状态、可重算，
    不引入任何存储。
    """

    canonical = "|".join(
        [
            "evidence-preview-v1",
            str(note_id),
            str(based_on_version_id),
            ",".join(sorted(evidence_ids)),
            str(snapshot.get("set_version")),
            str(snapshot.get("context_version")),
            str(snapshot.get("prescription_diff_algorithm_version")),
            str(snapshot.get("deidentification_version")),
            str(snapshot.get("context_hash")),
        ]
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


_EVIDENCE_SEPARATOR = "――――"
_EVIDENCE_HEADING = "内容依据（Encounter IDs）："
# A system evidence appendix is only stripped when it is the trailing block:
# separator, heading, then "- " entry lines reaching the end of the text.
# User-written separators or headings mid-document are left alone.
_EVIDENCE_TAIL_RE = re.compile(
    r"\n*"
    + re.escape(_EVIDENCE_SEPARATOR)
    + r"[ \t]*\n"
    + re.escape(_EVIDENCE_HEADING)
    + r"\n(?:- [^\n]*\n)*- [^\n]*$"
)


def _strip_system_evidence_appendix(content: str) -> str:
    return _EVIDENCE_TAIL_RE.sub("", content.rstrip()).rstrip()


def _encounter_date_map(db: Session, evidence_ids: Iterable[str]) -> dict[str, Any]:
    """Look up evidence-encounter dates in ONE query for the given ids."""

    ids = {value for value in evidence_ids if value}
    if not ids:
        return {}
    rows = db.execute(
        select(Encounter.id, Encounter.encounter_at).where(
            Encounter.id.in_([uuid.UUID(value) for value in ids])
        )
    ).all()
    return {str(row.id): row.encounter_at for row in rows}


def _patient_encounter_rows(
    db: Session, patient_ids: set[uuid.UUID]
) -> dict[uuid.UUID, list[tuple[uuid.UUID, Any]]]:
    """Load (id, encounter_at) per patient in ONE query for scope hints."""

    if not patient_ids:
        return {}
    grouped: dict[uuid.UUID, list[tuple[uuid.UUID, Any]]] = {}
    for patient_id, encounter_id, encounter_at in db.execute(
        select(Encounter.patient_id, Encounter.id, Encounter.encounter_at).where(
            Encounter.patient_id.in_(patient_ids)
        )
    ).all():
        grouped.setdefault(patient_id, []).append((encounter_id, encounter_at))
    return grouped


def _evidence_window(
    patient_encounters: list[tuple[uuid.UUID, Any]],
    evidence_ids: list[str],
    evidence_dates: dict[str, Any],
) -> dict[str, Any]:
    """Scope facts for “旧结果说明适用范围”.

    Reports the newest evidence encounter date and how many of the patient's
    LATER encounters are not part of the note's evidence. Consumers show this
    as “此后有 N 次新就诊未包含”; nothing is ever regenerated automatically.
    """

    dates = [
        evidence_dates[value] for value in evidence_ids if evidence_dates.get(value) is not None
    ]
    latest = max(dates) if dates else None
    if latest is None:
        return {"latest_evidence_encounter_at": None, "later_encounter_count": 0}
    evidence_set = set(evidence_ids)
    later = sum(
        1
        for encounter_id, encounter_at in patient_encounters
        if encounter_at is not None
        and encounter_at > latest
        and str(encounter_id) not in evidence_set
    )
    return {"latest_evidence_encounter_at": latest, "later_encounter_count": later}


def _patient_encounter_picker_rows(db: Session, patient_id: uuid.UUID) -> list[dict[str, Any]]:
    """Chronological encounter list for the evidence-range picker (id/date/
    chief complaint only — positioning plus the title line the patient
    workspace already shows this user)."""

    rows = db.execute(
        select(Encounter.id, Encounter.encounter_at, Encounter.chief_complaint_raw)
        .where(Encounter.patient_id == patient_id)
        .order_by(Encounter.encounter_at.asc(), Encounter.id.asc())
    ).all()
    return [
        {
            "id": str(row.id),
            "encounter_at": row.encounter_at,
            "chief_complaint_raw": row.chief_complaint_raw,
        }
        for row in rows
    ]


def _evidence_status_for_version(
    db: Session, latest: ApprenticeshipNoteVersion
) -> dict[str, Any] | None:
    """Compare “the materials this version adopted” with the CURRENT database.

    ``matches_current_data=False`` means recomputing now yields DIFFERENT
    materials (encounter content edited, or the context/diff spec versions
    moved on) — a notice that re-verification is available when the user
    chooses, never a judgement that the historical work is wrong. Ambiguous
    prescription diffs make even the comparison impossible (fail closed as
    ``ambiguous``); unresolvable evidence sets (encounter gone, constraint
    broken) report ``unresolvable``. Read-only: nothing is persisted.
    """

    evidence_ids = [value for value in latest.evidence_encounter_ids if value]
    if not evidence_ids:
        return None
    patient = _patient_with_writing_context(db, latest.patient_id)
    if patient is None:
        return None
    try:
        encounters = [
            _require_encounter_in_patient(patient, uuid.UUID(value)) for value in evidence_ids
        ]
    except HTTPException:
        return {"status": "unresolvable"}
    if latest.note_type == ApprenticeshipNoteType.TEACHER_NOTE and len(encounters) != 1:
        return {"status": "unresolvable"}
    try:
        snapshot = _build_evidence_snapshot(
            latest.note_type, patient, encounters, _direct_identifiers(patient)
        )
    except AmbiguousPrescriptionDiffError:
        return {"status": "ambiguous"}
    return {
        "status": "ok",
        "matches_current_data": snapshot["context_hash"] == latest.source_context_hash,
    }


def _evidence_appendix(
    db: Session,
    evidence_encounter_ids: list[str],
    evidence_dates: dict[str, Any] | None = None,
) -> str:
    if not evidence_encounter_ids:
        return ""
    dates = (
        evidence_dates
        if evidence_dates is not None
        else _encounter_date_map(db, evidence_encounter_ids)
    )
    lines = [_EVIDENCE_SEPARATOR, _EVIDENCE_HEADING]
    for value in evidence_encounter_ids:
        encounter_at = dates.get(value)
        entry = (
            f"- {value}（{encounter_at.date().isoformat()}）"
            if encounter_at is not None
            else f"- {value}"
        )
        lines.append(entry)
    return "\n".join(lines)


def _evidence_snapshot_summary(snapshot: dict[str, Any] | None) -> dict[str, Any] | None:
    """Small read model of a version's evidence snapshot for list/history UI.

    None means the version predates snapshots: the UI must label it honestly
    (就诊 ID 与哈希仍在，材料不可重建) — never backfilled from current data.
    """

    if snapshot is None:
        return None
    context = snapshot.get("context") or {}
    if not isinstance(context, dict):
        encounter_contexts: list[dict[str, Any]] = []
    elif isinstance(context.get("encounters"), list):
        # 医案整理：多就诊上下文。
        encounter_contexts = [item for item in context["encounters"] if isinstance(item, dict)]
    elif isinstance(context.get("encounter"), dict):
        # 跟师笔记：单就诊上下文。
        encounter_contexts = [context["encounter"]]
    else:
        encounter_contexts = []

    def _count(items: Any) -> int:
        return len(items) if isinstance(items, list) else 0

    return {
        "set_version": snapshot.get("set_version"),
        "context_version": snapshot.get("context_version"),
        "prescription_diff_algorithm_version": snapshot.get(
            "prescription_diff_algorithm_version"
        ),
        "context_hash": snapshot.get("context_hash"),
        "encounter_count": len(encounter_contexts),
        "symptom_count": sum(_count(item.get("symptoms")) for item in encounter_contexts),
        "diagnosis_count": sum(_count(item.get("diagnoses")) for item in encounter_contexts),
        "prescription_item_count": sum(
            _count(prescription.get("items"))
            for item in encounter_contexts
            for prescription in (
                item.get("prescriptions") if isinstance(item.get("prescriptions"), list) else []
            )
        ),
        "student_note_count": sum(
            _count(item.get("student_notes")) for item in encounter_contexts
        ),
        "has_prescription_diff": any(
            item.get("prescription_diff_from_previous") is not None
            for item in encounter_contexts
        ),
    }


def _build_evidence_snapshot(
    note_type: ApprenticeshipNoteType,
    patient: Patient,
    encounters: list[Encounter],
    direct_identifiers: list[str],
) -> dict[str, Any]:
    """依据快照：把该作品版本实际采用的写作材料整体固化。

    快照就是去标识的写作上下文全文（就诊范围与顺序、事实、学生记录、
    Phase 7 确定性对比结果）加上各层版本号与上下文哈希——重建当时材料
    所需的一切，且不携带任何身份信息。旧版本没有快照就保持 NULL，
    如实标记，绝不按当前资料补成历史快照。
    """

    builder = WritingContextBuilder()
    if note_type == ApprenticeshipNoteType.TEACHER_NOTE:
        ordered = _ordered_encounters(patient)
        target = encounters[0]
        index = ordered.index(target)
        previous = ordered[index - 1] if index > 0 else None
        context: TeacherNoteContext | CaseRecordContext = builder.build_teacher_note_context(
            patient, target, previous, direct_identifiers
        )
    else:
        context = builder.build_case_record_context(patient, encounters, direct_identifiers)
    context_payload = context.model_dump(mode="json")
    return {
        "set_version": EVIDENCE_SNAPSHOT_SET_VERSION,
        "context_version": WRITING_CONTEXT_VERSION,
        "prescription_diff_algorithm_version": PRESCRIPTION_DIFF_ALGORITHM_VERSION,
        "deidentification_version": DEIDENTIFICATION_VERSION,
        "context_hash": context_hash(context_payload),
        "context": context_payload,
    }


def _context_hash_for_note(
    note_type: ApprenticeshipNoteType,
    patient: Patient,
    encounters: list[Encounter],
    direct_identifiers: list[str],
) -> str:
    return _build_evidence_snapshot(note_type, patient, encounters, direct_identifiers)[
        "context_hash"
    ]
