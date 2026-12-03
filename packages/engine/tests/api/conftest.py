# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/conftest.py
"""Fixtures for the engine API tests: an app with a known token and its test client.

Every response of the ``client`` apps and every published event is checked against the
models of ``vibechem_engine.api.models`` (T4.03a), unknown fields forbidden: a JSON
response against the model its route declares (a route without one fails), a
problem+json body against ``Problem``, an event against ``EngineEvent``.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel, TypeAdapter

from vibechem_core.reference_datasets import find_testdata_dir
from vibechem_engine.api import create_app, models, schemas
from vibechem_engine.api.events import EventHub
from vibechem_engine.api.models import PROBLEM_JSON, EngineEvent, Problem
from vibechem_engine.api.routes import Settings
from vibechem_engine.formats import PipelineFile

_TOKEN = "test-token"
_EVENT: TypeAdapter[Any] = TypeAdapter(EngineEvent)


def _models() -> dict[str, type[BaseModel]]:
    """Every model the export can name, by class name (the ``$ref`` name)."""
    found: dict[str, type[BaseModel]] = {"Settings": Settings, "PipelineFile": PipelineFile}
    for module in (models, schemas):
        for value in vars(module).values():
            if isinstance(value, type) and issubclass(value, BaseModel):
                found[value.__name__] = value
    return found


def response_model(app: FastAPI, method: str, path: str, status: int) -> type[BaseModel] | None:
    """The model the OpenAPI export of ``app`` names for ``method path`` → ``status``."""
    paths: dict[str, Any] = app.openapi()["paths"]
    for template, operations in paths.items():
        # "/projects/open" also matches "/projects/{project_id}": the method decides
        if method.lower() in operations and re.fullmatch(
            re.sub(r"\{[^}]+\}", "[^/]+", template), path
        ):
            responses: dict[str, Any] = operations.get(method.lower(), {}).get("responses", {})
            content: dict[str, Any] = responses.get(str(status), {}).get("content", {})
            json_body: dict[str, Any] = content.get("application/json", {})
            ref: str = json_body.get("schema", {}).get("$ref", "")
            return _models().get(ref.rsplit("/", 1)[-1])
    return None


def _conforms(app: FastAPI) -> Any:
    def check(response: Any) -> None:  # the TestClient's response
        response.read()
        kind = response.headers.get("content-type", "")
        if response.status_code >= 400 or kind.startswith(PROBLEM_JSON):
            assert kind.startswith(PROBLEM_JSON), f"{response.status_code} without problem+json"
            Problem.model_validate_json(response.content, strict=True)
            return
        if not kind.startswith("application/json") or response.request.url.path.endswith(
            "/openapi.json"
        ):
            return
        request = response.request
        model = response_model(app, request.method, request.url.path, response.status_code)
        assert model is not None, f"{request.method} {request.url.path} has no model in the export"
        model.model_validate_json(response.content, strict=True)

    return check


def _client(*, dev: bool) -> TestClient:
    app = create_app(_TOKEN, testdata_dir=find_testdata_dir(), dev=dev)
    client = TestClient(app)
    client.event_hooks = {"request": [], "response": [_conforms(app)]}
    return client


@pytest.fixture(autouse=True)
def events_conform(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Check every event published during the test against ``EngineEvent``."""
    publish = EventHub.publish
    failures: list[str] = []

    def checked(
        self: EventHub, kind: str, data: dict[str, Any], *, project_id: str | None = None,
        run_id: str | None = None,
    ) -> int:  # fmt: skip
        seq = publish(self, kind, data, project_id=project_id, run_id=run_id)
        envelope = {"seq": seq, "ts": "2026-12-03T00:00:00Z", "type": kind,
                    "project_id": project_id, "run_id": run_id, "data": data}  # fmt: skip
        try:  # run threads publish too: report at teardown, not in the thread
            _EVENT.validate_json(json.dumps(envelope), strict=True)
        except Exception as exc:  # noqa: BLE001
            failures.append(f"{kind}: {exc}")
        return seq

    monkeypatch.setattr(EventHub, "publish", checked)
    yield
    assert not failures, failures


@pytest.fixture
def token() -> str:
    """The session token of the ``client`` and ``dev_client`` apps."""
    return _TOKEN


@pytest.fixture
def auth() -> dict[str, str]:
    """Headers carrying the correct session token."""
    return {"Authorization": f"Bearer {_TOKEN}"}


@pytest.fixture
def client() -> Iterator[TestClient]:
    """Production-mode app (no dev origin)."""
    with _client(dev=False) as c:
        yield c


@pytest.fixture
def dev_client() -> Iterator[TestClient]:
    """Dev-mode app (``VIBECHEM_DEV=1``: Vite dev server origin allowed)."""
    with _client(dev=True) as c:
        yield c
