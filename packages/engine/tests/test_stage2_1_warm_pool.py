# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage2_1_warm_pool.py
"""Warm worker pool per project, one worker for small runs, Stop within 1 s, a reason for
every failed run (T7.02: A9, A6, R124). These runs use real worker processes."""
# cloudpickle and loky ship no type information.
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false
# pyright: reportPrivateUsage=false
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false

from __future__ import annotations

import subprocess
import sys
import threading
import time
from collections.abc import Callable, Iterator
from concurrent.futures import Future
from pathlib import Path
from typing import Any

import cloudpickle
import psutil
import pytest
from fastapi.testclient import TestClient

import vibechem_engine.api.records as records_module
import vibechem_engine.api.runs as runs_module
from vibechem_engine.api import create_app
from vibechem_engine.executor import ProcessExecutor
from vibechem_engine.runners import PipelineRun
from vibechem_engine.scheduler import Job, run_jobs

from .api.test_datasets import Project
from .api.test_pipelines import Pipelines, _set, edges, node

# Workers cannot import this test module (pytest --import-mode=importlib).
cloudpickle.register_pickle_by_value(sys.modules[__name__])

AUTH = {"Authorization": "Bearer test-token"}
STOP_LIMIT_S = 1.0


def nap(_seed: int, seconds: float) -> str:
    time.sleep(seconds)
    return "slept"


def pid_of(_: int) -> int:
    return psutil.Process().pid


class SpyExecutor(ProcessExecutor):
    """The real executor; lists the pools made and can make every task hang."""

    made: list[SpyExecutor] = []  # noqa: RUF012
    hang = threading.Event()

    def __init__(self, max_workers: int, spill_dir: Path) -> None:
        super().__init__(max_workers, spill_dir)
        SpyExecutor.made.append(self)

    def submit[R](self, fn: Callable[..., R], /, *args: object) -> Future[R]:
        if SpyExecutor.hang.is_set():
            return super().submit(nap, 0, 60.0)  # type: ignore[return-value]
        return super().submit(fn, *args)


@pytest.fixture(autouse=True)
def spy(monkeypatch: pytest.MonkeyPatch) -> Iterator[type[SpyExecutor]]:
    SpyExecutor.made.clear()
    SpyExecutor.hang.clear()
    monkeypatch.setattr(runs_module, "make_executor", SpyExecutor)
    yield SpyExecutor
    for pool in SpyExecutor.made:
        pool.shutdown(kill=True)


@pytest.fixture
def logs(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """Data of the ``log`` events of level ``error``."""
    seen: list[dict[str, Any]] = []
    emit = runs_module.Runs.emit

    def recording(self: Any, run: Any, kind: str, data: dict[str, Any]) -> int:
        if kind == "log" and data["level"] == "error":
            seen.append(data)
        return emit(self, run, kind, data)

    monkeypatch.setattr(runs_module.Runs, "emit", recording)
    return seen


@pytest.fixture
def project(tmp_path: Path) -> Iterator[Project]:
    with TestClient(create_app("test-token")) as client:
        yield Project(client, AUTH, tmp_path / "gas.vibechem")


def pipeline(project: Project, folds: str = "validate.kfold") -> dict[str, Any]:
    """CV of PLS on SNV spectra of the 60 gasoline samples: 4 folds, or 60 with ``validate.loo``."""
    dataset_id = project.import_csv().json()["dataset_id"]
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
        node("nd_snv", "preprocess.snv"),
        node("nd_folds", folds, {"k": 4} if folds == "validate.kfold" else {}),
        node("nd_pls", "model.pls", {"n_components": 3}),
        node("nd_cv", "validate.cv"),
    ]
    wires = edges("src.spectra -> folds.spectra", "src.spectra -> snv.spectra",
                  "snv.spectra -> pls.spectra", "pls.model -> cv.model",
                  "folds.folds -> cv.folds")  # fmt: skip
    pipelines = Pipelines(project)
    pipeline_id = _set(pipelines, nodes, wires)
    doc: dict[str, Any] = project.client.get(f"{pipelines.url}/{pipeline_id}", headers=AUTH).json()
    return doc


