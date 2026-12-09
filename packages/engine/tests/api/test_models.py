# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_models.py
"""The OpenAPI export describes every response and event (T4.03a); the models change nothing
at run time. That real outputs match the models is checked by ``conftest.py`` on every
API test."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from vibechem_engine.api import create_app
from vibechem_engine.api.models import PROBLEM_JSON, Health, documented
from vibechem_engine.api.openapi import PIPELINE_PUT_PATH

from .conftest import response_model

_SENT_EVENTS = {
    "run.started", "node.state", "node.progress", "run.progress", "run.finished", "log",
    "native.fallback", "memory.throttled", "export.finished", "system.usage",
}  # fmt: skip


@pytest.fixture(scope="module")
def app() -> FastAPI:
    return create_app("unused", testdata_dir=Path())


@pytest.fixture(scope="module")
def schema(app: FastAPI) -> dict[str, Any]:
    return app.openapi()


def test_every_success_response_has_a_model_or_a_media_type(
    app: FastAPI, schema: dict[str, Any]
) -> None:
    for path, operations in schema["paths"].items():
        for method, operation in operations.items():
            assert operation["responses"]["default"]["content"][PROBLEM_JSON]["schema"] == {
                "$ref": "#/components/schemas/Problem"
            }
            assert "422" not in operation["responses"]
            for status, response in operation["responses"].items():
                if not status.startswith("2"):
                    continue
                content = response.get("content", {})
                if status == "204":
                    assert content == {}, (method, path)
                elif "application/json" in content:
                    assert response_model(app, method, path, int(status)), (method, path)
                else:
                    assert list(content) == ["application/vnd.apache.arrow.stream"], (method, path)


def test_the_export_has_the_problem_events_and_pipeline_body(schema: dict[str, Any]) -> None:
    schemas = schema["components"]["schemas"]
    assert "HTTPValidationError" not in schemas
    assert set(schemas["Problem"]["required"]) == {
        "type", "title", "status", "code", "message_key", "params"
    }  # fmt: skip
    mapping = schemas["EngineEvent"]["discriminator"]["mapping"]
    assert set(mapping) == _SENT_EVENTS
    for ref in mapping.values():
        assert ref.rsplit("/", 1)[-1] in schemas
    body = schema["paths"][PIPELINE_PUT_PATH]["put"]["requestBody"]["content"]
    assert body["application/json"]["schema"] == {"$ref": "#/components/schemas/PipelineFile"}
    (if_match,) = [
        p for p in schema["paths"][PIPELINE_PUT_PATH]["put"]["parameters"] if p["in"] == "header"
    ]
    assert (if_match["name"], if_match["required"]) == ("if-match", True)
    assert if_match["schema"]["type"] == "string"


def test_a_documented_route_sends_what_it_returns() -> None:
    # Option A (Quan): the model describes; a field it lacks reaches the client unchanged.
    app = FastAPI()
    body = {"status": "ready", "extra": 1, "uptime_s": float("nan")}

    @app.get("/before")
    def before() -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        return body

    @app.get("/after", **documented(Health))
    def after() -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        return body

    with TestClient(app) as client:
        sent = client.get("/after")
        assert sent.content == client.get("/before").content
        assert sent.json() == {"status": "ready", "extra": 1, "uptime_s": None}
