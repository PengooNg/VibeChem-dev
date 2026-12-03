# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_results.py
"""Node outputs, results and cache routes (DATA_MODEL.md §2.6, §2.8, §2.11, T4.02c).
Runs use the in-process executor of ``test_runs``."""

from __future__ import annotations

import threading
from typing import Any

from . import test_runs
from .test_datasets import Project, check_error
from .test_pipelines import Pipelines
from .test_runs import Executor, finished, started

executor, project, pipeline = test_runs.executor, test_runs.project, test_runs.pipeline  # fixtures

NODES = ("nd_src", "nd_snv", "nd_kfold", "nd_pls", "nd_cv")


def get(project: Project, url: str, **params: Any) -> Any:
    return project.client.get(f"{project.url}/{url}", headers=project.auth, params=params)


def outputs(project: Project, doc: dict[str, Any], node_id: str) -> dict[str, Any]:
    response = get(project, f"pipelines/{doc['pipeline_id']}/nodes/{node_id}/outputs")
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def ran(project: Project, doc: dict[str, Any], **body: Any) -> str:
    run_id = started(project, doc, **body)
    assert finished(project, run_id)["status"] == "succeeded"
    return run_id


def edited(project: Project, doc: dict[str, Any], node_id: str, **params: Any) -> dict[str, Any]:
    nodes = [
        {**n, "params": {**n["params"], **params}} if n["node_id"] == node_id else n
        for n in doc["nodes"]
    ]
    response = Pipelines(project).put(doc, doc["revision"], nodes=nodes)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def test_a_runs_result_keys_are_listed_per_output_port(
    project: Project, pipeline: dict[str, Any]
) -> None:
    for node_id in NODES:  # nothing ran in this session
        assert outputs(project, pipeline, node_id) == {
            "node_id": node_id, "state": "idle", "outputs": []}  # fmt: skip
    ran(project, pipeline)
    found = {n: outputs(project, pipeline, n) for n in NODES}
    assert {n: o["state"] for n, o in found.items()} == dict.fromkeys(NODES, "done")
    ports = {n: {p["port_id"]: p["port_type"] for p in o["outputs"]} for n, o in found.items()}
    assert ports == {
        "nd_src": {"spectra": "Spectra"},
        "nd_snv": {"spectra": "Spectra"},
        "nd_kfold": {"folds": "Folds"},
        "nd_pls": {"model": "Model", "predictions": "Table"},
        "nd_cv": {"results": "Results", "model": "Model"},
    }
    for o in found.values():
        for port in o["outputs"]:
            assert port["result_key"].startswith("res_")
            assert port["summary"]
    assert found["nd_snv"]["outputs"][0]["summary"]["shape"] == [60, 401]


def test_an_edit_makes_the_node_and_what_depends_on_it_stale(
    project: Project, pipeline: dict[str, Any]
) -> None:
    ran(project, pipeline)
    changed = edited(project, pipeline, "nd_pls", n_components=2)
    states = {n: outputs(project, changed, n)["state"] for n in NODES}
    assert states == {"nd_src": "done", "nd_snv": "done", "nd_kfold": "done",
                      "nd_pls": "stale", "nd_cv": "stale"}  # fmt: skip
    response = Pipelines(project).validate(changed["pipeline_id"])
    assert sorted(response.json()["stale_nodes"]) == ["nd_cv", "nd_pls"]
    ran(project, changed)
    assert outputs(project, changed, "nd_cv")["state"] == "done"


def test_during_a_run_the_node_state_is_the_live_one_without_keys(
    project: Project, pipeline: dict[str, Any], executor: type[Executor]
) -> None:
    ran(project, pipeline)
    executor.gate = threading.Event()
    run_id = started(project, pipeline, mode="full")
    live = outputs(project, pipeline, "nd_cv")
    assert live["state"] in ("queued", "running")
    assert live["outputs"] == []
    executor.gate.set()
    finished(project, run_id)
    assert outputs(project, pipeline, "nd_cv")["state"] == "done"


def test_a_cancelled_run_keeps_the_earlier_results(
    project: Project, pipeline: dict[str, Any], executor: type[Executor]
) -> None:
    ran(project, pipeline)
    before = outputs(project, pipeline, "nd_cv")
    executor.gate = threading.Event()
    run_id = started(project, pipeline, mode="full")
    project.client.delete(f"{project.url}/runs/{run_id}", headers=project.auth)
    executor.gate.set()
    assert finished(project, run_id)["status"] == "cancelled"
    assert outputs(project, pipeline, "nd_cv") == before


def test_outputs_refusals(project: Project, pipeline: dict[str, Any]) -> None:
    pipeline_id = pipeline["pipeline_id"]
    body = check_error(
        get(project, f"pipelines/{pipeline_id}/nodes/nd_gone/outputs"), 422, "REQUEST_INVALID"
    )
    assert body["params"]["errors"][0]["location"] == "path.node_id"
    check_error(get(project, "pipelines/ppl_0/nodes/nd_src/outputs"), 404, "PIPELINE_NOT_FOUND")