def start(project: Project, doc: dict[str, Any], **body: Any) -> str:
    payload = {"pipeline_id": doc["pipeline_id"], "revision": doc["revision"], "mode": "full"}
    response = project.client.post(f"{project.url}/runs", json={**payload, **body}, headers=AUTH)
    assert response.status_code == 202, response.text
    run_id: str = response.json()["run_id"]
    return run_id


def until(project: Project, run_id: str, *states: str) -> dict[str, Any]:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        body = project.client.get(f"{project.url}/runs/{run_id}", headers=AUTH).json()
        if body["status"] in states:
            return body
        time.sleep(0.01)
    raise AssertionError(f"run {run_id} never was {states}")


def run(project: Project, doc: dict[str, Any], **body: Any) -> dict[str, Any]:
    return until(project, start(project, doc, **body), "succeeded", "failed", "cancelled")


def workers() -> set[int]:
    """pids of this process's loky workers (also of a restarted pool)."""
    return {pid for pool in SpyExecutor.made for pid in pool._pool._processes}


def gone(pids: set[int], within_s: float) -> bool:
    deadline = time.monotonic() + within_s
    while any(psutil.pid_exists(p) for p in pids):
        if time.monotonic() > deadline:
            return False
        time.sleep(0.05)
    return True


# --- A9: warm pool -----------------------------------------------------------------------


def test_the_second_run_reuses_the_warm_workers_and_is_fast(project: Project) -> None:
    doc = pipeline(project)
    assert run(project, doc)["status"] == "succeeded"
    pids = workers()
    assert pids
    began = time.monotonic()
    assert run(project, doc)["status"] == "succeeded"
    took = time.monotonic() - began
    assert len(SpyExecutor.made) == 1  # no second pool
    assert workers() == pids  # no new process
    assert took < 1.0  # the start-up of one worker alone takes about as long


def test_a_small_run_uses_one_worker_and_a_large_one_the_cores_asked_for(project: Project) -> None:
    small = run(project, pipeline(project), cores=3)
    assert (small["status"], small["cores_used"]) == ("succeeded", 1)
    assert [p.max_workers for p in SpyExecutor.made] == [1]
    assert len(workers()) == 1
    large = run(project, pipeline(project, "validate.loo"), cores=3)  # 60 folds
    assert (large["status"], large["cores_used"]) == ("succeeded", 3)
    assert [p.max_workers for p in SpyExecutor.made] == [1, 3]


def test_a_run_with_few_but_slow_fits_keeps_the_cores_asked_for(
    project: Project, monkeypatch: pytest.MonkeyPatch
) -> None:
    def slow(*_args: object, **_kwargs: object) -> dict[str, float | None]:
        return {"nd_src": 0.0, "nd_snv": 0.1, "nd_folds": 0.0, "nd_pls": 10.0, "nd_cv": 40.0}

    monkeypatch.setattr(runs_module, "estimate_pipeline", slow)
    assert run(project, pipeline(project), cores=2)["cores_used"] == 2


def test_only_a_changed_core_count_replaces_the_pool(project: Project) -> None:
    doc = pipeline(project, "validate.loo")
    for cores in (2, 2, 3):
        assert run(project, doc, cores=cores)["status"] == "succeeded"
    assert [p.max_workers for p in SpyExecutor.made] == [2, 3]
    assert not SpyExecutor.made[0]._pool._processes  # the old pool is closed


def test_results_are_identical_on_one_and_three_workers(tmp_path: Path) -> None:
    results: list[dict[str, bytes]] = []
    for cores in (1, 3):
        with TestClient(create_app("test-token")) as client:
            project = Project(client, AUTH, tmp_path / f"{cores}.vibechem")
            doc = pipeline(project, "validate.loo")
            assert run(project, doc, cores=cores, seed=5)["cores_used"] == cores
            found: dict[str, bytes] = {}
            for name in ("nd_snv", "nd_cv"):
                url = f"{project.url}/pipelines/{doc['pipeline_id']}/nodes/{name}/outputs"
                for out in client.get(url, headers=AUTH).json()["outputs"]:
                    key = out["result_key"]
                    data = client.get(f"{project.url}/results/{key}/data", headers=AUTH)
                    summary = client.get(f"{project.url}/results/{key}", headers=AUTH).json()
                    found[f"{name}.{out['port_id']} {key}"] = data.content
                    found[f"{name}.{out['port_id']} summary"] = repr(summary["content"]).encode()
            results.append(found)
    assert len(results[0]) >= 4
    assert results[0] == results[1]


