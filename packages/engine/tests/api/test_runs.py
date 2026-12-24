# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_runs.py
"""Run routes (DATA_MODEL.md §2.7, T4.02b): start, list, get, cancel; the project cache,
dataset keys and memory budget reach the run (R70); cancel and close leave no
``queued``/``running`` node (R58 a). Runs use an in-process executor."""

from __future__ import annotations

import contextlib
import tempfile
import threading
import time
from collections.abc import Callable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from numpy.typing import NDArray

import vibechem_engine.api.records as records_module
import vibechem_engine.api.runs as runs_module
from vibechem_engine.api.estimates import NodeLimits
from vibechem_engine.executor import MappedArray
from vibechem_engine.project import cache_dir
from vibechem_engine.runners import run_pipeline

from .test_datasets import Project, check_error
from .test_pipelines import Pipelines, _set, edges, node  # pyright: ignore[reportPrivateUsage]


class Executor:
    """In-process executor; counts submitted jobs; jobs wait for ``gate`` when it is set up."""

    submitted = 0
    gate: threading.Event | None = None

    def __init__(self, workers: int, _spill: Path) -> None:
        self._pool = ThreadPoolExecutor(workers)

    @property
    def max_workers(self) -> int:
        return self._pool._max_workers  # pyright: ignore[reportPrivateUsage]

    def submit[R](self, fn: Callable[..., R], /, *args: object) -> Future[R]:
        Executor.submitted += 1
        gate = Executor.gate

        def job() -> R:
            if gate is not None:
                gate.wait(10)
            return fn(*args)

        return self._pool.submit(job)

    def share(self, array: NDArray[np.generic], *, min_bytes: int = 0) -> NDArray[np.generic]:  # noqa: ARG002
        return array

    def release(self, shared: MappedArray) -> None:
        pass

    def restart(self) -> None:
        pass

    def shutdown(self) -> None:
        self._pool.shutdown()


@pytest.fixture(autouse=True)
def executor(monkeypatch: pytest.MonkeyPatch) -> Iterator[type[Executor]]:
    monkeypatch.setattr(runs_module, "make_executor", Executor)
    Executor.submitted, Executor.gate = 0, None
    yield Executor
    if Executor.gate is not None:
        Executor.gate.set()


@pytest.fixture
def project(client: Any, auth: dict[str, str], tmp_path: Path) -> Project:
    return Project(client, auth, tmp_path / "gas.vibechem")


@pytest.fixture
def pipeline(project: Project) -> dict[str, Any]:
    """A k-fold CV of PLS on SNV spectra of the gasoline CSV; returns its stored document."""
    dataset_id = project.import_csv().json()["dataset_id"]
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
        node("nd_snv", "preprocess.snv"),
        node("nd_kfold", "validate.kfold", {"k": 4}),
        node("nd_pls", "model.pls", {"n_components": 3}),
        node("nd_cv", "validate.cv"),
    ]
    wires = edges("src.spectra -> kfold.spectra", "src.spectra -> snv.spectra",
                  "snv.spectra -> pls.spectra", "pls.model -> cv.model",
                  "kfold.folds -> cv.folds")  # fmt: skip
    pipelines = Pipelines(project)
    pipeline_id = _set(pipelines, nodes, wires)
    doc: dict[str, Any] = project.client.get(f"{pipelines.url}/{pipeline_id}", headers=project.auth).json()  # fmt: skip
    return doc


def start(project: Project, doc: dict[str, Any], **body: Any) -> Any:
    payload = {"pipeline_id": doc["pipeline_id"], "revision": doc["revision"], **body}
    return project.client.post(f"{project.url}/runs", json=payload, headers=project.auth)


def snapshot(project: Project, run_id: str) -> dict[str, Any]:
    response = project.client.get(f"{project.url}/runs/{run_id}", headers=project.auth)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def finished(project: Project, run_id: str) -> dict[str, Any]:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        body = snapshot(project, run_id)
        if body["status"] not in ("queued", "running"):
            return body
        time.sleep(0.05)
    raise AssertionError(f"run {run_id} did not finish")


