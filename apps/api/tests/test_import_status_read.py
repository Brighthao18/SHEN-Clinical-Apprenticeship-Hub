"""Import status polling: same answer, constant number of reads, no idle writes."""

from __future__ import annotations

import hashlib
import uuid
from datetime import UTC, datetime

from fastapi.testclient import TestClient
from sqlalchemy import event

from app.db.session import SessionLocal, engine
from app.models.domain import Document, Encounter, ImportBatch, ImportItem, Patient
from app.models.enums import DocumentType, ProcessingStatus, Sex


def _seed_batch(db_session, item_count: int, *, imported: int) -> ImportBatch:
    """A synthetic batch: the first `imported` items became encounters, the
    rest are unresolved. Counters are left at zero on purpose (stale)."""

    patient = Patient(internal_patient_code=f"P{uuid.uuid4().hex[:6]}", sex=Sex.FEMALE)
    batch = ImportBatch(label="synthetic", status=ProcessingStatus.QUEUED)
    db_session.add_all([patient, batch])
    db_session.flush()
    for ordinal in range(1, item_count + 1):
        digest = hashlib.sha256(f"{batch.id}-{ordinal}".encode()).hexdigest()
        accepted = ordinal <= imported
        status = ProcessingStatus.ACCEPTED if accepted else ProcessingStatus.UNRESOLVED
        document = Document(
            id=uuid.uuid4(),
            original_filename=f"visit-{ordinal}.jpg",
            original_file_path=f"synthetic/{digest}.jpg",
            sha256=digest,
            byte_size=10,
            mime_type="image/jpeg",
            document_type=DocumentType.OUTPATIENT_RECORD,
            processing_status=status,
        )
        db_session.add(document)
        db_session.flush()
        if accepted:
            db_session.add(
                Encounter(
                    patient_id=patient.id,
                    primary_document_id=document.id,
                    hospital="合成医院",
                    encounter_at=datetime(2026, 8, ordinal, tzinfo=UTC),
                )
            )
        db_session.add(
            ImportItem(
                batch_id=batch.id,
                ordinal=ordinal,
                original_filename=document.original_filename,
                document_id=document.id,
                status=status,
                error_code=None if accepted else "ENCOUNTER_DATE_MISSING",
            )
        )
    db_session.commit()
    return batch


def _poll(client: TestClient, auth_headers, batch_id) -> tuple[dict, list[str]]:
    statements: list[str] = []

    def _capture(_conn, _cursor, statement, *_args) -> None:
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", _capture)
    try:
        response = client.get(f"/api/v1/imports/{batch_id}", headers=auth_headers)
    finally:
        event.remove(engine, "before_cursor_execute", _capture)
    assert response.status_code == 200, response.text
    return response.json(), statements


def test_status_links_each_imported_item_to_its_encounter(
    client: TestClient, auth_headers, db_session
) -> None:
    batch = _seed_batch(db_session, 4, imported=3)
    body, _ = _poll(client, auth_headers, batch.id)

    assert [item["ordinal"] for item in body["items"]] == [1, 2, 3, 4]
    with SessionLocal() as session:
        for item in body["items"]:
            encounter = session.query(Encounter).filter_by(
                primary_document_id=uuid.UUID(item["document_id"])
            ).one_or_none()
            if item["ordinal"] <= 3:
                assert encounter is not None
                assert item["encounter_id"] == str(encounter.id)
                assert item["patient_id"] == str(encounter.patient_id)
            else:
                # Unresolved: no encounter exists and none is invented.
                assert encounter is None
                assert item["encounter_id"] is None
                assert item["patient_id"] is None
                assert item["error_code"] == "ENCOUNTER_DATE_MISSING"


def test_status_read_does_not_grow_with_batch_size(
    client: TestClient, auth_headers, db_session
) -> None:
    small = _seed_batch(db_session, 2, imported=2)
    large = _seed_batch(db_session, 12, imported=12)
    # First poll heals the stale counters; measure the steady state after it.
    _poll(client, auth_headers, small.id)
    _poll(client, auth_headers, large.id)
    _, small_statements = _poll(client, auth_headers, small.id)
    _, large_statements = _poll(client, auth_headers, large.id)

    assert len(large_statements) == len(small_statements)
    encounter_reads = [sql for sql in large_statements if "FROM encounters" in sql]
    assert len(encounter_reads) == 1, encounter_reads


def test_stale_counters_are_healed_once_and_idle_polls_do_not_write(
    client: TestClient, auth_headers, db_session
) -> None:
    batch = _seed_batch(db_session, 3, imported=2)

    first, first_statements = _poll(client, auth_headers, batch.id)
    assert (first["total_items"], first["accepted_items"], first["unresolved_items"]) == (3, 2, 1)
    assert first["status"] == "UNRESOLVED"
    assert any(sql.lstrip().startswith("UPDATE import_batches") for sql in first_statements)
    with SessionLocal() as session:
        stored = session.get(ImportBatch, batch.id)
        assert (stored.total_items, stored.accepted_items, stored.unresolved_items) == (3, 2, 1)

    second, second_statements = _poll(client, auth_headers, batch.id)
    assert second == first
    writes = [
        sql for sql in second_statements
        if sql.lstrip().upper().startswith(("UPDATE", "INSERT", "DELETE"))
    ]
    assert writes == []
