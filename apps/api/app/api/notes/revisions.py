"""User revisions and the evidence-adoption preview.

``create_note_revision`` and ``preview_note_evidence`` hold the bodies of the
route handlers of the same name in ``app.api.routes.notes`` and take the
same parameter names. ``user`` is accepted only to mirror the handlers:
authentication is enforced by the route dependency. The two live together
because adopting new evidence must present the token the preview issued.
"""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.notes.context import (
    _direct_identifiers,
    _patient_with_writing_context,
    _require_encounter_in_patient,
)
from app.api.notes.evidence import (
    EVIDENCE_SNAPSHOT_SET_VERSION,
    _build_evidence_snapshot,
    _evidence_preview_token,
    _evidence_snapshot_summary,
    _patient_encounter_picker_rows,
    _strip_system_evidence_appendix,
)
from app.api.notes.versions import (
    _append_version,
    _append_version_resolving_conflicts,
    _latest_version,
    _serialize_version,
)
from app.models.domain import ApprenticeshipNoteVersion, Patient
from app.models.enums import ApprenticeshipNoteType, NoteVersionType
from app.schemas.notes import EvidencePreviewRequest, NoteRevisionCreate
from app.services.ai.context import DEIDENTIFICATION_VERSION
from app.services.ai.writing import WRITING_CONTEXT_VERSION
from app.services.audit import append_audit_event
from app.services.prescription_diff import (
    PRESCRIPTION_DIFF_ALGORITHM_VERSION,
    AmbiguousPrescriptionDiffError,
)