def test_a_worker_that_dies_between_runs_does_not_fail_the_next_run(project: Project) -> None:
    doc = pipeline(project)
    assert run(project, doc)["status"] == "succeeded"
    dead = workers()
    for pid in dead:
        psutil.Process(pid).kill()
    assert gone(dead, 5)
    assert run(project, doc)["status"] == "succeeded"


@pytest.mark.parametrize("how", ["close", "exit"])
def test_no_worker_outlives_the_project_or_the_app(tmp_path: Path, how: str) -> None:
    with TestClient(create_app("test-token")) as client:
        project = Project(client, AUTH, tmp_path / "gas.vibechem")
        assert run(project, pipeline(project))["status"] == "succeeded"
        pids = workers()
        assert pids
        if how == "close":
            assert client.post(f"{project.url}/close", headers=AUTH).status_code == 204
            assert gone(pids, 2)
    assert gone(pids, 2)


def test_idle_workers_exit_and_come_back(tmp_path: Path) -> None:
    with ProcessExecutor(1, tmp_path, idle_timeout=0.3) as pool:
        first = pool.submit(pid_of, 0).result()
        assert gone({first}, 10)
        assert pool.submit(pid_of, 0).result() != first
    assert ProcessExecutor(1, tmp_path)._idle_timeout == 300  # 5 minutes


def test_workers_exit_when_the_engine_is_killed(tmp_path: Path) -> None:
    # The desktop app ends the engine with TerminateProcess on Windows: no clean-up code runs.
    script = (
        "import os, sys, time\n"
        "from pathlib import Path\n"
        "from vibechem_engine.executor import ProcessExecutor\n"
        "if __name__ == '__main__':\n"
        "    pool = ProcessExecutor(1, Path(sys.argv[1]))\n"
        "    sys.stdout.write(f'{os.getpid()} {pool.submit(os.getpid).result()}\\n')\n"
        "    sys.stdout.flush()\n"
        "    time.sleep(60)\n"
    )
    path = tmp_path / "engine.py"
    path.write_text(script, encoding="utf-8")
    with subprocess.Popen(
        [sys.executable, str(path), str(tmp_path)], stdout=subprocess.PIPE, text=True
    ) as engine:
        assert engine.stdout is not None
        engine_pid, worker = (int(p) for p in engine.stdout.readline().split())
        psutil.Process(engine_pid).kill()  # a venv's python.exe may be a launcher
        try:
            assert gone({worker}, 5)
        finally:
            if psutil.pid_exists(worker):
                psutil.Process(worker).kill()


# --- A6: Stop within 1 s -----------------------------------------------------------------


def test_stop_ends_a_busy_run_within_a_second_and_the_next_run_succeeds(project: Project) -> None:
    doc = pipeline(project)
    assert run(project, doc)["status"] == "succeeded"
    SpyExecutor.hang.set()
    run_id = start(project, doc)
    until(project, run_id, "running")
    while not any(p._pool._pending_work_items for p in SpyExecutor.made):
        time.sleep(0.01)  # a task that sleeps for 60 s is in the worker
    busy = workers()
    began = time.monotonic()
    project.client.delete(f"{project.url}/runs/{run_id}", headers=AUTH)
    snap = until(project, run_id, "succeeded", "failed", "cancelled")
    assert time.monotonic() - began < STOP_LIMIT_S
    assert snap["status"] == "cancelled"
    assert not {"queued", "running"} & {n["state"] for n in snap["nodes"]}
    assert gone(busy, 5)
    SpyExecutor.hang.clear()
    assert run(project, doc)["status"] == "succeeded"
    assert len(SpyExecutor.made) == 1


