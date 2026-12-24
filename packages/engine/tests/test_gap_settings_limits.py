# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_gap_settings_limits.py
"""Two themes with legacy names (plan_phase7.md §4) and the Auto-run limit preset in
``/settings``, the auto lane and ``…/validate`` (§6.6)."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import psutil
import pytest
from fastapi.testclient import TestClient

from vibechem_engine.api import create_app, routes
from vibechem_engine.api import runs as runs_module
from vibechem_engine.api.estimates import NodeLimits
from vibechem_engine.api.models import Validation
from vibechem_engine.api.routes import Settings, default_auto_run_limit, default_settings

_GIB = 1024**3
BODY: dict[str, Any] = {
    "language": "en",
    "theme": "daylight",
    "show_student_tips": True,
    "cores_to_use": 1,
    "memory_budget_fraction": 0.7,
    "cache_cap_bytes": _GIB,
    "default_seed": 69,
    "auto_run_limit": "medium",
}


@pytest.mark.parametrize(
    ("sent", "kept"),
    [
        ("daylight", "daylight"),
        ("moonlight", "moonlight"),
        ("golden-hour", "daylight"),
        ("campfire", "moonlight"),
    ],
)
def test_legacy_themes_map_to_the_two_kept(sent: str, kept: str) -> None:
    assert Settings.model_validate({**BODY, "theme": sent}).theme == kept


@pytest.mark.parametrize("sent", ["neon", 1, ["daylight"], None])
def test_other_themes_are_refused(sent: object) -> None:
    with pytest.raises(ValueError, match="theme"):
        Settings.model_validate({**BODY, "theme": sent})


@pytest.mark.parametrize(
    ("memory", "preset"),
    [
        (4 * _GIB, "low"),
        (8 * _GIB, "low"),
        (8 * _GIB + 1, "medium"),
        (24 * _GIB, "medium"),
        (int(31.7 * _GIB), "high"),  # a "32 GB" machine reports a little less
        (64 * _GIB, "high"),
    ],
)
def test_the_default_preset_follows_the_memory(memory: int, preset: str) -> None:
    assert default_auto_run_limit(memory) == preset


def test_a_new_engine_starts_in_daylight_with_the_memory_preset(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    memory = SimpleNamespace(total=8 * _GIB, available=4 * _GIB)
    monkeypatch.setattr(psutil, "virtual_memory", lambda: memory)
    settings = default_settings()
    assert (settings.theme, settings.auto_run_limit) == ("daylight", "low")


def test_unlimited_is_the_preset_without_limits() -> None:
    for chosen, preset in [("low", "low"), ("high", "high"), ("unlimited", "none")]:
        settings = Settings.model_validate({**BODY, "auto_run_limit": chosen})
        assert routes.limit_preset(settings) == preset


@pytest.fixture
def api(tmp_path: Path) -> Iterator[tuple[TestClient, str, str]]:
    """A client with an open project whose one pipeline holds a ``validate.cv`` node: the
    client, the pipeline's URL and the project's URL."""
    with TestClient(create_app("t"), headers={"Authorization": "Bearer t"}) as client:
        body = {"path": str(tmp_path / "p.vibechem"), "name": "p"}
        project = (
            f"/api/v1/projects/{client.post('/api/v1/projects', json=body).json()['project_id']}"
        )
        doc = client.post(f"{project}/pipelines", json={"name": "a"}).json()
        url = f"{project}/pipelines/{doc['pipeline_id']}"
        node = {"node_id": "nd_cv", "block_id": "validate.cv", "block_version": "1.0.0",
                "params": {}, "position": {"x": 0, "y": 0}, "label": None}  # fmt: skip
        stored = client.put(url, json={**doc, "nodes": [node]}, headers={"If-Match": "0"})
        assert stored.status_code == 200, stored.text
        yield client, url, project


@pytest.mark.parametrize(
    ("chosen", "fits_limit"),
    [("low", 500.0), ("medium", 1000.0), ("high", 2000.0), ("unlimited", None)],
)
def test_validate_reports_the_limits_of_the_chosen_preset(
    api: tuple[TestClient, str, str], chosen: str, fits_limit: float | None
) -> None:
    client, url, _ = api
    put = client.put("/api/v1/settings", json={**BODY, "auto_run_limit": chosen})
    assert put.status_code == 200, put.text
    response = client.post(f"{url}/validate")
    assert response.status_code == 200, response.text
    Validation.model_validate_json(response.content, strict=True)
    body = response.json()
    assert set(body["est_s"]) == {"nd_cv"}
    limits = body["limits"]["nd_cv"]
    assert limits["fits_limit"] == fits_limit
    assert limits["values_limit"] == (None if fits_limit is None else fits_limit * 100_000)
    assert (limits["fits"], limits["wait_reason"]) == (None, "unknown")  # no dataset wired


def test_the_auto_lane_filters_with_the_chosen_preset(
    api: tuple[TestClient, str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    client, url, project = api
    seen: list[object] = []

    def spy(*_args: object, **kwargs: object) -> dict[str, NodeLimits]:
        seen.append(kwargs.get("preset"))
        return {"nd_cv": NodeLimits(None, None, 0.0, 0.0, None, 0, "unknown")}

    monkeypatch.setattr(runs_module, "pipeline_limits", spy)
    client.put("/api/v1/settings", json={**BODY, "auto_run_limit": "unlimited"})
    pipeline_id = url.rsplit("/", 1)[-1]
    body = {"pipeline_id": pipeline_id, "revision": 1, "lane": "auto"}
    response = client.post(f"{project}/runs", json=body)
    assert response.status_code == 202, response.text
    assert seen == ["none"]