def create_note_revision(
    note_id: uuid.UUID,
    payload: NoteRevisionCreate,
    user: str,
    db: Session,
) -> dict[str, Any]:
    if payload.request_id and payload.based_on_version_id is None:
        raise HTTPException(status_code=422, detail="可重试保存必须指定所基于的版本")
    requested_evidence_ids = (
        sorted({str(value) for value in payload.evidence_encounter_ids})
        if payload.evidence_encounter_ids is not None
        else None
    )

    def replay() -> ApprenticeshipNoteVersion | None:
        existing = (
            db.get(ApprenticeshipNoteVersion, payload.request_id) if payload.request_id else None
        )
        if existing is not None and (
            existing.note_id != note_id
            or existing.content != payload.content
            or existing.based_on_version_id != payload.based_on_version_id
            or existing.version_type
            != (NoteVersionType.USER_FINAL if payload.final else NoteVersionType.USER_DRAFT)
            or (
                requested_evidence_ids is not None
                and sorted(existing.evidence_encounter_ids) != requested_evidence_ids
            )
        ):
            raise HTTPException(status_code=409, detail="保存标识已用于其他内容，请核对后重新提交")
        return existing

    existing = replay()
    if existing is not None:
        return _serialize_version(db, existing)
    latest = _latest_version(db, note_id)
    based_on = latest
    if payload.based_on_version_id is not None:
        candidate = db.scalar(
            select(ApprenticeshipNoteVersion).where(
                ApprenticeshipNoteVersion.id == payload.based_on_version_id,
                ApprenticeshipNoteVersion.note_id == note_id,
            )
        )
        if candidate is None:
            raise HTTPException(status_code=422, detail="所基于的版本不属于该笔记")
        based_on = candidate

    # 版本依据一致性：一次修订永远继承“所基于版本”的证据集合与上下文哈希，
    # 不取最新版本、不按当前数据库重算。编辑旧稿不会静默换到新依据；
    # 要采用新资料必须走重新生成（显式重算并追加版本）。
    # 依据快照：修改文字时逐字继承所基于版本的快照（含其哈希），历史材料
    # 原样随行；快照为 NULL 的历史版本保持 NULL，绝不按当前资料回填。
    replayed = False

    evidence_ids: list[str]
    adopted_snapshot: dict[str, Any] | None
    # 正文引用计数（确定性，只留痕不阻断）：采用新依据时统计“本次移除的
    # 就诊”在正文（剥离系统维护的依据附录、大小写不敏感）中的出现。口径
    # 有意窄于界面提示——界面还报告“未识别标识”等其他 UUID，两边数字不必
    # 相等；审计只回答“被移除的就诊是否仍被正文引用”。正文永远不会被
    # 自动改写，普通叙述是否仍然成立由用户核对。
    removed_encounter_reference_count = 0
    if payload.evidence_encounter_ids is None:
        evidence_ids = list(based_on.evidence_encounter_ids)
        adopted_snapshot = based_on.evidence_snapshot
        source_context_hash = based_on.source_context_hash
    else:
        # 采用新资料整理：显式的新依据集合，按当前数据库重算快照与哈希。
        # 跟师笔记仍然只允许一次就诊；快照构建命中歧义处方对比即整体失败
        # （fail closed），原依据保持不变。
        patient = _patient_with_writing_context(db, based_on.patient_id)
        if patient is None:
            raise HTTPException(status_code=404, detail="Patient not found")
        # 与预览端点同一套规范化：排序去重后解析，快照与入库集合永远一致。
        unique_ids = requested_evidence_ids or []
        encounters = [
            _require_encounter_in_patient(patient, uuid.UUID(value)) for value in unique_ids
        ]
        if based_on.note_type == ApprenticeshipNoteType.TEACHER_NOTE and len(encounters) != 1:
            raise HTTPException(status_code=422, detail="跟师笔记必须且只能关联一次就诊")
        try:
            adopted_snapshot = _build_evidence_snapshot(
                based_on.note_type, patient, encounters, _direct_identifiers(patient)
            )
        except AmbiguousPrescriptionDiffError as exc:
            raise HTTPException(
                status_code=409,
                detail=(
                    "PRESCRIPTION_DIFF_AMBIGUOUS：所选就诊范围存在无法唯一配对的处方，"
                    "采用新依据已停止，原依据保持不变"
                ),
            ) from exc
        # 预览凭证校验：采用前重算“此刻的快照会得到什么凭证”，与请求携带
        # 的凭证比对。材料在预览后变化、或预览与本次采用范围/版本不一致，
        # 一律拒绝并要求重新预览——用户确认的快照必须就是入库的快照。
        # （按请求标识命中的历史重放在更早处直接返回，不会走到这里。）
        if not payload.preview_token:
            raise HTTPException(
                status_code=422,
                detail="缺少预览凭证：请先预览拟采用的变化并确认后重试",
            )
        expected_token = _evidence_preview_token(
            note_id, based_on.id, unique_ids, adopted_snapshot
        )
        if payload.preview_token != expected_token:
            raise HTTPException(
                status_code=409,
                detail=(
                    "所选资料在预览后已发生变化（或预览与本次采用不匹配）："
                    "请重新预览并确认后再采用；原依据保持不变"
                ),
            )
        evidence_ids = unique_ids
        source_context_hash = adopted_snapshot["context_hash"]
        removed_ids = sorted(set(based_on.evidence_encounter_ids) - set(unique_ids))
        body_text = _strip_system_evidence_appendix(payload.content).lower()
        removed_encounter_reference_count = sum(
            1 for value in removed_ids if value.lower() in body_text
        )

    def build_version_row(version: int) -> ApprenticeshipNoteVersion:
        nonlocal replayed
        existing = replay()
        if existing is not None:
            replayed = True
            return existing
        return _append_version(
            db,
            row_id=payload.request_id,
            patient_id=based_on.patient_id,
            note_id=note_id,
            note_type=based_on.note_type,
            version=version,
            version_type=(
                NoteVersionType.USER_FINAL if payload.final else NoteVersionType.USER_DRAFT
            ),
            content=payload.content,
            evidence_encounter_ids=evidence_ids,
            source_context_hash=source_context_hash,
            evidence_snapshot=adopted_snapshot,
            structured_output=None,
            provider=None,
            model=None,
            prompt_version=None,
            based_on_version_id=based_on.id,
        )

    row = _append_version_resolving_conflicts(
        db,
        note_id=note_id,
        build_version_row=build_version_row,
    )
    if replayed:
        return _serialize_version(db, row)
    append_audit_event(
        db,
        action="note_version.revised",
        entity_type="apprenticeship_note_version",
        entity_id=row.id,
        patient_id=latest.patient_id,
        actor_type="user",
        after_redacted={
            "note_id": str(note_id),
            "version": row.version,
            "version_type": row.version_type.value,
            "based_on_version": based_on.version,
            "content_length": len(payload.content),
            "removed_encounter_reference_count": removed_encounter_reference_count,
        },
    )
    db.commit()
    db.refresh(row)
    return _serialize_version(db, row)


