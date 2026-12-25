"""Generate the Web app's API types from the API's own OpenAPI description.

    python scripts/generate_api_types.py            rewrite apps/web/lib/api-types.gen.ts
    python scripts/generate_api_types.py --check    exit 1 if that file is out of date

The API is imported with an in-memory database and never started, so this reads
no clinical data, no secrets and no network. The backend test suite runs the
same comparison (tests/test_api_types_generated.py), so a changed response
shape cannot merge without the Web types following it.
"""
from __future__ import annotations

import os
import re
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "apps/web/lib/api-types.gen.ts"
METHODS = ("get", "post", "put", "patch", "delete")
IDENTIFIER = re.compile(r"^[A-Za-z_$][A-Za-z0-9_$]*$")
NOT_JSON = object()
UNDECLARED = ("unknown", "Record<string, unknown>", "unknown[]", "Record<string, unknown>[]")
HEADER = """\
// GENERATED FILE - do not edit by hand.
// Source: the API's OpenAPI description (apps/api). Regenerate with:
//   python scripts/generate_api_types.py
// The backend test suite fails when this file is out of date.
"""


def load_openapi() -> dict[str, Any]:
    os.environ["DATABASE_URL"] = "sqlite+pysqlite:///:memory:"
    os.environ.setdefault("TASKS_EAGER", "true")
    os.environ.setdefault("OCR_PROVIDER", "mock")
    api_root = str(ROOT / "apps/api")
    if api_root not in sys.path:
        sys.path.insert(0, api_root)
    from app.main import app

    return app.openapi()


def type_name(reference: str) -> str:
    return re.sub(r"[^A-Za-z0-9_]", "_", reference.rsplit("/", 1)[-1])


def literal(value: Any) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    return '"' + str(value).replace("\\", "\\\\").replace('"', '\\"') + '"'


def union(parts: list[str]) -> str:
    unique = list(dict.fromkeys(parts))
    if "unknown" in unique:
        return "unknown"
    return " | ".join(unique) if unique else "unknown"


def render(schema: Any, indent: int = 0, all_present: bool = False) -> str:
    """TypeScript type for one JSON Schema node.

    ``all_present`` marks every listed property as present. It is used for
    schemas that only ever appear in responses: the API serialises every field
    of a response model, including those with a default, so the Web never sees
    them missing even though OpenAPI lists only default-less fields as required.
    """

    if schema is True or schema in ({}, None):
        return "unknown"
    if "$ref" in schema:
        return type_name(schema["$ref"])
    if "const" in schema:
        return literal(schema["const"])
    if "enum" in schema:
        return union([literal(value) for value in schema["enum"]])
    for key in ("anyOf", "oneOf"):
        if key in schema:
            parts = [render(option, indent) for option in schema[key]]
            return union(parts)
    if "allOf" in schema:
        return " & ".join(render(option, indent) for option in schema["allOf"]) or "unknown"
    kind = schema.get("type")
    if isinstance(kind, list):
        return union([render({**schema, "type": one}, indent) for one in kind])
    if kind in ("integer", "number"):
        return "number"
    if kind == "string":
        return "string"
    if kind == "boolean":
        return "boolean"
    if kind == "null":
        return "null"
    if kind == "array":
        if "prefixItems" in schema:
            return "[" + ", ".join(render(item, indent) for item in schema["prefixItems"]) + "]"
        inner = render(schema.get("items", {}), indent)
        return f"({inner})[]" if " | " in inner or " & " in inner else f"{inner}[]"
    if kind == "object" or "properties" in schema or "additionalProperties" in schema:
        properties = schema.get("properties") or {}
        extra = schema.get("additionalProperties")
        if not properties:
            if extra in (None, True, {}):
                return "Record<string, unknown>"
            if extra is False:
                return "Record<string, never>"
            return f"Record<string, {render(extra, indent)}>"
        required = set(schema.get("required") or [])
        pad = "  " * (indent + 1)
        lines = []
        for name, value in properties.items():
            key = name if IDENTIFIER.match(name) else literal(name)
            mark = "" if all_present or name in required else "?"
            lines.append(f"{pad}{key}{mark}: {render(value, indent + 1)};")
        if extra not in (None, False):
            lines.append(f"{pad}[key: string]: unknown;")
        return "{\n" + "\n".join(lines) + "\n" + "  " * indent + "}"
    return "unknown"


