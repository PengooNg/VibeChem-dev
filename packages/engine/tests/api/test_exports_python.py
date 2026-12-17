# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_exports_python.py
"""Python script exports (DATA_MODEL.md §2.9; T6.14b): the exported script gives the same
metrics as the app's run with the same seed. Runs use the in-process executor of
``test_runs``; the exported script itself starts a real process pool."""

from __future__ import annotations

import json
import math
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

import vibechem_engine.api.runs as runs_module

from .test_datasets import Project, check_error
from .test_exports import _wait_export  # pyright: ignore[reportPrivateUsage]
from .test_exports_report import _cv_pipeline, _result_key  # pyright: ignore[reportPrivateUsage]
from .test_runs import Executor, finished, started


@pytest.fixture(autouse=True)
def executor(monkeypatch: pytest.MonkeyPatch) -> Iterator[type[Executor]]:
    monkeypatch.setattr(runs_module, "make_executor", Executor)
    Executor.submitted, Executor.gate = 0, None
    yield Executor
    if Executor.gate is not None:
        Executor.gate.set()


def _export(
    project: Project,
    doc: dict[str, Any],
    out: Path,
    **options: Any,
) -> Any:
    body = {
        "kind": "python",
        "format": "py",
        "output_path": str(out),
        "pipeline_id": doc["pipeline_id"],
        "options": options,
    }
    return project.client.post(f"{project.url}/exports", json=body, headers=project.auth)


def _same_metric(actual: Any, expected: Any) -> bool:
    if expected is None:
        return actual is None
    if isinstance(expected, float):
        if math.isnan(expected):
            return isinstance(actual, float) and math.isnan(actual)
        if math.isinf(expected):
            return actual == expected
        return isinstance(actual, int | float) and float(actual) == pytest.approx(
            expected, rel=1e-9
        )
    return actual == expected


def test_python_export_runs_and_matches_app_metrics(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "golden.vibechem")
    dataset_id = proj.import_csv().json()["dataset_id"]
    doc = _cv_pipeline(proj, dataset_id)
    assert finished(proj, started(proj, doc, seed=7))["status"] == "succeeded"

    result_key = _result_key(proj, doc, "nd_cv")
    response = proj.client.get(f"{proj.url}/results/{result_key}", headers=proj.auth)
    assert response.status_code == 200, response.text
    app_metrics: dict[str, Any] = response.json()["content"]["metrics"]
    assert app_metrics

    script_path = tmp_path / "run_pipeline.py"
    response = _export(proj, doc, script_path, seed=7)
    assert response.status_code == 202, response.text
    done = _wait_export(proj, response.json()["export_id"])
    assert done["status"] == "succeeded", done
    assert done["error"] is None
    assert script_path.is_file()

    # PROJECT_DIR is baked in: no argv needed.
    run = subprocess.run(
        [sys.executable, str(script_path)],
        capture_output=True,
        text=True,
        timeout=120,
        cwd=tmp_path,
        check=False,
    )
    assert run.returncode == 0, run.stderr
    summary = json.loads(run.stdout)
    assert "nd_cv" in summary
    exported = summary["nd_cv"]["metrics"]
    assert set(exported) == set(app_metrics)
    for name, expected in app_metrics.items():
        assert _same_metric(exported[name], expected), name

    # The first command-line argument overrides PROJECT_DIR.
    override = subprocess.run(
        [sys.executable, str(script_path), str(proj.folder)],
        capture_output=True,
        text=True,
        timeout=120,
        cwd=tmp_path,
        check=False,
    )
    assert override.returncode == 0, override.stderr
    assert json.loads(override.stdout) == summary

    # A missing dataset folder fails clearly, never with a silent success.
    empty = tmp_path / "empty"
    empty.mkdir()
    missing = subprocess.run(
        [sys.executable, str(script_path), str(empty)],
        capture_output=True,
        text=True,
        timeout=120,
        cwd=tmp_path,
        check=False,
    )
    assert missing.returncode != 0
    assert missing.stderr.strip()


def test_python_export_default_seed_and_refusals(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "refuse.vibechem")
    dataset_id = proj.import_csv().json()["dataset_id"]
    doc = _cv_pipeline(proj, dataset_id)
    out = tmp_path / "script.py"

    def post(**changes: Any) -> Any:
        body: dict[str, Any] = {
            "kind": "python",
            "format": "py",
            "output_path": str(out),
            "pipeline_id": doc["pipeline_id"],
            "options": {"seed": 7},
        }
        body.update(changes)
        return proj.client.post(f"{proj.url}/exports", json=body, headers=proj.auth)

    # Unavailable format stays unavailable.
    check_error(post(kind="report", format="pdf"), 422, "EXPORT_FORMAT_UNAVAILABLE")

    cases: list[tuple[dict[str, Any], str]] = [
        ({"pipeline_id": None}, "body.pipeline_id"),
        ({"pipeline_id": "ppl_nope"}, "body.pipeline_id"),
        ({"output_path": str(tmp_path / "script.txt")}, "body.output_path"),
        ({"output_path": str(proj.folder / "script.py")}, "body.output_path"),
        ({"options": {"seed": -1}}, "body.options.seed"),
        ({"options": {"seed": True}}, "body.options.seed"),
        ({"options": {"seed": "3"}}, "body.options.seed"),
        ({"options": {"foo": 1}}, "body.options.foo"),
    ]
    for changes, location in cases:
        body = check_error(post(**changes), 422, "REQUEST_INVALID")
        assert body["params"]["errors"][0]["location"] == location, changes
    assert not out.exists()
    assert not (proj.folder / "script.py").exists()

    # With no options, the default_seed setting is baked into the script.
    response = post(options={})
    assert response.status_code == 202, response.text
    done = _wait_export(proj, response.json()["export_id"])
    assert done["status"] == "succeeded", done
    assert out.is_file()
    assert "# Seed: 20261117" in out.read_text(encoding="utf-8")
