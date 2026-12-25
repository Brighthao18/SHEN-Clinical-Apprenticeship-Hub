"""Speed budget for the read endpoints the workspace opens all day.

Seeds a from-scratch synthetic dataset, then reads each endpoint through the
full ASGI stack and checks two budgets:

* SQL statements per request — exact and machine-independent. This is the
  guard that matters: a per-row lookup (N+1) shows up here as tens or hundreds
  of extra statements long before anyone feels it.
* Median wall time — deliberately generous, so it only trips on a real
  regression and not on a busy CI runner.

It runs with the normal suite on every platform (in-memory SQLite by default,
PostgreSQL in CI). To look at a larger scale by hand:

    SHEN_BENCH_PATIENTS=2000 python -m pytest tests/test_speed_budget.py -s

The statement budgets hold at any scale; the time budgets are for the default.
"""

from __future__ import annotations

import hashlib
import os
import random
import statistics
import time
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, insert

from app.db.session import SessionLocal, engine
from app.db.types import pii_fingerprint
from app.models.domain import (
    ApprenticeshipNoteVersion,
    Diagnosis,
    Document,
    Encounter,
    ImportBatch,
    ImportItem,
    Patient,
    PatientIdentity,
    Prescription,
    PrescriptionItem,
    ReviewItem,
    StudentNote,
    SymptomObservation,
)
from app.models.enums import (
    ApprenticeshipNoteType,
    DiagnosisType,
    DocumentType,
    DoseScope,
    DoseSource,
    NoteKind,
    NoteVersionType,
    ProcessingStatus,
    ReviewStatus,
    Sex,
    SourceType,
    SymptomStatus,
)

DEFAULT_PATIENTS = 120
BASE = datetime(2026, 1, 5, 9, 0, tzinfo=UTC)
HOSPITAL = "合成实验医院"
HERBS = [
    "白术", "茯苓", "黄芪", "丹参", "当归", "川芎", "白芍", "熟地黄", "党参", "甘草",
    "陈皮", "半夏", "柴胡", "黄芩", "桂枝", "生姜", "大枣", "防风", "荆芥", "薄荷",
]
FILLER = "合成病历文本：近两周反复咳嗽，痰白量多，晨起明显，纳可，眠一般，二便调。"
RUNS = 5

# endpoint key -> (max SQL statements, max median milliseconds).
# Statement budgets sit one above what each endpoint needs today, so a small
# honest addition fits and a per-row lookup does not.
BUDGETS: dict[str, tuple[int, int]] = {
    "dashboard": (11, 600),
    "patient list (50)": (5, 600),
    "patient workspace index (30 visits)": (7, 600),
    "one visit": (8, 600),
    "patient works (20)": (8, 600),
    "writing library (20)": (9, 600),
    "one work, all versions": (14, 900),
    "review list (20)": (3, 600),
    "import status (20 files)": (5, 600),
}