def success_schema(operation: dict[str, Any]) -> Any | None:
    for status in ("200", "201", "202"):
        response = operation.get("responses", {}).get(status)
        if response is None:
            continue
        content = response.get("content", {})
        if "application/json" not in content:
            return NOT_JSON
        return content["application/json"].get("schema")
    return NOT_JSON


def references(node: Any) -> set[str]:
    found: set[str] = set()
    if isinstance(node, dict):
        if isinstance(node.get("$ref"), str):
            found.add(node["$ref"].rsplit("/", 1)[-1])
        for value in node.values():
            found |= references(value)
    elif isinstance(node, list):
        for value in node:
            found |= references(value)
    return found


def reachable(roots: set[str], schemas: dict[str, Any]) -> set[str]:
    seen: set[str] = set()
    queue = list(roots)
    while queue:
        name = queue.pop()
        if name in seen or name not in schemas:
            continue
        seen.add(name)
        queue.extend(references(schemas[name]))
    return seen


def response_only_schemas(spec: dict[str, Any]) -> set[str]:
    """Names of component schemas used in responses and never in a request."""

    schemas = spec.get("components", {}).get("schemas", {})
    in_request: set[str] = set()
    in_response: set[str] = set()
    for operations in spec.get("paths", {}).values():
        for method in METHODS:
            operation = operations.get(method)
            if operation is None:
                continue
            in_request |= references(operation.get("requestBody"))
            in_request |= references(operation.get("parameters"))
            in_response |= references(operation.get("responses"))
    return reachable(in_response, schemas) - reachable(in_request, schemas)


def generate(spec: dict[str, Any]) -> str:
    out = [HEADER]
    schemas = spec.get("components", {}).get("schemas", {})
    response_only = response_only_schemas(spec)
    for name in sorted(schemas):
        body = render(schemas[name], all_present=name in response_only)
        out.append(f"export type {type_name(name)} = {body};\n")
    declared, undeclared = [], []
    for path in sorted(spec.get("paths", {})):
        for method in METHODS:
            operation = spec["paths"][path].get(method)
            if operation is None:
                continue
            key = f"{method.upper()} {path}"
            schema = success_schema(operation)
            if schema is NOT_JSON:  # file downloads and empty responses
                continue
            rendered = render(schema, 1) if schema else "unknown"
            if rendered in UNDECLARED:
                undeclared.append(key)
            else:
                declared.append((key, rendered))
    out.append("/** JSON success body of every endpoint that declares its response shape. */")
    out.append("export type ApiResponses = {")
    out.extend(f'  "{key}": {rendered};' for key, rendered in declared)
    out.append("};\n")
    out.append("/** Endpoints that still return an undeclared JSON object; type these by hand. */")
    out.append("export type UndeclaredApiResponses =")
    out.extend(f'  | "{key}"' for key in undeclared)
    out[-1] += ";"
    return "\n".join(out) + "\n"


def main(arguments: list[str]) -> int:
    generated = generate(load_openapi())
    if "--check" in arguments:
        current = OUTPUT.read_text(encoding="utf-8") if OUTPUT.is_file() else ""
        if current.replace("\r\n", "\n") != generated:
            print(
                "apps/web/lib/api-types.gen.ts is out of date; "
                "run: python scripts/generate_api_types.py",
                file=sys.stderr,
            )
            return 1
        print("API types are up to date.")
        return 0
    OUTPUT.write_text(generated, encoding="utf-8", newline="\n")
    print(f"Wrote {OUTPUT.relative_to(ROOT).as_posix()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
