"""The Web app's generated API types must match the API as it is now."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

from app.main import app

ROOT = Path(__file__).resolve().parents[3]
GENERATOR = ROOT / "scripts/generate_api_types.py"
OUTPUT = ROOT / "apps/web/lib/api-types.gen.ts"


def _generator():
    if not GENERATOR.is_file():  # the API package checked out without the rest of the repository
        pytest.skip("scripts/generate_api_types.py is not part of this checkout")
    spec = importlib.util.spec_from_file_location("generate_api_types", GENERATOR)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_generated_web_types_are_up_to_date() -> None:
    generator = _generator()
    expected = generator.generate(app.openapi())
    current = OUTPUT.read_text(encoding="utf-8").replace("\r\n", "\n")
    assert current == expected, (
        "apps/web/lib/api-types.gen.ts is out of date. "
        "Run: python scripts/generate_api_types.py"
    )


def test_generator_renders_the_shapes_the_web_relies_on() -> None:
    generator = _generator()
    render = generator.render
    assert render({"type": "string", "format": "uuid"}) == "string"
    assert render({"anyOf": [{"type": "string"}, {"type": "null"}]}) == "string | null"
    assert render({"type": "array", "items": {"$ref": "#/components/schemas/ReviewItemRead"}}) == (
        "ReviewItemRead[]"
    )
    nullable_number = {"anyOf": [{"type": "integer"}, {"type": "null"}]}
    nullable_numbers = {"type": "array", "items": nullable_number}
    assert render(nullable_numbers) == "(number | null)[]"
    assert render({"enum": ["open", "resolved"], "type": "string"}) == '"open" | "resolved"'
    assert render({"type": "object", "additionalProperties": True}) == "Record<string, unknown>"
    assert render(
        {"type": "object", "properties": {"a": {"type": "integer"}, "b-c": {}}, "required": ["a"]}
    ) == '{\n  a: number;\n  "b-c"?: unknown;\n}'


def test_response_only_schemas_list_every_field_as_present() -> None:
    """A response model is serialised whole, so a field with a default is not optional."""

    generator = _generator()
    spec = app.openapi()
    response_only = generator.response_only_schemas(spec)
    assert {"ReviewItemRead", "ReviewPageRead", "ImportBatchRead", "DashboardRead"} <= response_only
    # used as a request body, so a caller may leave its defaulted fields out
    assert "ReviewResolveRequest" not in response_only
    assert "StudentNoteCreate" not in response_only
    generated = generator.generate(spec)
    review = generated.split("export type ReviewItemRead = ", 1)[1].split("};", 1)[0]
    assert "?:" not in review
    assert "  blocking: boolean;" in review