def test_the_scheduler_kills_busy_workers_within_a_second_by_default(tmp_path: Path) -> None:
    cancel = threading.Event()
    with ProcessExecutor(2, tmp_path) as pool:
        pool.submit(pid_of, 0).result()
        jobs = [Job(f"s{i}", "nd_s", nap, (60.0,)) for i in range(4)]
        pressed: list[float] = []

        def press() -> None:
            pressed.append(time.monotonic())
            cancel.set()

        threading.Timer(0.3, press).start()
        result = run_jobs(jobs, pool, root_seed=0, cancel=cancel)
        assert time.monotonic() - pressed[0] < STOP_LIMIT_S
        assert (result.status, result.results) == ("cancelled", {})
        assert run_jobs([Job("n", "nd_n", nap, (0.0,))], pool, root_seed=0).status == "succeeded"


def test_a_cancel_during_dispatch_starts_no_further_job(tmp_path: Path) -> None:
    cancel, submitted = threading.Event(), [0]

    class Cancelling(ProcessExecutor):
        def submit[R](self, fn: Callable[..., R], /, *args: object) -> Future[R]:
            submitted[0] += 1
            cancel.set()
            return super().submit(fn, *args)

    with Cancelling(3, tmp_path) as pool:
        jobs = [Job(f"n{i}", "nd_n", nap, (0.0,)) for i in range(3)]
        assert run_jobs(jobs, pool, root_seed=0, cancel=cancel).status == "cancelled"
    assert submitted == [1]


def test_a_pool_that_broke_while_idle_is_restarted_by_the_scheduler(tmp_path: Path) -> None:
    with ProcessExecutor(1, tmp_path) as pool:
        dead = pool.submit(pid_of, 0).result()
        psutil.Process(dead).kill()
        assert gone({dead}, 5)
        time.sleep(0.2)  # loky notices the death in its own thread
        result = run_jobs([Job("n", "nd_n", nap, (0.0,))], pool, root_seed=0)
    assert (result.status, result.results) == ("succeeded", {"n": "slept"})


# --- R124: a failed run says why ---------------------------------------------------------


def reason(logs: list[dict[str, Any]], detail: str) -> None:
    deadline = time.monotonic() + 5
    while (
        not logs and time.monotonic() < deadline
    ):  # sent just after the status, before run.finished
        time.sleep(0.01)
    assert len(logs) == 1
    assert logs[0]["code"] == "ENGINE_INTERNAL_ERROR"
    assert logs[0]["message_key"] == "errors.engine.internal_error"
    assert detail in logs[0]["params"]["detail"]
    assert logs[0]["message"]
    assert logs[0]["trace_id"].startswith("tr_")


def test_a_run_that_fails_outside_its_nodes_gives_a_coded_reason(
    project: Project, logs: list[dict[str, Any]], monkeypatch: pytest.MonkeyPatch
) -> None:
    doc = pipeline(project)

    def unreadable(*_: object) -> None:
        raise OSError("disk unplugged")

    with monkeypatch.context() as patch:
        patch.setattr(runs_module, "load_dataset", unreadable)
        snap = run(project, doc)
    assert snap["status"] == "failed"
    assert "error" not in {n["state"] for n in snap["nodes"]}
    reason(logs, "disk unplugged")
    assert run(project, doc)["status"] == "succeeded"


def test_a_run_whose_results_cannot_be_recorded_gives_a_coded_reason(
    project: Project, logs: list[dict[str, Any]], monkeypatch: pytest.MonkeyPatch
) -> None:
    def add(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("record bug")

    monkeypatch.setattr(records_module.Records, "add", add)
    assert run(project, pipeline(project))["status"] == "failed"
    reason(logs, "record bug")


def test_a_failed_result_without_a_failed_node_gives_a_coded_reason(
    project: Project, logs: list[dict[str, Any]], monkeypatch: pytest.MonkeyPatch
) -> None:
    def lost(*_args: object, **_kwargs: object) -> PipelineRun:
        return PipelineRun("failed", {}, {"nd_hidden:run": ValueError("branch bug")})

    monkeypatch.setattr(runs_module, "run_pipeline", lost)
    assert run(project, pipeline(project))["status"] == "failed"
    reason(logs, "branch bug")
