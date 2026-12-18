# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_predictions.py
"""Model export (``kind: model``) and Predict mode routes (DATA_MODEL.md §2.9, §2.10, §6.4; T6.13a)."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any

import pytest

import vibechem_engine.api.runs as runs_module
from vibechem_engine.formats import read_model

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
