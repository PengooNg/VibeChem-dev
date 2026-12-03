# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/openapi.py
"""What the OpenAPI export needs beyond the routes' own declarations (DATA_MODEL.md §1, §3).

FastAPI describes HTTP routes only. :func:`install_openapi` adds to ``components.schemas``
the problem body (``Problem``) and the WebSocket events (``EngineEvent``, one schema per
event type); documents every operation's errors as ``Problem`` (``default`` response, in
place of FastAPI's ``422 HTTPValidationError``, which the engine never sends); and documents the ``PUT …/pipelines/{pipeline_id}`` body as the pipeline
document (``PipelineFile``): the route reads a plain object and checks it itself, so its
``PIPELINE_FILE_INVALID`` error stays. Its ``If-Match`` header is documented as required
for the same reason: the route accepts its absence only to answer ``REQUEST_INVALID``.
"""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from pydantic import TypeAdapter
from pydantic.json_schema import JsonSchemaMode

from vibechem_engine.api.models import PROBLEM_JSON, EngineEvent, Problem
from vibechem_engine.formats import PipelineFile

__all__ = ["PIPELINE_PUT_PATH", "install_openapi"]

PIPELINE_PUT_PATH = "/api/v1/projects/{project_id}/pipelines/{pipeline_id}"
_REF = "#/components/schemas/{model}"


def _schemas() -> dict[str, Any]:
    """``components.schemas`` entries of the extra models, nested models included."""
    out: dict[str, Any] = {}
    extra: list[tuple[str, TypeAdapter[Any], JsonSchemaMode]] = [
        ("Problem", TypeAdapter(Problem), "serialization"),
        ("EngineEvent", TypeAdapter(EngineEvent), "serialization"),
        ("PipelineFile", TypeAdapter(PipelineFile), "validation"),  # a request body
    ]
    for name, adapter, mode in extra:
        schema = adapter.json_schema(ref_template=_REF, mode=mode)
        out |= schema.pop("$defs", {})
        out[name] = schema
    return out


def install_openapi(app: FastAPI) -> None:
    """Make ``app.openapi()`` include the extra schemas (built once, then cached)."""
    build = app.openapi

    def openapi() -> dict[str, Any]:
        if app.openapi_schema is not None:
            return app.openapi_schema
        schema = build()  # FastAPI caches it in app.openapi_schema before we patch it
        try:
            schemas = schema.setdefault("components", {}).setdefault("schemas", {})
            for name, entry in _schemas().items():
                if (
                    schemas.setdefault(name, entry) != entry
                ):  # FastAPI uses the name for another model
                    raise RuntimeError(f"two OpenAPI schemas named {name}")
            for name in ("HTTPValidationError", "ValidationError"):
                schemas.pop(name, None)
            error = {
                "description": "Error (problem details)",
                "content": {PROBLEM_JSON: {"schema": {"$ref": _REF.format(model="Problem")}}},
            }
            for operations in schema["paths"].values():
                for operation in operations.values():
                    operation["responses"].pop("422", None)
                    operation["responses"]["default"] = error
            put = schema["paths"][PIPELINE_PUT_PATH]["put"]
            (if_match,) = [p for p in put["parameters"] if p["in"] == "header"]
            if_match.update(required=True, schema={"type": "string", "title": "If-Match"})
            body = put["requestBody"]
            body["content"]["application/json"]["schema"] = {
                "$ref": _REF.format(model="PipelineFile")
            }
        except Exception:
            app.openapi_schema = None  # never serve a half-patched export
            raise
        app.openapi_schema = schema
        return schema

    app.openapi = openapi
