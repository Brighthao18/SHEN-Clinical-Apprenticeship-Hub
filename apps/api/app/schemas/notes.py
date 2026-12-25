"""Request models of the apprenticeship writing API (跟师笔记 / 医案整理).

Consumed by ``app.api.routes.notes`` and the helpers in ``app.api.notes``.
"""

from __future__ import annotations

import uuid

from pydantic import BaseModel, Field

from app.models.enums import ApprenticeshipNoteType


class CaseRecordGenerateRequest(BaseModel):
    start_encounter_id: uuid.UUID | None = None
    end_encounter_id: uuid.UUID | None = None


class NoteRevisionCreate(BaseModel):
    content: str = Field(min_length=1)
    final: bool = False
    based_on_version_id: uuid.UUID | None = None
    request_id: uuid.UUID | None = None
    # 采用新资料整理：显式提供新依据的就诊集合（排序去重后写入新版本，并
    # 按当前数据库重算依据快照与上下文哈希）。缺省 = 修改文字，逐字继承所
    # 基于版本的依据。这是“人工整理也能更新依据”的接口基础。
    # 空范围在 schema 层与预览端点同样拒绝（min_length=1），约束保持一致。
    evidence_encounter_ids: list[uuid.UUID] | None = Field(default=None, min_length=1)
    # 预览凭证：采用请求必须携带 e-preview 响应返回的 preview_token，服务端
    # 按当前数据库重算后比对，不一致即拒绝（用户确认的快照必须就是入库的
    # 快照）。已按请求标识命中的历史重放不重新校验凭证。
    preview_token: str | None = None


class EvidencePreviewRequest(BaseModel):
    # 预览必须绑定“用户正在查看的版本”：不传就是含糊预览（可能按最新版本
    # 计算，而采用按所选版本执行），一律 422。
    based_on_version_id: uuid.UUID
    evidence_encounter_ids: list[uuid.UUID] = Field(min_length=1)


class UserOriginalNoteCreate(BaseModel):
    note_type: ApprenticeshipNoteType
    content: str = Field(min_length=1)
    title: str | None = Field(default=None, max_length=160)
    encounter_ids: list[uuid.UUID] = Field(min_length=1)