def _seed(patient_count: int) -> dict[str, str]:
    """Deterministic synthetic data; patient 0 is the heavy one (30 visits)."""

    rng = random.Random(20260105)
    patients, identities, documents, encounters = [], [], [], []
    symptoms, diagnoses, prescriptions, items = [], [], [], []
    student_notes, reviews, versions = [], [], []
    heavy_id = uuid.UUID(int=1)
    heavy_encounters: list[uuid.UUID] = []
    doc_index = 0
    for index in range(patient_count):
        patient_id = heavy_id if index == 0 else uuid.UUID(int=index + 1)
        visit_count = 30 if index == 0 else rng.choice([1, 1, 2, 2, 3, 5, 8])
        dates = [BASE + timedelta(days=14 * visit, hours=index % 7) for visit in range(visit_count)]
        name, mrn = f"合成{index:05d}", f"SYN{index:07d}"
        patients.append(
            {
                "id": patient_id,
                "internal_patient_code": f"P{index:06d}",
                "sex": Sex.FEMALE if index % 2 else Sex.MALE,
                "estimated_birth_year": 1950 + index % 50,
                "first_encounter_at": dates[0],
                "last_encounter_at": dates[-1],
            }
        )
        identities.append(
            {
                "id": uuid.uuid4(),
                "patient_id": patient_id,
                "hospital": HOSPITAL,
                "real_name": name,
                "hospital_medical_record_number": mrn,
                "real_name_fingerprint": pii_fingerprint(name),
                "mrn_fingerprint": pii_fingerprint(mrn),
            }
        )
        for visit, at in enumerate(dates):
            doc_index += 1
            document_id, encounter_id, prescription_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
            if index == 0:
                heavy_encounters.append(encounter_id)
            digest = hashlib.sha256(f"speed-budget-{doc_index}".encode()).hexdigest()
            documents.append(
                {
                    "id": document_id,
                    "original_filename": f"synthetic-{doc_index}.jpg",
                    "original_file_path": f"synthetic/{digest}.jpg",
                    "sha256": digest,
                    "byte_size": 350_000,
                    "mime_type": "image/jpeg",
                    "document_type": DocumentType.OUTPATIENT_RECORD,
                    "uploaded_at": at,
                    "ocr_provider": "mock",
                    "ocr_text": FILLER * 20,
                    "ocr_raw_result": {"pages": [{"blocks": [{"text": FILLER}] * 20}]},
                    "processing_payload": {},
                    "structured_snapshot": {"fields": [FILLER] * 10},
                    "processing_status": ProcessingStatus.ACCEPTED,
                    "created_at": at,
                    "updated_at": at,
                }
            )
            encounters.append(
                {
                    "id": encounter_id,
                    "patient_id": patient_id,
                    "primary_document_id": document_id,
                    "hospital": HOSPITAL,
                    "department": "中医内科",
                    "physician": "合成医师",
                    "encounter_at": at,
                    "age_at_encounter": 30 + index % 50,
                    "chief_complaint_raw": f"咳嗽{visit + 1}周，痰多",
                    "present_illness_raw": FILLER * 6,
                    "past_history_raw": FILLER,
                    "allergy_raw": "否认",
                    "raw_source_type": SourceType.PHYSICIAN_RECORD,
                }
            )
            for position in range(3):
                symptoms.append(
                    {
                        "id": uuid.uuid4(),
                        "encounter_id": encounter_id,
                        "symptom_raw": f"症状{position}",
                        "symptom_normalized": f"症状{position}",
                        "status": SymptomStatus.PRESENT,
                        "source_type": SourceType.PHYSICIAN_RECORD,
                        "evidence_document_id": document_id,
                    }
                )
            for position in range(2):
                diagnoses.append(
                    {
                        "id": uuid.uuid4(),
                        "encounter_id": encounter_id,
                        "diagnosis_type": (
                            DiagnosisType.TCM_PATTERN if position else DiagnosisType.TCM_DISEASE
                        ),
                        "name_raw": "痰湿蕴肺" if position else "咳嗽",
                        "name_normalized": "痰湿蕴肺" if position else "咳嗽",
                        "is_primary": not position,
                        "source_type": SourceType.PHYSICIAN_RECORD,
                        "evidence_document_id": document_id,
                    }
                )
            prescriptions.append(
                {
                    "id": prescription_id,
                    "encounter_id": encounter_id,
                    "evidence_document_id": document_id,
                    "total_decoctions": 7,
                    "raw_instruction_text": "水煎服，日一剂",
                    "source_type": SourceType.PHYSICIAN_RECORD,
                }
            )
            for line, herb in enumerate(rng.sample(HERBS, 14), start=1):
                items.append(
                    {
                        "id": uuid.uuid4(),
                        "prescription_id": prescription_id,
                        "line_number": line,
                        "original_text": f"{herb}(10g)2包",
                        "is_basic_drug": True,
                        "raw_drug_name": herb,
                        "canonical_drug_name": herb,
                        "normalization_status": "normalized",
                        "explicit_package_dose_g": Decimal("10"),
                        "package_count": Decimal("2"),
                        "original_package_unit": "包",
                        "normalized_package_unit": "package",
                        "calculated_dose_g": Decimal("20"),
                        "dose_source": DoseSource.EXPLICIT,
                        "dose_scope": DoseScope.PER_DECOCTION,
                        "parser_version": "speed-budget",
                        "confidence": Decimal("0.99"),
                        "review_status": ReviewStatus.RESOLVED,
                    }
                )
            if visit % 3 == 0:
                student_notes.append(
                    {
                        "id": uuid.uuid4(),
                        "patient_id": patient_id,
                        "encounter_id": encounter_id,
                        "note_kind": NoteKind.TONGUE,
                        "content": "舌淡红苔白腻（合成）",
                        "source_type": SourceType.STUDENT_NOTE,
                        "version": 1,
                        "created_at": at,
                        "updated_at": at,
                    }
                )
            if doc_index % 4 == 0:
                reviews.append(
                    {
                        "id": uuid.uuid4(),
                        "document_id": document_id,
                        "encounter_id": encounter_id,
                        "issue_code": "HOSPITAL_SPECIFICATION_UNKNOWN",
                        "field_path": "prescription.items[0]",
                        "severity": "warning",
                        "blocking": False,
                        "observed_value": {"drug": "合成药", "package_count": "2"},
                        "status": ReviewStatus.OPEN,
                        "created_at": at,
                        "updated_at": at,
                    }
                )

    batch_id = uuid.uuid4()
    batch_documents = documents[:20]
    batches = [
        {
            "id": batch_id,
            "label": "合成批次",
            "status": ProcessingStatus.ACCEPTED,
            "total_items": len(batch_documents),
            "accepted_items": len(batch_documents),
            "created_at": BASE,
            "updated_at": BASE,
        }
    ]
    import_items = [
        {
            "id": uuid.uuid4(),
            "batch_id": batch_id,
            "ordinal": ordinal,
            "original_filename": document["original_filename"],
            "document_id": document["id"],
            "status": ProcessingStatus.ACCEPTED,
            "created_at": BASE,
            "updated_at": BASE,
        }
        for ordinal, document in enumerate(batch_documents, start=1)
    ]

    first_note_id = uuid.uuid4()
    for number in range(60):
        note_id = first_note_id if number == 0 else uuid.uuid4()
        owner = heavy_id if number < 30 else patients[1 + number % (patient_count - 1)]["id"]
        for version in range(1, 6):
            at = BASE + timedelta(days=400, hours=number * 5 + version)
            versions.append(
                {
                    "id": uuid.uuid4(),
                    "note_id": note_id,
                    "patient_id": owner,
                    "note_type": ApprenticeshipNoteType.CASE_RECORD,
                    "version": version,
                    "version_type": (
                        NoteVersionType.USER_FINAL if version == 5 else NoteVersionType.USER_DRAFT
                    ),
                    "title": f"合成作品 {number:03d}",
                    "content": FILLER * 20,
                    "evidence_encounter_ids": [str(heavy_encounters[0])],
                    "source_context_hash": hashlib.sha256(f"note-{number}".encode()).hexdigest(),
                    "evidence_snapshot": {"context_text": FILLER * 20},
                    "deidentification_version": "speed-budget",
                    "created_at": at,
                    "updated_at": at,
                }
            )

    with SessionLocal() as session:
        for model, rows in (
            (Patient, patients),
            (PatientIdentity, identities),
            (Document, documents),
            (Encounter, encounters),
            (SymptomObservation, symptoms),
            (Diagnosis, diagnoses),
            (Prescription, prescriptions),
            (PrescriptionItem, items),
            (StudentNote, student_notes),
            (ReviewItem, reviews),
            (ImportBatch, batches),
            (ImportItem, import_items),
            (ApprenticeshipNoteVersion, versions),
        ):
            for start in range(0, len(rows), 2000):
                session.execute(insert(model), rows[start : start + 2000])
        session.commit()
    return {
        "patient": str(heavy_id),
        "encounter": str(heavy_encounters[-1]),
        "note": str(first_note_id),
        "batch": str(batch_id),
        "encounters": str(len(encounters)),
        "items": str(len(items)),
    }


