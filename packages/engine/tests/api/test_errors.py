# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_errors.py
"""Every error body is problem+json with ``code`` and ``message_key`` (DATA_MODEL.md §1, R43)."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel

from vibechem_core.reference_datasets import find_testdata_dir
from vibechem_engine.api import create_app
from vibechem_engine.api.errors import ApiError
from vibechem_engine.api.security import APP_ORIGIN
from vibechem_engine.formats._files import fail

_TOKEN = "t"
AUTH = {"Authorization": f"Bearer {_TOKEN}"}


class _Body(BaseModel):
    n: int


def _app() -> FastAPI:
    app = create_app(_TOKEN, testdata_dir=find_testdata_dir())

    def api_error() -> None:
        raise ApiError(409, "PROJECT_ALREADY_OPEN", "Another project is open", {"x": 1})

    def format_error() -> None:
        raise fail("PROJECT_FILE_INVALID", "json", detail="bad")

    def crash() -> None:
        raise RuntimeError("boom")

    def body(b: _Body) -> int:
        return b.n

    app.add_api_route("/t/api-error", api_error)
    app.add_api_route("/t/format-error", format_error)
    app.add_api_route("/t/crash", crash)
    app.add_api_route("/t/body", body, methods=["POST"])
    return app


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(_app(), raise_server_exceptions=False) as c:
        yield c


def check(response: Any, status: int, code: str) -> dict[str, Any]:
    assert response.status_code == status
    assert response.headers["content-type"] == "application/problem+json"
    body: dict[str, Any] = response.json()
    assert body["status"] == status
    assert body["code"] == code
    assert body["message_key"].startswith("errors.")
    return body


def test_api_error_keeps_its_status_code_and_params(client: TestClient) -> None:
    body = check(client.get("/t/api-error", headers=AUTH), 409, "PROJECT_ALREADY_OPEN")
    assert body["message_key"] == "errors.project.already_open"
    assert body["params"] == {"x": 1}


def test_other_coded_errors_are_422(client: TestClient) -> None:
    body = check(client.get("/t/format-error", headers=AUTH), 422, "PROJECT_FILE_INVALID")
    assert body["params"] == {"reason": "json", "detail": "bad"}


def test_validation_error_lists_locations(client: TestClient) -> None:
    body = check(client.post("/t/body", json={"n": "x"}, headers=AUTH), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "body.n"
    assert body["params"]["errors"][0]["detail"]


def test_malformed_json_is_400(client: TestClient) -> None:
    response = client.post(
        "/t/body", content=b"{", headers={**AUTH, "Content-Type": "application/json"}
    )
    check(response, 400, "REQUEST_INVALID")


@pytest.mark.parametrize(
    ("method", "path", "status"), [("GET", "/nope", 404), ("GET", "/t/body", 405)]
)
def test_framework_http_errors_are_coded(
    client: TestClient, method: str, path: str, status: int
) -> None:
    body = check(client.request(method, path, headers=AUTH), status, "REQUEST_INVALID")
    assert body["params"]["detail"]


def test_crash_is_500_with_trace_id_logged_and_cors_headers(
    client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    response = client.get("/t/crash", headers={**AUTH, "Origin": APP_ORIGIN})
    body = check(response, 500, "ENGINE_INTERNAL_ERROR")
    assert body["trace_id"].startswith("tr_")
    assert response.headers["access-control-allow-origin"] == APP_ORIGIN
    assert body["trace_id"] in caplog.text
    assert "boom" in caplog.text
