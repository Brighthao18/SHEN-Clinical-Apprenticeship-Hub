"""Phase 9 Apprenticeship Writing API (跟师笔记 / 医案整理).

AI output is always a draft version (``ai_draft``) appended to an
append-only version chain; the user's own text is stored as separate
``user_original`` / ``user_draft`` / ``user_final`` versions and is never
rewritten by the AI. Generation consumes only committed structured rows
plus the frozen Phase 7 diff and fails closed without a configured
``apprenticeship_writing`` provider or when the strict schema/evidence
validation rejects the AI output.

This module keeps the router and the handlers; the helpers they share are
grouped by concern in ``app.api.notes`` and the request models live in
``app.schemas.notes``.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.api.notes import listing, revisions
from app.api.notes.context import (
    _direct_identifiers,
    _patient_label,
    _patient_with_writing_context,
    _require_encounter_in_patient,
    _select_encounter_range,
)
from app.api.notes.drafts import _generate_ai_draft_version
from app.api.notes.evidence import (
    _build_evidence_snapshot,
    _encounter_date_map,
    _evidence_status_for_version,
    _evidence_window,
    _patient_encounter_rows,
)
from app.api.notes.versions import (
    _append_version,
    _latest_version,
    _note_versions,
    _serialize_version,
)
from app.core.security import CurrentUser
from app.db.session import get_db
from app.models.domain import ApprenticeshipNoteVersion, Encounter, Patient
from app.models.enums import ApprenticeshipNoteType, NoteVersionType
from app.schemas.notes import (
    CaseRecordGenerateRequest,
    EvidencePreviewRequest,
    NoteRevisionCreate,
    UserOriginalNoteCreate,
)
from app.services.audit import append_audit_event

router = APIRouter(tags=["notes"])
DbSession = Annotated[Session, Depends(get_db)]


@router.post("/encounters/{encounter_id}/teacher-note-drafts", status_code=201)
def generate_teacher_note_draft(
    encounter_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
) -> dict[str, Any]:
    encounter = db.scalar(select(Encounter).where(Encounter.id == encounter_id))
    if encounter is None:
        raise HTTPException(status_code=404, detail="Encounter not found")
    patient = _patient_with_writing_context(db, encounter.patient_id)
    if patient is None:
        raise HTTPException(status_code=404, detail="Patient not found")
    target = _require_encounter_in_patient(patient, encounter.id)

    row = _generate_ai_draft_version(
        db,
        patient=patient,
        note_type=ApprenticeshipNoteType.TEACHER_NOTE,
        encounters=[target],
        note_id=uuid.uuid4(),
        based_on_version_id=None,
    )
    append_audit_event(
        db,
        action="teacher_note_draft.created",
        entity_type="apprenticeship_note_version",
        entity_id=row.id,
        patient_id=patient.id,
        actor_type="user",
        after_redacted={
            "note_id": str(row.note_id),
            "version": row.version,
            "provider": row.provider,
            "model": row.model,
            "prompt_version": row.prompt_version,
            "source_context_hash": row.source_context_hash,
        },
    )
    db.commit()
    db.refresh(row)
    return _serialize_version(db, row)


@router.post("/patients/{patient_id}/case-record-drafts", status_code=201)
def generate_case_record_draft(
    patient_id: uuid.UUID,
    payload: CaseRecordGenerateRequest,
    user: CurrentUser,
    db: DbSession,
) -> dict[str, Any]:
    patient = _patient_with_writing_context(db, patient_id)
    if patient is None:
        raise HTTPException(status_code=404, detail="Patient not found")
    encounters = _select_encounter_range(
        patient, payload.start_encounter_id, payload.end_encounter_id
    )
    if not encounters:
        raise HTTPException(status_code=422, detail="该患者暂无可整理的就诊记录")

    row = _generate_ai_draft_version(
        db,
        patient=patient,
        note_type=ApprenticeshipNoteType.CASE_RECORD,
        encounters=encounters,
        note_id=uuid.uuid4(),
        based_on_version_id=None,
    )
    append_audit_event(
        db,
        action="case_record_draft.created",
        entity_type="apprenticeship_note_version",
        entity_id=row.id,
        patient_id=patient.id,
        actor_type="user",
        after_redacted={
            "note_id": str(row.note_id),
            "version": row.version,
            "encounter_count": len(encounters),
            "provider": row.provider,
            "model": row.model,
            "prompt_version": row.prompt_version,
            "source_context_hash": row.source_context_hash,
        },
    )
    db.commit()
    db.refresh(row)
    return _serialize_version(db, row)


@router.post("/notes/{note_id}/regenerate", status_code=201)
def regenerate_note_draft(
    note_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
) -> dict[str, Any]:
    latest = _latest_version(db, note_id)
    patient = _patient_with_writing_context(db, latest.patient_id)
    if patient is None:
        raise HTTPException(status_code=404, detail="Patient not found")
    evidence_ids = [uuid.UUID(value) for value in latest.evidence_encounter_ids]
    encounters = [_require_encounter_in_patient(patient, value) for value in evidence_ids]

    row = _generate_ai_draft_version(
        db,
        patient=patient,
        note_type=latest.note_type,
        encounters=encounters,
        note_id=latest.note_id,
        based_on_version_id=latest.id,
    )
    append_audit_event(
        db,
        action="note_draft.regenerated",
        entity_type="apprenticeship_note_version",
        entity_id=row.id,
        patient_id=patient.id,
        actor_type="user",
        after_redacted={
            "note_id": str(row.note_id),
            "version": row.version,
            "based_on_version": latest.version,
            "provider": row.provider,
            "model": row.model,
            "prompt_version": row.prompt_version,
            "source_context_hash": row.source_context_hash,
        },
    )
    db.commit()
    db.refresh(row)
    return _serialize_version(db, row)


@router.post("/notes/{note_id}/revisions", status_code=201)
def create_note_revision(
    note_id: uuid.UUID,
    payload: NoteRevisionCreate,
    user: CurrentUser,
    db: DbSession,
) -> dict[str, Any]:
    return revisions.create_note_revision(
        note_id=note_id,
        payload=payload,
        user=user,
        db=db,
    )


@router.post("/notes/{note_id}/evidence-preview")
def preview_note_evidence(
    note_id: uuid.UUID,
    payload: EvidencePreviewRequest,
    user: CurrentUser,
    db: DbSession,
) -> dict[str, Any]:
    """预览“采用所选资料”会得到什么——只读，绝不落库。

    预览绑定 ``based_on_version_id``：用户正在查看哪个版本，增减数量就按
    哪个版本的依据计算——绝不偷偷换成最新版本（采用按所选版本执行，预览
    必须对同一版本承诺）。响应携带 ``preview_token``（对版本、规范化就诊
    集合、材料哈希与规则版本的整体哈希），采用请求必须原样带回；服务端按
    当前数据库重算比对，期间材料变化即拒绝。Reports the encounter-set diff
    (added/removed, chronological patient list for the picker included) and
    whether recomputing the materials for the proposed set would change them.
    Ambiguous prescription diffs fail closed with the SAME 409 the adoption
    path raises, so the preview never promises anything adoption cannot do;
    the stored version and its evidence stay untouched.
    """

    return revisions.preview_note_evidence(
        note_id=note_id,
        payload=payload,
        user=user,
        db=db,
    )


@router.post("/patients/{patient_id}/notes", status_code=201)
def create_user_original_note(
    patient_id: uuid.UUID,
    payload: UserOriginalNoteCreate,
    user: CurrentUser,
    db: DbSession,
) -> dict[str, Any]:
    patient = _patient_with_writing_context(db, patient_id)
    if patient is None:
        raise HTTPException(status_code=404, detail="Patient not found")
    if payload.note_type == ApprenticeshipNoteType.TEACHER_NOTE and len(payload.encounter_ids) != 1:
        raise HTTPException(status_code=422, detail="跟师笔记必须且只能关联一次就诊")
    encounters = [_require_encounter_in_patient(patient, value) for value in payload.encounter_ids]
    evidence_ids = sorted({str(encounter.id) for encounter in encounters})
    snapshot = _build_evidence_snapshot(
        payload.note_type, patient, encounters, _direct_identifiers(patient)
    )
    row = _append_version(
        db,
        patient_id=patient.id,
        note_id=uuid.uuid4(),
        note_type=payload.note_type,
        version=1,
        version_type=NoteVersionType.USER_ORIGINAL,
        content=payload.content,
        evidence_encounter_ids=evidence_ids,
        source_context_hash=snapshot["context_hash"],
        evidence_snapshot=snapshot,
        structured_output=None,
        provider=None,
        model=None,
        prompt_version=None,
        based_on_version_id=None,
    )
    append_audit_event(
        db,
        action="note_user_original.created",
        entity_type="apprenticeship_note_version",
        entity_id=row.id,
        patient_id=patient.id,
        actor_type="user",
        after_redacted={
            "note_id": str(row.note_id),
            "note_type": row.note_type.value,
            "content_length": len(payload.content),
        },
    )
    db.commit()
    db.refresh(row)
    return _serialize_version(db, row)


@router.get("/patients/{patient_id}/notes")
def list_patient_notes(
    patient_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    limit: int = 200,
    offset: int = 0,
    sort: str = "first_created",
    note_type: ApprenticeshipNoteType | None = None,
    encounter_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    """该患者的师承作品列表：数据库侧过滤/排序/分页 + 摘要投影。

    条目语义与历史实现一致（latest 为最新版本，latest_final 为最新定稿，
    version_count 为该作品全部版本数——过滤只决定哪些作品入选，不改变计数）。
    分页/过滤全部在数据库内完成，页面行使用受限列投影——正文、AI 结构化输出
    与全量历史版本不进入列表查询（P1-B 计时驱动的改动，见
    Codex/outputs/perf_baseline_20260910.md）。

    - ``sort=first_created``（默认）：按作品首个版本创建时间升序（原语义）；
      ``sort=latest``：按最新版本创建时间降序（新建/刚更新的作品排最前）。
    - ``note_type`` / ``encounter_id``：按**最新版本**的类型与依据就诊过滤
      （version_count/latest_final 仍统计该作品全部版本）。
    """
    return listing.list_patient_notes(
        patient_id=patient_id,
        user=user,
        db=db,
        limit=limit,
        offset=offset,
        sort=sort,
        note_type=note_type,
        encounter_id=encounter_id,
    )


@router.get("/notes")
def list_all_notes(
    user: CurrentUser,
    db: DbSession,
    limit: int = 50,
    offset: int = 0,
    note_type: ApprenticeshipNoteType | None = None,
    patient_id: uuid.UUID | None = None,
    finalized: bool | None = None,
) -> dict[str, Any]:
    """Global writing library: every note with its latest edit AND latest final.

    ``latest`` is the newest version regardless of authorship layer;
    ``latest_final`` is the newest ``user_final`` version (null when the note
    was never finalized). Returning both keeps a previously finalized note
    visible after a new draft is appended on top of it.

    Filtering, ordering, paging and counting all happen INSIDE the database
    over the same restricted set; page rows use a summary projection so
    ``content`` and ``structured_output`` never enter a list query at all —
    the library stays light as the corpus grows (bodies load on demand in
    the editor). The latest-final lookup and per-note version counts are
    scoped to the current page's notes, not the whole corpus.
    """

    return listing.list_all_notes(
        user=user,
        db=db,
        limit=limit,
        offset=offset,
        note_type=note_type,
        patient_id=patient_id,
        finalized=finalized,
    )


@router.get("/notes/versions/{version_id}")
def get_note_version(
    version_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
) -> dict[str, Any]:
    """Resolve ONE version by id for save-result verification.

    A retryable save stores its ``request_id`` as the version row id, so the
    client answers “那次保存到底有没有入库？” with this lookup before deciding
    to retry: found -> the save landed (never retry); 404 -> safe to replay.
    """

    row = db.get(ApprenticeshipNoteVersion, version_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Version not found")
    return _serialize_version(db, row)


@router.get("/notes/{note_id}")
def get_note_history(
    note_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
) -> dict[str, Any]:
    versions = _note_versions(db, note_id)
    if not versions:
        raise HTTPException(status_code=404, detail="Note not found")
    evidence_dates = _encounter_date_map(
        db,
        (value for version in versions for value in version.evidence_encounter_ids),
    )
    patient = db.scalar(
        select(Patient)
        .options(selectinload(Patient.identities))
        .where(Patient.id == versions[0].patient_id)
    )
    latest_version = versions[-1]
    evidence_window = _evidence_window(
        _patient_encounter_rows(db, {latest_version.patient_id}).get(latest_version.patient_id, []),
        latest_version.evidence_encounter_ids,
        evidence_dates,
    )
    return {
        "note_id": str(note_id),
        "patient_id": str(versions[0].patient_id),
        "patient": _patient_label(patient) if patient else None,
        "note_type": versions[0].note_type.value,
        "evidence_window": evidence_window,
        # 已采用的资料是否与当前数据一致（编辑器据此提示“需要重新核对”，
        # 绝不据此把历史作品判成错误或过期）。
        "evidence_status": _evidence_status_for_version(db, latest_version),
        "versions": [_serialize_version(db, row, evidence_dates) for row in versions],
    }
