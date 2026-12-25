"""AI draft generation for teacher notes and case records.

The writing provider is resolved through this module's
``get_apprenticeship_writing_provider`` name; tests substitute it here.
"""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.notes.context import _direct_identifiers, _ordered_encounters
from app.api.notes.evidence import EVIDENCE_SNAPSHOT_SET_VERSION
from app.api.notes.versions import _append_version, _append_version_resolving_conflicts
from app.models.domain import (
    ApprenticeshipNoteVersion,
    Encounter,
    Patient,
    PromptTemplate,
    PromptVersion,
)
from app.models.enums import AITaskType, ApprenticeshipNoteType, NoteVersionType
from app.services.ai.context import DEIDENTIFICATION_VERSION
from app.services.ai.gateway import (
    AIProviderError,
    context_hash,
    get_apprenticeship_writing_provider,
)
from app.services.ai.writing import (
    CASE_RECORD_PROMPT_VERSION,
    CASE_RECORD_SYSTEM_PROMPT,
    TEACHER_NOTE_PROMPT_VERSION,
    TEACHER_NOTE_SYSTEM_PROMPT,
    WRITING_CONTEXT_VERSION,
    CaseRecordContext,
    CaseRecordDraft,
    TeacherNoteContext,
    TeacherNoteDraft,
    WritingContextBuilder,
    WritingRejected,
    render_case_record,
    render_teacher_note,
    validate_case_record_output,
    validate_teacher_note_output,
)
from app.services.prescription_diff import (
    PRESCRIPTION_DIFF_ALGORITHM_VERSION,
    AmbiguousPrescriptionDiffError,
)


def _writing_prompt_version(
    db: Session,
    *,
    task_type: AITaskType,
    version_number: int,
    prompt_text: str,
    output_schema: dict[str, Any],
) -> PromptVersion:
    template = db.scalar(select(PromptTemplate).where(PromptTemplate.key == task_type.value))
    if template is None:
        template = PromptTemplate(
            key=task_type.value,
            task_type=task_type,
            description="Phase 9 evidence-grounded apprenticeship note drafting",
        )
        db.add(template)
        db.flush()
    prompt_version = db.scalar(
        select(PromptVersion).where(
            PromptVersion.template_id == template.id,
            PromptVersion.version == version_number,
        )
    )
    if prompt_version is None:
        prompt_version = PromptVersion(
            template_id=template.id,
            version=version_number,
            prompt_text=prompt_text,
            available_context={
                "committed_rows_only": True,
                "provenance": ["physician_record", "student_note", "ai_extracted"],
                "phase7_prescription_diff": "required_direct_input",
                "patient_identity": False,
                "ocr_reinvocation": False,
            },
            retrieval_policy={
                "scope": "explicit_note_evidence_encounters",
                "single_call": True,
                "rag": False,
            },
            output_schema=output_schema,
            status="active",
        )
        db.add(prompt_version)
        db.flush()
    return prompt_version


