# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_app.py
"""``GET /health`` and app-wide behaviour (DATA_MODEL.md §1, §2.2)."""

from __future__ import annotations

from fastapi.testclient import TestClient

import vibechem_engine


def test_health_reports_ready(client: TestClient, auth: dict[str, str]) -> None:
    response = client.get("/api/v1/health", headers=auth)
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ready"
    assert body["engine_version"] == vibechem_engine.__version__
    assert body["api_version"] == "v1"
    assert isinstance(body["uptime_s"], int)
    assert body["uptime_s"] >= 0


def test_no_swagger_pages_but_openapi_schema(client: TestClient, auth: dict[str, str]) -> None:
    assert client.get("/docs", headers=auth).status_code == 404
    assert client.get("/redoc", headers=auth).status_code == 404
    paths = client.get("/openapi.json", headers=auth).json()["paths"]
    assert "/api/v1/health" in paths
    assert "/api/v1/skeleton/run" not in paths  # removed with the walking skeleton (T4.08b)


def test_endpoints_live_under_api_v1(client: TestClient, auth: dict[str, str]) -> None:
    assert client.get("/health", headers=auth).status_code == 404