def _materials_breakdown(
    based_on: ApprenticeshipNoteVersion, patient: Patient | None
) -> dict[str, Any]:
    """把“材料变化”从单一哈希差异拆成可解释的三类。

    - ``kept_materials_changed``：按当前规则重算“原依据范围”，与该版本
      存储快照的哈希对比——回答“已有资料（就诊内容、补录）是否变了”。
    - ``rule_versions_changed``：存储快照各层版本号与当前常量的差异——
      规则变了会让哈希不可直接互比，必须单独呈现，不能混进“资料变化”。
    - 范围增减由 proposal.added/removed 表达，不在此重复。

    不可比较的情形如实降级并说明原因，绝不按当前资料回填历史快照。
    """

    stored = based_on.evidence_snapshot
    if stored is None:
        return {
            "comparable": False,
            "not_comparable_reason": "legacy_no_snapshot",
            "kept_materials_changed": False,
            "rule_versions_changed": {},
        }
    current_versions = {
        "set_version": EVIDENCE_SNAPSHOT_SET_VERSION,
        "context_version": WRITING_CONTEXT_VERSION,
        "prescription_diff_algorithm_version": PRESCRIPTION_DIFF_ALGORITHM_VERSION,
        "deidentification_version": DEIDENTIFICATION_VERSION,
    }
    rule_versions_changed = {
        key: {"stored": stored.get(key), "current": value}
        for key, value in current_versions.items()
        if stored.get(key) != value
    }
    base_ids = [str(value) for value in based_on.evidence_encounter_ids if value]
    if patient is None or not base_ids or (
        based_on.note_type == ApprenticeshipNoteType.TEACHER_NOTE and len(base_ids) != 1
    ):
        return {
            "comparable": False,
            "not_comparable_reason": "base_set_unavailable",
            "kept_materials_changed": False,
            "rule_versions_changed": rule_versions_changed,
        }
    try:
        base_encounters = [
            _require_encounter_in_patient(patient, uuid.UUID(value)) for value in base_ids
        ]
        base_snapshot = _build_evidence_snapshot(
            based_on.note_type, patient, base_encounters, _direct_identifiers(patient)
        )
    except HTTPException:
        return {
            "comparable": False,
            "not_comparable_reason": "base_set_unavailable",
            "kept_materials_changed": False,
            "rule_versions_changed": rule_versions_changed,
        }
    except AmbiguousPrescriptionDiffError:
        return {
            "comparable": False,
            "not_comparable_reason": "base_ambiguous",
            "kept_materials_changed": False,
            "rule_versions_changed": rule_versions_changed,
        }
    return {
        "comparable": True,
        "not_comparable_reason": None,
        "kept_materials_changed": (
            base_snapshot["context_hash"] != stored.get("context_hash")
        ),
        "rule_versions_changed": rule_versions_changed,
    }


def preview_note_evidence(
    note_id: uuid.UUID,
    payload: EvidencePreviewRequest,
    user: str,
    db: Session,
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

    latest = _latest_version(db, note_id)
    based_on = latest
    if payload.based_on_version_id != latest.id:
        candidate = db.scalar(
            select(ApprenticeshipNoteVersion).where(
                ApprenticeshipNoteVersion.id == payload.based_on_version_id,
                ApprenticeshipNoteVersion.note_id == note_id,
            )
        )
        if candidate is None:
            raise HTTPException(status_code=422, detail="预览所基于的版本不属于该笔记")
        based_on = candidate
    patient = _patient_with_writing_context(db, based_on.patient_id)
    if patient is None:
        raise HTTPException(status_code=404, detail="Patient not found")
    # 与采用路径同一套规范化：排序去重后解析，重复勾选不会算两次材料。
    proposed_ids = sorted({str(value) for value in payload.evidence_encounter_ids})
    encounters = [
        _require_encounter_in_patient(patient, uuid.UUID(value)) for value in proposed_ids
    ]
    if based_on.note_type == ApprenticeshipNoteType.TEACHER_NOTE and len(encounters) != 1:
        raise HTTPException(status_code=422, detail="跟师笔记必须且只能关联一次就诊")
    try:
        snapshot = _build_evidence_snapshot(
            based_on.note_type, patient, encounters, _direct_identifiers(patient)
        )
    except AmbiguousPrescriptionDiffError as exc:
        raise HTTPException(
            status_code=409,
            detail=(
                "PRESCRIPTION_DIFF_AMBIGUOUS：所选就诊范围存在无法唯一配对的处方，"
                "无法预览；原依据保持不变"
            ),
        ) from exc

    current_ids = [str(value) for value in based_on.evidence_encounter_ids]
    added = sorted(set(proposed_ids) - set(current_ids))
    removed = sorted(set(current_ids) - set(proposed_ids))
    return {
        "note_id": str(note_id),
        "note_type": based_on.note_type.value,
        "based_on_version": {
            "id": str(based_on.id),
            "version": based_on.version,
            "version_type": based_on.version_type.value,
        },
        "latest_version": {"id": str(latest.id), "version": latest.version},
        "current": {
            "evidence_encounters": current_ids,
            "source_context_hash": based_on.source_context_hash,
            "evidence_snapshot": _evidence_snapshot_summary(based_on.evidence_snapshot),
        },
        "patient_encounters": _patient_encounter_picker_rows(db, based_on.patient_id),
        "proposal": {
            "evidence_encounters": proposed_ids,
            "added": added,
            "removed": removed,
            "source_context_hash": snapshot["context_hash"],
            "evidence_snapshot": _evidence_snapshot_summary(snapshot),
            "preview_token": _evidence_preview_token(note_id, based_on.id, proposed_ids, snapshot),
        },
        "set_changed": bool(added or removed),
        "materials_changed": snapshot["context_hash"] != based_on.source_context_hash,
        "materials_breakdown": _materials_breakdown(based_on, patient),
    }
