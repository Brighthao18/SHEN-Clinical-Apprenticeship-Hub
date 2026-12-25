"""Patient writing context and encounter selection for the notes API."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models.domain import Encounter, Patient, Prescription


def _patient_with_writing_context(db: Session, patient_id: uuid.UUID) -> Patient | None:
    return db.scalar(
        select(Patient)
        .where(Patient.id == patient_id)
        .options(
            selectinload(Patient.identities),
            selectinload(Patient.encounters).selectinload(Encounter.symptoms),
            selectinload(Patient.encounters).selectinload(Encounter.diagnoses),
            selectinload(Patient.encounters)
            .selectinload(Encounter.prescriptions)
            .selectinload(Prescription.items),
            selectinload(Patient.encounters).selectinload(Encounter.student_notes),
        )
    )


def _direct_identifiers(patient: Patient) -> list[str]:
    values: list[str] = []
    for identity in patient.identities:
        values.extend(
            value
            for value in (
                identity.real_name,
                identity.phone,
                identity.id_card,
                identity.address,
                identity.hospital_medical_record_number,
            )
            if value
        )
    return values


def _ordered_encounters(patient: Patient) -> list[Encounter]:
    return sorted(patient.encounters, key=lambda item: (item.encounter_at, str(item.id)))


def _require_encounter_in_patient(patient: Patient, encounter_id: uuid.UUID) -> Encounter:
    for encounter in patient.encounters:
        if encounter.id == encounter_id:
            return encounter
    raise HTTPException(status_code=422, detail="所选就诊不属于该患者")


def _select_encounter_range(
    patient: Patient, start: uuid.UUID | None, end: uuid.UUID | None
) -> list[Encounter]:
    ordered = _ordered_encounters(patient)
    if start is None and end is None:
        return ordered
    if start is None or end is None:
        raise HTTPException(status_code=422, detail="开始和结束就诊必须同时选择")
    encounter_ids = [encounter.id for encounter in ordered]
    try:
        start_index = encounter_ids.index(start)
        end_index = encounter_ids.index(end)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="所选就诊不属于该患者") from exc
    if start_index > end_index:
        raise HTTPException(status_code=422, detail="开始就诊不能晚于结束就诊")
    return ordered[start_index : end_index + 1]


def _patient_label(patient: Patient) -> dict[str, Any]:
    identity = patient.identities[0] if patient.identities else None
    real_name = identity.real_name if identity else None
    return {
        "id": str(patient.id),
        "internal_patient_code": patient.internal_patient_code,
        "display_name": f"{real_name[0]}某" if real_name else None,
    }
