# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_predictions.py
"""Model export (``kind: model``) and Predict mode routes (DATA_MODEL.md §2.9, §2.10, §6.4; T6.13a)."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import vibechem_engine.api.runs as runs_module
from vibechem_engine.formats import read_model
from vibechem_engine.pipeline import Pipeline
from vibechem_engine.project.datasets import load_dataset

from .test_datasets import CSV, Project, check_error
from .test_pipelines import Pipelines, _set, edges, node  # pyright: ignore[reportPrivateUsage]
from .test_runs import Executor


@pytest.fixture(autouse=True)
def _inline_executor(monkeypatch: pytest.MonkeyPatch) -> None:  # pyright: ignore[reportUnusedFunction]
    monkeypatch.setattr(runs_module, "make_executor", Executor)


@pytest.fixture
def project(client: Any, auth: dict[str, str], tmp_path: Path) -> Project:
    return Project(client, auth, tmp_path / "gas.vibechem")


@pytest.fixture
def pipeline(project: Project) -> dict[str, Any]:
    """gasoline -> random split -> SNV -> PLS (+ a k-fold CV node that is not exported)."""
    dataset_id = project.import_csv().json()["dataset_id"]
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
        node("nd_spl", "split.random", {"seed": 2}),
        node("nd_snv", "preprocess.snv"),
        node("nd_pls", "model.pls", {"n_components": 3, "n_components_mode": "fixed"}),
    ]
    wires = edges("src.spectra -> spl.spectra", "spl.train -> snv.spectra", "snv.spectra -> pls.spectra")  # fmt: skip
    pipelines = Pipelines(project)
    pipeline_id = _set(pipelines, nodes, wires)
    doc: dict[str, Any] = project.client.get(f"{pipelines.url}/{pipeline_id}", headers=project.auth).json()  # fmt: skip
    return doc


def _export(project: Project, doc: dict[str, Any], out: Path, **body: Any) -> Any:
    payload = {"kind": "model", "format": "vcm", "pipeline_id": doc["pipeline_id"],
               "node_id": "nd_pls", "output_path": str(out), **body}  # fmt: skip
    return project.client.post(f"{project.url}/exports", json=payload, headers=project.auth)


def _wait(project: Project, export_id: str) -> dict[str, Any]:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        body: dict[str, Any] = project.client.get(f"{project.url}/exports/{export_id}", headers=project.auth).json()  # fmt: skip
        if body["status"] in ("succeeded", "failed"):
            return body
        time.sleep(0.05)
    raise AssertionError("export did not finish")


def _run_to_done(project: Project, doc: dict[str, Any], **body: Any) -> None:
    payload = {"pipeline_id": doc["pipeline_id"], "revision": doc["revision"], **body}
    response = project.client.post(f"{project.url}/runs", json=payload, headers=project.auth)
    assert response.status_code == 202, response.text
    run_id = response.json()["run_id"]
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        state = project.client.get(f"{project.url}/runs/{run_id}", headers=project.auth).json()
        if state["status"] not in ("queued", "running"):
            assert state["status"] == "succeeded", state
            return
        time.sleep(0.05)
    raise AssertionError("run did not finish")


def _direct_arrays(
    project: Project, doc: dict[str, Any], seed: int, tmp_path: Path
) -> dict[str, np.ndarray[Any, Any]]:
    dataset_id = next(
        n["params"]["dataset_id"] for n in doc["nodes"] if n["block_id"] == "data.dataset"
    )
    executor = Executor(1, tmp_path)
    try:
        run = Pipeline(doc).run(
            {dataset_id: load_dataset(project.folder, dataset_id)},
            seed=seed,
            executor=executor,
        )
    finally:
        executor.shutdown()
    assert run.status == "succeeded", run.errors
    return dict(run.state("nd_pls").arrays)


def _model_arrays(package: Any) -> dict[str, np.ndarray[Any, Any]]:
    index = [s.node_id for s in package.manifest.states].index("nd_pls")
    return dict(package.states[index].arrays)


def test_model_export_without_a_run_uses_the_default_seed_69(
    project: Project, pipeline: dict[str, Any], tmp_path: Path
) -> None:
    out = tmp_path / "fresh.vcm"
    response = _export(project, pipeline, out)
    assert response.status_code == 202, response.text
    assert _wait(project, response.json()["export_id"])["status"] == "succeeded"
    assert read_model(out).manifest.seed == 69


def test_model_export_uses_the_seed_of_the_newest_finished_run(
    project: Project, pipeline: dict[str, Any], tmp_path: Path
) -> None:
    _run_to_done(project, pipeline, seed=7)
    out = tmp_path / "run7.vcm"
    response = _export(project, pipeline, out)
    assert response.status_code == 202, response.text
    assert _wait(project, response.json()["export_id"])["status"] == "succeeded"
    package = read_model(out)
    assert package.manifest.seed == 7

    got = _model_arrays(package)
    want_7 = _direct_arrays(project, pipeline, 7, tmp_path)
    want_69 = _direct_arrays(project, pipeline, 69, tmp_path)
    assert set(got) == set(want_7)
    for name, array in want_7.items():
        np.testing.assert_allclose(got[name], array, rtol=0, atol=1e-12)
    assert any(not np.array_equal(got[name], want_69[name]) for name in got)


def test_model_export_options_seed_wins_over_the_run_seed(
    project: Project, pipeline: dict[str, Any], tmp_path: Path
) -> None:
    _run_to_done(project, pipeline, seed=7)
    out = tmp_path / "opt11.vcm"
    response = _export(project, pipeline, out, options={"seed": 11})
    assert response.status_code == 202, response.text
    assert _wait(project, response.json()["export_id"])["status"] == "succeeded"
    assert read_model(out).manifest.seed == 11


def test_export_then_predict_flags_nothing_for_the_training_data_and_serves_the_table(
    project: Project, pipeline: dict[str, Any], tmp_path: Path
) -> None:
    out = tmp_path / "gas.vcm"
    response = _export(project, pipeline, out, options={"name": "gas_pls"})
    assert response.status_code == 202, response.text
    done = _wait(project, response.json()["export_id"])
    assert done["status"] == "succeeded", done
    package = read_model(out)
    assert package.manifest.name == "gas_pls"
    assert package.manifest.applicability is not None

    dataset_id = next(iter(project.client.get(f"{project.url}/datasets", headers=project.auth).json()["datasets"]))["dataset_id"]  # fmt: skip
    posted = project.client.post(f"{project.url}/predictions", headers=project.auth,
                                 json={"model_path": str(out), "dataset_id": dataset_id})  # fmt: skip
    assert posted.status_code == 202, posted.text
    body = posted.json()
    assert body["prediction_id"].startswith("prd_")
    assert body["model"]["name"] == "gas_pls"
    assert body["applicability"]["n_samples"] > 0
    assert body["applicability"]["axis_check"] == "ok"
    assert body["warnings"] == []
    again = project.client.get(f"{project.url}/predictions/{body['prediction_id']}", headers=project.auth)  # fmt: skip
    assert again.json() == body
    data = project.client.get(f"{project.url}/results/{body['result_key']}/data", headers=project.auth)  # fmt: skip
    assert data.status_code == 200
    summary = project.client.get(f"{project.url}/results/{body['result_key']}", headers=project.auth).json()  # fmt: skip
    assert summary["port_type"] == "Table"
    assert {c["name"] for c in summary["content"]["columns"]} >= {"y_pred_octane", "t2", "q", "outside_t2"}  # fmt: skip


def test_export_refusals_name_the_request_field(
    project: Project, pipeline: dict[str, Any], tmp_path: Path
) -> None:
    for node_id in ("nd_snv", "nd_missing"):
        body = check_error(_export(project, pipeline, tmp_path / "a.vcm", node_id=node_id), 422, "REQUEST_INVALID")  # fmt: skip
        assert body["params"]["errors"][0]["location"] == "body.node_id"
    check_error(_export(project, pipeline, tmp_path / "a.txt"), 422, "REQUEST_INVALID")
    check_error(_export(project, pipeline, tmp_path / "a.vcm", options={"confidence": 1}), 422, "REQUEST_INVALID")  # fmt: skip
    check_error(_export(project, {**pipeline, "pipeline_id": "ppl_nope"}, tmp_path / "a.vcm"), 422, "REQUEST_INVALID")  # fmt: skip


def test_prediction_with_another_axis_is_model_axis_mismatch(
    project: Project, pipeline: dict[str, Any], tmp_path: Path
) -> None:
    out = tmp_path / "gas.vcm"
    _wait(project, _export(project, pipeline, out).json()["export_id"])
    lines = CSV.read_text().splitlines()
    short = tmp_path / "short.csv"
    short.write_text("\n".join(",".join(line.split(",")[:60]) for line in lines))
    other = project.import_csv(short).json()["dataset_id"]
    response = project.client.post(f"{project.url}/predictions", headers=project.auth,
                                   json={"model_path": str(out), "dataset_id": other})  # fmt: skip
    body = check_error(response, 422, "MODEL_AXIS_MISMATCH")
    assert set(body["params"]) == {"expected", "found"}


@pytest.mark.usefixtures("pipeline")
def test_prediction_errors(project: Project, tmp_path: Path) -> None:
    dataset_id = project.client.get(f"{project.url}/datasets", headers=project.auth).json()["datasets"][0]["dataset_id"]  # fmt: skip
    garbage = tmp_path / "bad.vcm"
    garbage.write_bytes(b"not a zip")
    r = project.client.post(f"{project.url}/predictions", headers=project.auth,
                            json={"model_path": str(garbage), "dataset_id": dataset_id})  # fmt: skip
    assert check_error(r, 422, "MODEL_PACKAGE_INVALID")["params"]["reason"] == "zip"
    r = project.client.post(f"{project.url}/predictions", headers=project.auth,
                            json={"model_path": str(tmp_path / "none.vcm"), "dataset_id": dataset_id})  # fmt: skip
    check_error(r, 422, "REQUEST_INVALID")
    r = project.client.post(f"{project.url}/predictions", headers=project.auth,
                            json={"model_path": str(garbage), "dataset_id": "ds_nope"})  # fmt: skip
    check_error(r, 404, "DATASET_NOT_FOUND")
    check_error(project.client.get(f"{project.url}/predictions/prd_nope", headers=project.auth), 404, "REQUEST_INVALID")  # fmt: skip