def _generate_ai_draft_version(
    db: Session,
    *,
    patient: Patient,
    note_type: ApprenticeshipNoteType,
    encounters: list[Encounter],
    note_id: uuid.UUID,
    based_on_version_id: uuid.UUID | None,
) -> ApprenticeshipNoteVersion:
    direct_identifiers = _direct_identifiers(patient)
    # Fail closed before any prompt-template rows are written.
    if get_apprenticeship_writing_provider(db) is None:
        raise HTTPException(
            status_code=503,
            detail="请先在设置中配置并启用“师承写作 Provider”",
        )
    builder = WritingContextBuilder()
    if note_type == ApprenticeshipNoteType.TEACHER_NOTE:
        ordered = _ordered_encounters(patient)
        target = encounters[0]
        index = ordered.index(target)
        previous = ordered[index - 1] if index > 0 else None
        try:
            context: TeacherNoteContext | CaseRecordContext = builder.build_teacher_note_context(
                patient, target, previous, direct_identifiers
            )
        except AmbiguousPrescriptionDiffError as exc:
            raise HTTPException(
                status_code=409,
                detail=(
                    "PRESCRIPTION_DIFF_AMBIGUOUS：该就诊与前诊存在无法唯一配对的处方，"
                    "跟师笔记已停止生成，未让 AI 猜测"
                ),
            ) from exc
        prompt_task_type = AITaskType.TEACHER_NOTE_GENERATION
        prompt_version_number = TEACHER_NOTE_PROMPT_VERSION
        prompt_text = TEACHER_NOTE_SYSTEM_PROMPT
        prompt_output_schema: dict[str, Any] = TeacherNoteDraft.model_json_schema()
    else:
        try:
            context = builder.build_case_record_context(patient, encounters, direct_identifiers)
        except AmbiguousPrescriptionDiffError as exc:
            raise HTTPException(
                status_code=409,
                detail=(
                    "PRESCRIPTION_DIFF_AMBIGUOUS：所选范围存在无法唯一配对的处方，"
                    "医案整理已停止生成，未让 AI 猜测"
                ),
            ) from exc
        prompt_task_type = AITaskType.CASE_RECORD_GENERATION
        prompt_version_number = CASE_RECORD_PROMPT_VERSION
        prompt_text = CASE_RECORD_SYSTEM_PROMPT
        prompt_output_schema = CaseRecordDraft.model_json_schema()

    provider = get_apprenticeship_writing_provider(db)
    if provider is None:
        raise HTTPException(
            status_code=503,
            detail="请先在设置中配置并启用“师承写作 Provider”",
        )
    prompt_row = _writing_prompt_version(
        db,
        task_type=prompt_task_type,
        version_number=prompt_version_number,
        prompt_text=prompt_text,
        output_schema=prompt_output_schema,
    )
    context_payload = context.model_dump(mode="json")
    try:
        provider_result = provider.run(
            prompt=prompt_row.prompt_text,
            context=context_payload,
            schema=prompt_row.output_schema,
        )
        if isinstance(context, TeacherNoteContext):
            teacher_draft = validate_teacher_note_output(provider_result.structured_output, context)
            rendered = render_teacher_note(teacher_draft, context)
            structured_output_payload = teacher_draft.model_dump(mode="json")
        else:
            case_draft = validate_case_record_output(provider_result.structured_output, context)
            rendered = render_case_record(case_draft, context)
            structured_output_payload = case_draft.model_dump(mode="json")
    except AIProviderError as exc:
        db.rollback()
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except WritingRejected as exc:
        db.rollback()
        raise HTTPException(
            status_code=502,
            detail="AI 输出未通过结构或证据校验，未保存本次草稿",
        ) from exc

    evidence_encounter_ids = sorted({str(encounter.id) for encounter in encounters})
    evidence_snapshot: dict[str, Any] = {
        "set_version": EVIDENCE_SNAPSHOT_SET_VERSION,
        "context_version": WRITING_CONTEXT_VERSION,
        "prescription_diff_algorithm_version": PRESCRIPTION_DIFF_ALGORITHM_VERSION,
        "deidentification_version": DEIDENTIFICATION_VERSION,
        "context_hash": context_hash(context_payload),
        "context": context_payload,
    }

    def build_version_row(version: int) -> ApprenticeshipNoteVersion:
        # A conflict rollback discards the prompt-template upsert made before
        # the provider call, so it repeats inside the retry scope; it is an
        # upsert and resolves to the identical row.
        prompt_row = _writing_prompt_version(
            db,
            task_type=prompt_task_type,
            version_number=prompt_version_number,
            prompt_text=prompt_text,
            output_schema=prompt_output_schema,
        )
        return _append_version(
            db,
            patient_id=patient.id,
            note_id=note_id,
            note_type=note_type,
            version=version,
            version_type=NoteVersionType.AI_DRAFT,
            content=rendered,
            evidence_encounter_ids=evidence_encounter_ids,
            source_context_hash=evidence_snapshot["context_hash"],
            evidence_snapshot=evidence_snapshot,
            structured_output=structured_output_payload,
            provider=provider_result.provider,
            model=provider_result.model,
            prompt_version=prompt_row.version,
            based_on_version_id=based_on_version_id,
        )

    # The provider call above happened exactly once; only the append retries.
    return _append_version_resolving_conflicts(
        db,
        note_id=note_id,
        build_version_row=build_version_row,
    )