def _measure(client: TestClient, headers: dict[str, str], path: str) -> tuple[int, float, int]:
    """(SQL statements for one request, median milliseconds, response bytes)."""

    statements = 0

    def _count(*_args) -> None:
        nonlocal statements
        statements += 1

    warm = client.get(path, headers=headers)
    assert warm.status_code == 200, f"{path}: {warm.status_code} {warm.text[:200]}"
    event.listen(engine, "before_cursor_execute", _count)
    try:
        counted = client.get(path, headers=headers)
    finally:
        event.remove(engine, "before_cursor_execute", _count)
    assert counted.status_code == 200
    timings = []
    for _ in range(RUNS):
        started = time.perf_counter()
        response = client.get(path, headers=headers)
        timings.append((time.perf_counter() - started) * 1000)
        assert response.status_code == 200
    return statements, statistics.median(timings), len(counted.content)


def test_read_endpoints_stay_within_their_speed_budget(
    client: TestClient, auth_headers: dict[str, str], capsys: pytest.CaptureFixture[str]
) -> None:
    patient_count = int(os.environ.get("SHEN_BENCH_PATIENTS", DEFAULT_PATIENTS))
    seeded = _seed(patient_count)
    paths = {
        "dashboard": "/api/v1/dashboard",
        "patient list (50)": "/api/v1/patients?limit=50",
        "patient workspace index (30 visits)": f"/api/v1/patients/{seeded['patient']}?view=summary",
        "one visit": f"/api/v1/patients/{seeded['patient']}/encounters/{seeded['encounter']}",
        "patient works (20)": f"/api/v1/patients/{seeded['patient']}/notes?sort=latest&limit=20",
        "writing library (20)": "/api/v1/notes?limit=20",
        "one work, all versions": f"/api/v1/notes/{seeded['note']}",
        "review list (20)": "/api/v1/reviews?status=open&limit=20",
        "import status (20 files)": f"/api/v1/imports/{seeded['batch']}",
    }
    assert set(paths) == set(BUDGETS)

    rows, over = [], []
    for name, path in paths.items():
        statements, median_ms, size = _measure(client, auth_headers, path)
        max_statements, max_ms = BUDGETS[name]
        rows.append(
            f"  {name:<38} {statements:>3} / {max_statements:<3} SQL   "
            f"{median_ms:>7.1f} / {max_ms:<4} ms   {size / 1024:>7.1f} KB"
        )
        if statements > max_statements:
            over.append(f"{name}: {statements} SQL statements, budget {max_statements}")
        if patient_count == DEFAULT_PATIENTS and median_ms > max_ms:
            over.append(f"{name}: median {median_ms:.0f} ms, budget {max_ms} ms")

    with capsys.disabled():
        print(
            f"\nSpeed budget on {patient_count} synthetic patients, {seeded['encounters']} visits, "
            f"{seeded['items']} prescription lines ({engine.dialect.name}):"
        )
        print("\n".join(rows))
    assert not over, "Speed budget exceeded:\n" + "\n".join(over)