def started(project: Project, doc: dict[str, Any], **body: Any) -> str:
    response = start(project, doc, **body)
    assert response.status_code == 202, response.text
    run_id: str = response.json()["run_id"]
    return run_id


def test_a_run_succeeds_and_its_snapshot_has_every_node_done(
    project: Project, pipeline: dict[str, Any]
) -> None:
    response = start(project, pipeline, seed=5)
    assert response.status_code == 202, response.text
    body = response.json()
    assert set(body) == {"run_id", "status", "planned_tasks", "cached_tasks", "first_seq"}
    assert body["run_id"].startswith("run_")
    assert body["status"] == "queued"
    assert body["planned_tasks"] == 5  # top-level tasks without the source; fold tasks come later
    snap = finished(project, body["run_id"])
    assert snap["status"] == "succeeded"
    assert snap["seed"] == 5
    assert snap["pipeline_id"] == pipeline["pipeline_id"]
    assert snap["started_at"] is not None
    assert snap["finished_at"] is not None
    assert {n["node_id"]: n["state"] for n in snap["nodes"]} == dict.fromkeys(
        ("nd_src", "nd_snv", "nd_kfold", "nd_pls", "nd_cv"), "done"
    )
    assert snap["progress"]["done_tasks"] == snap["progress"]["total_tasks"] > 0
    assert snap["last_seq"] > body["first_seq"]
    listed = project.client.get(f"{project.url}/runs", headers=project.auth).json()
    assert [r["run_id"] for r in listed["runs"]] == [body["run_id"]]


def test_a_second_identical_run_starts_zero_tasks(
    project: Project, pipeline: dict[str, Any], executor: type[Executor]
) -> None:
    assert finished(project, started(project, pipeline))["status"] == "succeeded"
    first = executor.submitted
    assert first > 0
    again = finished(project, started(project, pipeline))
    assert again["status"] == "succeeded"
    assert executor.submitted == first  # every task came from the project cache
    assert all(n["state"] == "done" for n in again["nodes"])
    # mode full keys and stores, but loads nothing
    assert finished(project, started(project, pipeline, mode="full"))["status"] == "succeeded"
    assert executor.submitted == 2 * first


