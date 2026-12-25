"""Note lists: one patient's notes and the global writing library.

``list_patient_notes`` and ``list_all_notes`` hold the bodies of the route
handlers of the same name in ``app.api.routes.notes`` and take the same
parameter names; the routes keep the query defaults. ``user`` is accepted
only to mirror the handlers: authentication is enforced by the route
dependency.
"""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import HTTPException
from sqlalchemy import String, and_, func, select, true
from sqlalchemy.orm import Session, load_only, selectinload

from app.api.notes.context import _patient_label
from app.api.notes.evidence import _encounter_date_map, _evidence_window, _patient_encounter_rows
from app.api.notes.versions import _serialize_version
from app.models.domain import ApprenticeshipNoteVersion, Patient
from app.models.enums import ApprenticeshipNoteType, NoteVersionType


def list_patient_notes(
    patient_id: uuid.UUID,
    user: str,
    db: Session,
    limit: int,
    offset: int,
    sort: str,
    note_type: ApprenticeshipNoteType | None,
    encounter_id: uuid.UUID | None,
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
    if db.get(Patient, patient_id) is None:
        raise HTTPException(status_code=404, detail="Patient not found")
    if sort not in {"first_created", "latest"}:
        raise HTTPException(status_code=422, detail="sort 仅支持 first_created 或 latest")
    limit = max(1, min(limit, 200))
    offset = max(0, offset)

    per_note = (
        select(
            ApprenticeshipNoteVersion.note_id,
            func.max(ApprenticeshipNoteVersion.version).label("max_version"),
            func.count(ApprenticeshipNoteVersion.id).label("version_count"),
            func.min(ApprenticeshipNoteVersion.created_at).label("first_created_at"),
            func.max(ApprenticeshipNoteVersion.created_at).label("last_created_at"),
        )
        .where(ApprenticeshipNoteVersion.patient_id == patient_id)
        .group_by(ApprenticeshipNoteVersion.note_id)
        .subquery()
    )
    # 每个作品的最新版本行：过滤条件（类型/依据就诊）作用在最新版本上，
    # 但 version_count / latest_final 仍基于该作品的全部版本。
    latest_rows = (
        select(ApprenticeshipNoteVersion)
        .join(
            per_note,
            and_(
                ApprenticeshipNoteVersion.note_id == per_note.c.note_id,
                ApprenticeshipNoteVersion.version == per_note.c.max_version,
            ),
        )
        .subquery()
    )
    base = select(per_note).join(latest_rows, latest_rows.c.note_id == per_note.c.note_id)
    if note_type is not None:
        base = base.where(latest_rows.c.note_type == note_type)
    if encounter_id is not None:
        # evidence_encounter_ids 是 JSON 数组：文本包含该就诊 id 即视为关联
        # （uuid 字符串格式固定，不存在歧义子串）。
        base = base.where(
            latest_rows.c.evidence_encounter_ids.cast(String).like(f"%{encounter_id}%")
        )
    total = db.scalar(select(func.count()).select_from(base.subquery()))
    if sort == "latest":
        ordering = (per_note.c.last_created_at.desc(), per_note.c.note_id.desc())
    else:
        ordering = (per_note.c.first_created_at.asc(), per_note.c.note_id.asc())
    page = db.execute(base.order_by(*ordering).offset(offset).limit(limit)).all()
    page_meta = {row.note_id: row for row in page}
    page_ids = [row.note_id for row in page]

    # 页面行的受限列投影（与全局 /notes 列表同一套列集合）。
    summary_load = load_only(
        ApprenticeshipNoteVersion.id,
        ApprenticeshipNoteVersion.note_id,
        ApprenticeshipNoteVersion.patient_id,
        ApprenticeshipNoteVersion.note_type,
        ApprenticeshipNoteVersion.version,
        ApprenticeshipNoteVersion.version_type,
        ApprenticeshipNoteVersion.title,
        ApprenticeshipNoteVersion.evidence_encounter_ids,
        ApprenticeshipNoteVersion.source_context_hash,
        ApprenticeshipNoteVersion.evidence_snapshot,
        ApprenticeshipNoteVersion.provider,
        ApprenticeshipNoteVersion.model,
        ApprenticeshipNoteVersion.prompt_version,
        ApprenticeshipNoteVersion.deidentification_version,
        ApprenticeshipNoteVersion.based_on_version_id,
        ApprenticeshipNoteVersion.created_at,
    )
    latest_join = and_(
        ApprenticeshipNoteVersion.note_id == per_note.c.note_id,
        ApprenticeshipNoteVersion.version == per_note.c.max_version,
    )
    final_pairs = (
        select(
            ApprenticeshipNoteVersion.note_id,
            func.max(ApprenticeshipNoteVersion.version).label("max_version"),
        )
        .where(
            ApprenticeshipNoteVersion.patient_id == patient_id,
            ApprenticeshipNoteVersion.version_type == NoteVersionType.USER_FINAL,
            ApprenticeshipNoteVersion.note_id.in_(page_ids) if page_ids else true(),
        )
        .group_by(ApprenticeshipNoteVersion.note_id)
        .subquery()
    )
    final_join = and_(
        ApprenticeshipNoteVersion.note_id == final_pairs.c.note_id,
        ApprenticeshipNoteVersion.version == final_pairs.c.max_version,
    )
    latest_row: dict[uuid.UUID, ApprenticeshipNoteVersion] = {}
    final_row: dict[uuid.UUID, ApprenticeshipNoteVersion] = {}
    if page_ids:
        for row in db.scalars(
            select(ApprenticeshipNoteVersion)
            .join(per_note, latest_join)
            .where(ApprenticeshipNoteVersion.note_id.in_(page_ids))
            .options(summary_load)
        ).all():
            latest_row[row.note_id] = row
        for row in db.scalars(
            select(ApprenticeshipNoteVersion)
            .join(final_pairs, final_join)
            .options(summary_load)
        ).all():
            final_row[row.note_id] = row

    evidence_ids = [
        value
        for row in [*latest_row.values(), *final_row.values()]
        for value in row.evidence_encounter_ids
    ]
    evidence_dates = _encounter_date_map(db, evidence_ids)
    encounter_rows = _patient_encounter_rows(db, {patient_id})

    items: list[dict[str, Any]] = []
    for note_id in page_ids:
        row = latest_row.get(note_id)
        if row is None:
            continue
        meta = page_meta[note_id]
        note: dict[str, Any] = {
            "note_id": str(note_id),
            "patient_id": str(patient_id),
            "note_type": row.note_type.value,
            "version_count": meta.version_count,
            "first_created_at": meta.first_created_at,
            "latest": _serialize_version(db, row, evidence_dates, summary=True),
            "latest_final": None,
            "evidence_window": _evidence_window(
                encounter_rows.get(patient_id, []),
                row.evidence_encounter_ids,
                evidence_dates,
            ),
        }
        final = final_row.get(note_id)
        if final is not None:
            note["latest_final"] = _serialize_version(db, final, evidence_dates, summary=True)
        items.append(note)
    return {"items": items, "total": total, "limit": limit, "offset": offset}


def list_all_notes(
    user: str,
    db: Session,
    limit: int,
    offset: int,
    note_type: ApprenticeshipNoteType | None,
    patient_id: uuid.UUID | None,
    finalized: bool | None,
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

    limit = max(1, min(limit, 200))
    offset = max(0, offset)

    # 列表摘要投影：正文与 AI 结构化输出永不进入列表查询。
    summary_load = load_only(
        ApprenticeshipNoteVersion.id,
        ApprenticeshipNoteVersion.note_id,
        ApprenticeshipNoteVersion.patient_id,
        ApprenticeshipNoteVersion.note_type,
        ApprenticeshipNoteVersion.version,
        ApprenticeshipNoteVersion.version_type,
        ApprenticeshipNoteVersion.title,
        ApprenticeshipNoteVersion.evidence_encounter_ids,
        ApprenticeshipNoteVersion.source_context_hash,
        ApprenticeshipNoteVersion.evidence_snapshot,
        ApprenticeshipNoteVersion.provider,
        ApprenticeshipNoteVersion.model,
        ApprenticeshipNoteVersion.prompt_version,
        ApprenticeshipNoteVersion.deidentification_version,
        ApprenticeshipNoteVersion.based_on_version_id,
        ApprenticeshipNoteVersion.created_at,
    )

    latest_pairs = (
        select(
            ApprenticeshipNoteVersion.note_id,
            func.max(ApprenticeshipNoteVersion.version).label("max_version"),
        )
        .group_by(ApprenticeshipNoteVersion.note_id)
        .subquery()
    )
    latest_join = and_(
        ApprenticeshipNoteVersion.note_id == latest_pairs.c.note_id,
        ApprenticeshipNoteVersion.version == latest_pairs.c.max_version,
    )
    # 过滤器都作用于“最新版本”这一行：定稿筛选跟随 latest 的层级，
    # 与旧的 Python 侧过滤语义完全一致。
    conditions = []
    if note_type is not None:
        conditions.append(ApprenticeshipNoteVersion.note_type == note_type)
    if patient_id is not None:
        conditions.append(ApprenticeshipNoteVersion.patient_id == patient_id)
    if finalized is not None:
        conditions.append(
            ApprenticeshipNoteVersion.version_type == NoteVersionType.USER_FINAL
            if finalized
            else ApprenticeshipNoteVersion.version_type != NoteVersionType.USER_FINAL
        )

    total = db.scalar(
        select(func.count())
        .select_from(ApprenticeshipNoteVersion)
        .join(latest_pairs, latest_join)
        .where(*conditions)
    )
    latest_rows = list(
        db.scalars(
            select(ApprenticeshipNoteVersion)
            .join(latest_pairs, latest_join)
            .where(*conditions)
            .options(summary_load)
            .order_by(
                ApprenticeshipNoteVersion.created_at.desc(),
                ApprenticeshipNoteVersion.note_id.desc(),
            )
            .offset(offset)
            .limit(limit)
        ).all()
    )

    # 最新定稿版本与版本计数只查当前页涉及的作品：定稿后追加的新草稿不能
    # 让此前定稿从列表里消失，但其他页作品的定稿与本文无关。
    final_by_note: dict[uuid.UUID, ApprenticeshipNoteVersion] = {}
    counts: dict[uuid.UUID, tuple[int, Any]] = {}
    page_note_ids = [row.note_id for row in latest_rows]
    if page_note_ids:
        final_pairs = (
            select(
                ApprenticeshipNoteVersion.note_id,
                func.max(ApprenticeshipNoteVersion.version).label("max_version"),
            )
            .where(
                ApprenticeshipNoteVersion.version_type == NoteVersionType.USER_FINAL,
                ApprenticeshipNoteVersion.note_id.in_(page_note_ids),
            )
            .group_by(ApprenticeshipNoteVersion.note_id)
            .subquery()
        )
        final_by_note = {
            row.note_id: row
            for row in db.scalars(
                select(ApprenticeshipNoteVersion)
                .join(
                    final_pairs,
                    (ApprenticeshipNoteVersion.note_id == final_pairs.c.note_id)
                    & (ApprenticeshipNoteVersion.version == final_pairs.c.max_version),
                )
                .options(summary_load)
            ).all()
        }
        counts = {
            note_id: (version_count, first_created)
            for note_id, version_count, first_created in db.execute(
                select(
                    ApprenticeshipNoteVersion.note_id,
                    func.count(ApprenticeshipNoteVersion.id),
                    func.min(ApprenticeshipNoteVersion.created_at),
                )
                .where(ApprenticeshipNoteVersion.note_id.in_(page_note_ids))
                .group_by(ApprenticeshipNoteVersion.note_id)
            ).all()
        }

    evidence_dates = _encounter_date_map(
        db,
        (
            value
            for row in [*latest_rows, *final_by_note.values()]
            for value in row.evidence_encounter_ids
        ),
    )
    patient_rows: dict[uuid.UUID, Patient] = {}
    patient_ids = {row.patient_id for row in latest_rows}
    if patient_ids:
        patient_rows = {
            patient.id: patient
            for patient in db.scalars(
                select(Patient)
                .options(selectinload(Patient.identities))
                .where(Patient.id.in_(patient_ids))
            ).all()
        }
    encounter_rows = _patient_encounter_rows(db, patient_ids)

    items = []
    for row in latest_rows:
        final_row = final_by_note.get(row.note_id)
        version_count, first_created = counts.get(row.note_id, (1, row.created_at))
        patient = patient_rows.get(row.patient_id)
        items.append(
            {
                "note_id": str(row.note_id),
                "patient_id": str(row.patient_id),
                "patient": _patient_label(patient) if patient else None,
                "note_type": row.note_type.value,
                "version_count": version_count,
                "first_created_at": first_created,
                "latest": _serialize_version(db, row, evidence_dates, summary=True),
                "latest_final": (
                    _serialize_version(db, final_row, evidence_dates, summary=True)
                    if final_row is not None
                    else None
                ),
                "evidence_window": _evidence_window(
                    encounter_rows.get(row.patient_id, []),
                    row.evidence_encounter_ids,
                    evidence_dates,
                ),
            }
        )
    return {"items": items, "total": total, "limit": limit, "offset": offset}
