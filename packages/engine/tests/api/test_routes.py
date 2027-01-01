# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_routes.py
"""``/system``, ``/settings``, ``/blocks``, ``/blocks/{id}``, ``/port-types`` against the
DATA_MODEL.md §2.2–§2.3 examples."""

from __future__ import annotations

import sys
from types import SimpleNamespace
from typing import Any

import psutil
import pytest
from fastapi.testclient import TestClient

import vibechem_engine
from vibechem_engine.api import routes
from vibechem_engine.api.routes import default_cores
from vibechem_engine.api.schemas import BlockDetail

V1 = "/api/v1"


@pytest.mark.parametrize(
    ("physical", "expected"), [(1, 1), (2, 1), (4, 1), (8, 2), (10, 3), (11, 3), (16, 5)]
)
def test_default_cores_follows_quans_rule(physical: int, expected: int) -> None:
    assert default_cores(physical) == expected


def test_system_has_the_example_fields(client: TestClient, auth: dict[str, str]) -> None:
    body = client.get(f"{V1}/system", headers=auth).json()
    assert set(body) == {
        "engine_version", "python_version", "os", "arch", "cpu_cores_logical",
        "cpu_cores_physical", "memory_total_bytes", "memory_available_bytes",
        "native_kernels", "block_count",
    }  # fmt: skip
    assert body["engine_version"] == vibechem_engine.__version__
    assert body["os"] in {"windows", "macos", "linux"}
    assert body["arch"] in {"x86_64", "arm64"}
    assert 1 <= body["cpu_cores_physical"] <= body["cpu_cores_logical"]
    assert 0 < body["memory_available_bytes"] <= body["memory_total_bytes"]
    assert body["memory_total_bytes"] == psutil.virtual_memory().total
    assert body["block_count"] == len(client.get(f"{V1}/blocks", headers=auth).json()["blocks"])
    native = body["native_kernels"]
    assert set(native) == {"available", "version", "fallback_active"}
    assert native["fallback_active"] == []


def test_system_reports_a_python_backend(
    client: TestClient, auth: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    def available() -> bool:
        found = client.get(f"{V1}/system", headers=auth).json()["native_kernels"]["available"]
        assert isinstance(found, bool)
        return found

    monkeypatch.setitem(sys.modules, "vibechem_native", None)  # import fails: not installed
    assert available() is False
    for backend in ("python", "native"):
        monkeypatch.setitem(sys.modules, "vibechem_native", SimpleNamespace(BACKEND=backend))
        assert available() is (backend == "native")


def test_settings_defaults(client: TestClient, auth: dict[str, str]) -> None:
    assert client.get(f"{V1}/settings", headers=auth).json() == {
        "language": "en",
        "theme": "daylight",
        "show_student_tips": True,
        "cores_to_use": routes.default_settings().cores_to_use,
        "memory_budget_fraction": 0.7,
        "cache_cap_bytes": 5368709120,
        "default_seed": 69,
        "auto_run_limit": routes.default_settings().auto_run_limit,
    }


EXAMPLE = {  # DATA_MODEL.md §2.2
    "language": "ja",
    "theme": "daylight",
    "show_student_tips": True,
    "cores_to_use": 1,
    "memory_budget_fraction": 0.7,
    "cache_cap_bytes": 5368709120,
    "default_seed": 69,
    "auto_run_limit": "low",
}


def test_put_settings_replaces_them(client: TestClient, auth: dict[str, str]) -> None:
    response = client.put(f"{V1}/settings", json=EXAMPLE, headers=auth)
    assert response.status_code == 200
    assert response.json() == EXAMPLE
    assert client.get(f"{V1}/settings", headers=auth).json() == EXAMPLE


def test_put_settings_accepts_chinese(client: TestClient, auth: dict[str, str]) -> None:
    body = {**EXAMPLE, "language": "zh"}
    response = client.put(f"{V1}/settings", json=body, headers=auth)
    assert response.status_code == 200
    assert client.get(f"{V1}/settings", headers=auth).json()["language"] == "zh"


def test_put_settings_round_trips_moonlight(client: TestClient, auth: dict[str, str]) -> None:
    body = {**EXAMPLE, "theme": "moonlight"}
    response = client.put(f"{V1}/settings", json=body, headers=auth)
    assert response.status_code == 200
    assert response.json() == body
    assert client.get(f"{V1}/settings", headers=auth).json()["theme"] == "moonlight"


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("language", "de"),
        ("theme", "neon"),
        ("auto_run_limit", "none"),
        ("cores_to_use", 0),
        ("cores_to_use", 100_000),
        ("memory_budget_fraction", 0.95),
        ("memory_budget_fraction", 0.1),
        ("show_student_tips", "yes"),
        ("extra", 1),
    ],
)
def test_put_settings_rejects_invalid_values(
    client: TestClient, auth: dict[str, str], field: str, value: Any
) -> None:
    response = client.put(f"{V1}/settings", json={**EXAMPLE, field: value}, headers=auth)
    assert response.status_code == 422
    body = response.json()
    assert body["code"] == "REQUEST_INVALID"
    assert body["params"]["errors"][0]["location"] == f"body.{field}"
    assert client.get(f"{V1}/settings", headers=auth).json()["language"] == "en"


def test_blocks_lists_the_registry(client: TestClient, auth: dict[str, str]) -> None:
    blocks = client.get(f"{V1}/blocks", headers=auth).json()["blocks"]
    ids = [b["block_id"] for b in blocks]
    assert ids == sorted(ids)
    assert "data.dataset" in ids
    snv = next(b for b in blocks if b["block_id"] == "preprocess.snv")
    assert snv == {  # DATA_MODEL.md §2.3 example
        "block_id": "preprocess.snv",
        "version": "1.0.0",
        "block_class": "preprocess",
        "title_key": "blocks.preprocess.snv.title",
        "tooltip_key": "blocks.preprocess.snv.tip",
        "search_key": "blocks.preprocess.snv.search",
        "icon": "glyph-snv",
        "fitted": False,
        "cost": "light",
        "tier": "P0",
        "inputs": [
            {"port_id": "spectra", "port_type": "Spectra", "required": True, "multiple": False}
        ],
        "outputs": [{"port_id": "spectra", "port_type": "Spectra"}],
    }


def test_block_detail_matches_the_savgol_example(client: TestClient, auth: dict[str, str]) -> None:
    response = client.get(f"{V1}/blocks/preprocess.savgol", headers=auth)
    assert response.status_code == 200
    body = response.json()
    BlockDetail.model_validate_json(response.text)
    # the §2.3 example cites scipy; our block is its own code (library "vibechem")
    assert set(body["implementation"]) == {"library", "function"}
    assert body["help_key"] == "blocks.preprocess.savgol.help"
    assert body["custom_panel"] is None
    window = next(p for p in body["params"] if p["param_id"] == "window")
    assert window["type"] == "int"
    assert window["odd_only"] is True


def test_unknown_block_is_404(client: TestClient, auth: dict[str, str]) -> None:
    response = client.get(f"{V1}/blocks/nope.nope", headers=auth)
    assert response.status_code == 404
    assert response.json()["code"] == "BLOCK_NOT_FOUND"
    assert response.json()["params"] == {"block_id": "nope.nope"}


def test_port_types(client: TestClient, auth: dict[str, str]) -> None:
    body = client.get(f"{V1}/port-types", headers=auth).json()
    assert {"name": "Spectra", "description_key": "ports.spectra", "shape_icon": "circle"} in body[
        "port_types"
    ]
    assert {"from": "Spectra", "to": "Table", "rule": "implicit_view"} in body["compatibility"]