def test_the_run_gets_the_project_cache_dataset_keys_and_memory_budget(
    project: Project, pipeline: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: dict[str, Any] = {}

    def spy(*args: Any, **kwargs: Any) -> Any:
        seen.update(kwargs)
        return run_pipeline(*args, **kwargs)

    monkeypatch.setattr(runs_module, "run_pipeline", spy)
    finished(project, started(project, pipeline))
    assert seen["cache"].root == cache_dir(project.id)
    dataset_id = pipeline["nodes"][0]["params"]["dataset_id"]
    info = project.client.get(f"{project.url}/datasets/{dataset_id}", headers=project.auth).json()
    assert seen["source_keys"] == {"nd_src": {"spectra": info["result_key"]}}
    assert seen["memory_budget_bytes"] > 0
    assert seen["reuse"] is True


def test_cancel_leaves_no_queued_or_running_node(
    project: Project, pipeline: dict[str, Any], executor: type[Executor]
) -> None:
    executor.gate = threading.Event()
    run_id = started(project, pipeline)
    while snapshot(project, run_id)["status"] != "running":
        time.sleep(0.01)
    response = project.client.delete(f"{project.url}/runs/{run_id}", headers=project.auth)
    assert response.status_code == 202
    assert response.json() == {"status": "cancelling"}
    executor.gate.set()
    snap = finished(project, run_id)
    assert snap["status"] == "cancelled"
    states = {n["node_id"]: n["state"] for n in snap["nodes"]}
    assert not {"queued", "running"} & set(states.values()), states
    assert states["nd_cv"] == "idle"


def test_one_run_per_project_and_closing_the_project_stops_it(
    project: Project, pipeline: dict[str, Any], executor: type[Executor]
) -> None:
    executor.gate = threading.Event()
    run_id = started(project, pipeline)
    check_error(start(project, pipeline), 409, "RUN_ALREADY_ACTIVE")
    closer = threading.Timer(0.3, executor.gate.set)  # the cancelled jobs finish soon after
    closer.start()
    response = project.client.post(f"{project.url}/close", headers=project.auth)
    closer.join()
    assert response.status_code == 204
    check_error(
        project.client.get(f"{project.url}/runs/{run_id}", headers=project.auth),
        404, "PROJECT_NOT_FOUND",
    )  # fmt: skip


def test_targets_run_only_their_ancestors(project: Project, pipeline: dict[str, Any]) -> None:
    snap = finished(project, started(project, pipeline, targets=["nd_snv"]))
    assert snap["status"] == "succeeded"
    assert {n["node_id"] for n in snap["nodes"]} == {"nd_src", "nd_snv"}
    body = check_error(start(project, pipeline, targets=["nd_gone"]), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "body.targets"


def test_start_refusals(project: Project, pipeline: dict[str, Any]) -> None:
    body = check_error(start(project, pipeline, revision=pipeline["revision"] + 1), 409,
                       "PIPELINE_REVISION_CONFLICT")  # fmt: skip
    assert body["params"]["revision"] == pipeline["revision"]
    check_error(start(project, {**pipeline, "pipeline_id": "ppl_0"}), 404, "PIPELINE_NOT_FOUND")
    check_error(start(project, pipeline, cores=10_000), 422, "REQUEST_INVALID")
    check_error(project.client.get(f"{project.url}/runs/run_0", headers=project.auth), 404,
                "RUN_NOT_FOUND")  # fmt: skip
    check_error(project.client.delete(f"{project.url}/runs/run_0", headers=project.auth), 404,
                "RUN_NOT_FOUND")  # fmt: skip


def test_an_invalid_pipeline_is_422_with_the_validate_issues(project: Project) -> None:
    pipelines = Pipelines(project)
    nodes = [node("nd_src", "data.dataset", {"dataset_id": "ds_x"}), node("nd_x", "plugin.gone")]
    pipeline_id = _set(pipelines, nodes, [])
    doc = project.client.get(f"{pipelines.url}/{pipeline_id}", headers=project.auth).json()
    body = check_error(start(project, doc), 422, "RUN_PIPELINE_INVALID")
    assert [i["code"] for i in body["issues"]] == ["PIPELINE_BLOCK_UNKNOWN"]


def test_a_missing_dataset_is_404(project: Project) -> None:
    pipelines = Pipelines(project)
    pipeline_id = _set(pipelines, [node("nd_src", "data.dataset", {"dataset_id": "ds_0"})], [])
    doc = project.client.get(f"{pipelines.url}/{pipeline_id}", headers=project.auth).json()
    body = check_error(start(project, doc), 404, "DATASET_NOT_FOUND")
    assert body["params"] == {"dataset_id": "ds_0"}


def test_a_compile_error_leaves_no_active_run(
    project: Project, pipeline: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(*_: object) -> None:
        raise ValueError("validation node 'nd_cv' has refit_per_fold but no folds edge")

    with monkeypatch.context() as patch:
        patch.setattr(runs_module, "compile_pipeline", broken)
        with contextlib.suppress(ValueError):  # the test client may re-raise the server's error
            assert start(project, pipeline).status_code == 500
    assert project.client.get(f"{project.url}/runs", headers=project.auth).json() == {"runs": []}
    assert finished(project, started(project, pipeline))["status"] == "succeeded"


def _put(project: Project, doc: dict[str, Any], nodes: list[dict[str, Any]]) -> dict[str, Any]:
    pipelines = Pipelines(project)
    response = pipelines.put(doc, doc["revision"], nodes=nodes)
    assert response.status_code == 200, response.text
    updated: dict[str, Any] = response.json()
    return updated


def test_auto_lane_runs_within_limits_and_respects_pins(
    project: Project, pipeline: dict[str, Any]
) -> None:
    # Under §6.6 fixed limits, small PLS + 5-fold CV is well below 100M values and auto-runs.
    snap = finished(project, started(project, pipeline, lane="auto"))
    assert snap["status"] == "succeeded"
    assert {n["node_id"]: n["state"] for n in snap["nodes"]} == {
        "nd_src": "done",
        "nd_snv": "done",
        "nd_kfold": "done",
        "nd_pls": "done",
        "nd_cv": "done",
    }

    # Pin kfold off (which also withholds downstream nd_cv) and verify PLS still runs.
    pinned_nodes = [
        {**n, "auto_run": False} if n["node_id"] == "nd_kfold" else n for n in pipeline["nodes"]
    ]
    updated = _put(project, pipeline, pinned_nodes)
    snap2 = finished(project, started(project, updated, lane="auto"))
    assert snap2["status"] == "succeeded"
    assert {n["node_id"]: n["state"] for n in snap2["nodes"]} == {
        "nd_src": "done",
        "nd_snv": "done",
        "nd_pls": "done",
    }


def test_auto_lane_skips_nodes_above_limit_unless_pinned(
    project: Project, pipeline: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    ok = NodeLimits(1, 100.0, 1000.0, 100_000_000.0, 1024, 1024**3, None)
    wait = NodeLimits(1, 200_000_000.0, 1000.0, 100_000_000.0, 1024, 1024**3, "values")

    def _limited(*_args: object, **_kwargs: object) -> dict[str, NodeLimits]:
        return {
            "nd_src": ok,
            "nd_snv": wait,
            "nd_kfold": ok,
            "nd_pls": ok,
            "nd_cv": wait,
        }

    monkeypatch.setattr(runs_module, "pipeline_limits", _limited)
    snap = finished(project, started(project, pipeline, lane="auto"))
    assert snap["status"] == "succeeded"
    assert {n["node_id"] for n in snap["nodes"]} == {"nd_src", "nd_kfold"}

    # Explicit pin overrides the wait limit for nd_snv (unlocking downstream nd_pls, not nd_cv).
    pinned_nodes = [
        {**n, "auto_run": True} if n["node_id"] == "nd_snv" else n for n in pipeline["nodes"]
    ]
    updated = _put(project, pipeline, pinned_nodes)
    snap2 = finished(project, started(project, updated, lane="auto"))
    assert snap2["status"] == "succeeded"
    assert {n["node_id"] for n in snap2["nodes"]} == {"nd_src", "nd_snv", "nd_kfold", "nd_pls"}


def test_edit_during_auto_run_cancels_it_and_matches_manual_cache_keys(
    project: Project, pipeline: dict[str, Any], executor: type[Executor]
) -> None:
    executor.gate = threading.Event()
    auto1 = started(project, pipeline, lane="auto", seed=7)
    while snapshot(project, auto1)["status"] != "running":
        time.sleep(0.01)

    edited_nodes = [
        {**n, "params": {"ddof": 0}} if n["node_id"] == "nd_snv" else n for n in pipeline["nodes"]
    ]
    updated = _put(project, pipeline, edited_nodes)
    auto2 = started(project, updated, lane="auto", seed=7)  # replaces auto1 without 409
    executor.gate.set()

    assert finished(project, auto1)["status"] == "cancelled"
    assert finished(project, auto2)["status"] == "succeeded"

    out_url = f"{project.url}/pipelines/{updated['pipeline_id']}/nodes/nd_snv/outputs"
    auto_key = project.client.get(out_url, headers=project.auth).json()["outputs"][0]["result_key"]

    before_manual = executor.submitted
    manual = finished(project, started(project, updated, targets=["nd_snv"], lane="manual", seed=7))
    assert manual["status"] == "succeeded"
    assert executor.submitted == before_manual  # served from the exact same cache key
    manual_key = project.client.get(out_url, headers=project.auth).json()["outputs"][0][
        "result_key"
    ]
    assert manual_key == auto_key


def test_manual_run_preempts_auto_run_without_409(
    project: Project, pipeline: dict[str, Any], executor: type[Executor]
) -> None:
    executor.gate = threading.Event()
    auto_id = started(project, pipeline, lane="auto")
    while snapshot(project, auto_id)["status"] != "running":
        time.sleep(0.01)

    manual_id = started(project, pipeline, lane="manual")  # no RUN_ALREADY_ACTIVE
    # A second manual or an auto run while manual is active still gets 409.
    check_error(start(project, pipeline, lane="auto"), 409, "RUN_ALREADY_ACTIVE")
    check_error(start(project, pipeline, lane="manual"), 409, "RUN_ALREADY_ACTIVE")

    executor.gate.set()
    assert finished(project, auto_id)["status"] == "cancelled"
    manual_snap = finished(project, manual_id)
    assert manual_snap["status"] == "succeeded"
    assert {n["node_id"]: n["state"] for n in manual_snap["nodes"]} == dict.fromkeys(
        ("nd_src", "nd_snv", "nd_kfold", "nd_pls", "nd_cv"), "done"
    )


def _outputs(project: Project, doc: dict[str, Any], node_id: str) -> dict[str, Any]:
    url = f"{project.url}/pipelines/{doc['pipeline_id']}/nodes/{node_id}/outputs"
    response = project.client.get(url, headers=project.auth)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def test_a_run_whose_records_cannot_be_stored_fails_and_keeps_other_pipelines(
    project: Project, pipeline: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    # R103 (d): a failing records.add used to clear every pipeline and keep "succeeded"
    assert finished(project, started(project, pipeline))["status"] == "succeeded"
    other_id = _set(Pipelines(project), pipeline["nodes"], pipeline["edges"])
    other = project.client.get(f"{project.url}/pipelines/{other_id}", headers=project.auth).json()
    real_add = records_module.Records.add
    logs: list[dict[str, Any]] = []

    def add(self: Any, pipeline_id: str, *args: Any) -> None:
        if pipeline_id == other_id:
            real_add(self, pipeline_id, *args)  # half-made, then the bug
            raise RuntimeError("record bug")
        real_add(self, pipeline_id, *args)

    real_emit = runs_module.Runs.emit

    def emit(self: Any, run: Any, kind: str, data: dict[str, Any]) -> int:
        if kind == "log":
            logs.append(data)
        return real_emit(self, run, kind, data)

    monkeypatch.setattr(records_module.Records, "add", add)
    monkeypatch.setattr(runs_module.Runs, "emit", emit)
    snap = finished(project, started(project, other))
    assert snap["status"] == "failed"
    assert "done" not in {n["state"] for n in snap["nodes"]}
    assert [entry["level"] for entry in logs] == ["error"]
    assert _outputs(project, other, "nd_cv")["state"] == "idle"
    kept = _outputs(project, pipeline, "nd_cv")
    assert kept["state"] == "done"
    assert kept["outputs"]


def test_a_spill_folder_cleanup_error_keeps_the_run_succeeded(
    project: Project, pipeline: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    # R103 (e): Windows may refuse to delete a file a worker still holds open
    def rmtree(_cls: Any, name: str, ignore_errors: bool = False, **_: Any) -> None:
        if not ignore_errors:
            raise PermissionError(13, "in use", name)

    monkeypatch.setattr(tempfile.TemporaryDirectory, "_rmtree", classmethod(rmtree))
    assert finished(project, started(project, pipeline))["status"] == "succeeded"
