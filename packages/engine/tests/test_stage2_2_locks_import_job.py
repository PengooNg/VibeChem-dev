# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage2_2_locks_import_job.py
"""Stage 2.2: no file work under the engine lock (A1, F-01), the import job, the missing-Y
check of ``POST …/validate`` (F-06) and ``create_subfolder`` of ``POST /projects``.

The slow work is a stub that waits on an event, so "while an import runs" is a fact and not
a matter of timing.
"""

from __future__ import annotations

import gc
import os
import shutil
import threading
import time
import weakref
from collections.abc import Callable, Iterator
from concurrent.futures import CancelledError, Future, ThreadPoolExecutor
from dataclasses import fields
from pathlib import Path
from typing import Any

import numpy as np
import psutil
import pytest
from fastapi.testclient import TestClient

import vibechem_engine.api.datasets as datasets_module
import vibechem_engine.api.pipelines as pipelines_module
import vibechem_engine.api.projects as projects_module
import vibechem_engine.api.results as results_module
from vibechem_core.blocks import default_registry
from vibechem_core.errors import VibeChemError
from vibechem_core.io import read_files
from vibechem_engine.api import create_app
from vibechem_engine.api.datasets import ImportJob
from vibechem_engine.project.datasets import load_dataset_ports

LIMIT_S = 0.2
CSV = "sample,origin,octane,900,902,904\na,FR,1.5,0.1,0.2,0.3\nb,DE,2.5,0.2,0.3,0.5\nc,FR,3.5,0.3,0.1,0.2\n"
ROLES: dict[str, Any] = {
    "sample_id": "sample", "group_id": None, "y": ["octane"], "class_label": None, "metadata": [],
    "spectral_columns": {"from": "900", "to": "904"}, "axis_unit": "nm",
    "signal_unit": "absorbance",
}  # fmt: skip


class Gate:
    """Wraps a function: a call reports ``entered`` and waits until ``release`` is set."""

    def __init__(self, real: Callable[..., Any]) -> None:
        self.real, self.entered, self.release = real, threading.Event(), threading.Event()

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        self.entered.set()
        assert self.release.wait(30), "the gate was never released"
        return self.real(*args, **kwargs)


class Engine:
    """The engine API with one open project."""

    def __init__(self, client: TestClient, folder: Path) -> None:
        self.client, self.folder = client, folder
        self.csv = folder.parent / "small.csv"
        self.csv.write_text(CSV, encoding="utf-8")
        self.id: str = self.call("POST", "/projects", path=str(folder), name="P").json()[
            "project_id"
        ]
        self.url = f"/projects/{self.id}"

    def call(self, method: str, url: str, **body: Any) -> Any:
        return self.client.request(method, f"/api/v1{url}", json=body or None)

    def inspect(self) -> Any:
        return self.call("POST", f"{self.url}/imports", paths=[str(self.csv)])

    def commit(self, import_id: str, **roles: Any) -> Any:
        url = f"{self.url}/imports/{import_id}/commit"
        return self.call("POST", url, name="D", roles={**ROLES, **roles})

    def dataset(self, **roles: Any) -> str:
        response = self.commit(self.inspect().json()["import_id"], **roles)
        assert response.status_code == 201, response.text
        return str(response.json()["dataset_id"])

    def pipeline(self) -> dict[str, Any]:
        return dict(self.call("POST", f"{self.url}/pipelines", name="A").json())

    def reopen(self) -> None:
        assert self.call("POST", "/projects/open", path=str(self.folder)).status_code == 200

    def folders(self) -> list[str]:
        return sorted(p.name for p in (self.folder / "data").iterdir())

    def assert_responsive(self, *urls: str) -> None:
        """Every small read answers within the limit, now."""
        for url in ("/health", self.url, *urls):
            started = time.perf_counter()
            response = self.call("GET", url)
            assert response.status_code == 200, response.text
            assert time.perf_counter() - started < LIMIT_S, url


@pytest.fixture
def engine(tmp_path: Path) -> Iterator[Engine]:
    with TestClient(create_app("t"), headers={"Authorization": "Bearer t"}) as client:
        client.get("/api/v1/health")  # the first request builds the middleware stack
        yield Engine(client, tmp_path / "p.vibechem")


@pytest.fixture
def pool() -> Iterator[ThreadPoolExecutor]:
    with ThreadPoolExecutor(4) as executor:
        yield executor


@pytest.fixture
def gate(monkeypatch: pytest.MonkeyPatch) -> Iterator[Callable[[Any, str], Gate]]:
    """``gate(module, name)`` makes ``module.name`` wait; released at teardown at the latest."""
    gates: list[Gate] = []

    def install(module: Any, name: str) -> Gate:
        found = Gate(getattr(module, name))
        monkeypatch.setattr(module, name, found)
        gates.append(found)
        return found

    yield install
    for g in gates:
        g.release.set()


type InstallGate = Callable[[Any, str], Gate]


# (a) small requests answer while slow file work runs


def test_reads_and_autosave_answer_while_a_file_is_imported(
    engine: Engine, pool: ThreadPoolExecutor, gate: InstallGate
) -> None:
    engine.dataset()
    doc = engine.pipeline()
    reader = gate(datasets_module, "read_files")
    importing = pool.submit(engine.inspect)
    assert reader.entered.wait(5)

    url = f"{engine.url}/pipelines"
    engine.assert_responsive(
        f"{engine.url}/datasets", url, f"{url}/{doc['pipeline_id']}", "/templates"
    )
    started = time.perf_counter()
    validated = engine.call("POST", f"{url}/{doc['pipeline_id']}/validate")
    assert time.perf_counter() - started < LIMIT_S
    assert validated.status_code == 200
    saved = engine.client.put(
        f"/api/v1{url}/{doc['pipeline_id']}", json=doc, headers={"If-Match": "0"}
    )
    assert saved.status_code == 200
    assert not importing.done()

    reader.release.set()
    imported = importing.result(10)
    assert imported.status_code == 200
    assert engine.commit(imported.json()["import_id"]).status_code == 201


def test_reads_answer_while_a_dataset_is_written(
    engine: Engine, pool: ThreadPoolExecutor, gate: InstallGate
) -> None:
    import_id = engine.inspect().json()["import_id"]
    writer = gate(datasets_module, "save_dataset")
    committing = pool.submit(engine.commit, import_id)
    assert writer.entered.wait(5)
    engine.assert_responsive(f"{engine.url}/datasets", f"{engine.url}/pipelines")
    # one import makes one dataset: it is claimed while its commit runs
    assert engine.commit(import_id).json()["code"] == "IMPORT_NOT_FOUND"
    writer.release.set()
    dataset_id = committing.result(10).json()["dataset_id"]
    assert engine.call("GET", engine.url).json()["datasets"] == [dataset_id]


def test_reads_answer_while_metadata_is_merged(
    engine: Engine, pool: ThreadPoolExecutor, gate: InstallGate
) -> None:
    dataset_id = engine.dataset()
    reader = gate(datasets_module, "read_files")
    merging = pool.submit(
        engine.call, "POST", f"{engine.url}/datasets/{dataset_id}/metadata",
        paths=[str(engine.csv)], name="M", options={"metadata": ["origin"]},
    )  # fmt: skip
    assert reader.entered.wait(5)
    engine.assert_responsive(f"{engine.url}/datasets")
    reader.release.set()
    assert merging.result(10).status_code == 201


def test_the_engine_lock_is_free_while_project_files_are_written(
    engine: Engine, pool: ThreadPoolExecutor, gate: InstallGate
) -> None:
    writer = gate(projects_module, "save_project")
    creating = pool.submit(engine.pipeline)
    assert writer.entered.wait(5)
    engine.assert_responsive("/templates")
    writer.release.set()
    creating.result(10)

    doc = engine.pipeline()
    writer = gate(pipelines_module, "save_pipeline")
    saving = pool.submit(
        engine.client.put, f"/api/v1{engine.url}/pipelines/{doc['pipeline_id']}",
        json=doc, headers={"If-Match": "0"},
    )  # fmt: skip
    assert writer.entered.wait(5)
    engine.assert_responsive("/templates")
    writer.release.set()
    assert saving.result(10).json()["revision"] == 1


@pytest.mark.parametrize(("route", "name"), [("/projects", "create_project"),
                                             ("/projects/open", "open_project")])  # fmt: skip
def test_the_engine_lock_is_free_while_a_project_opens(
    engine: Engine, pool: ThreadPoolExecutor, gate: InstallGate, route: str, name: str
) -> None:
    assert engine.call("POST", f"{engine.url}/close").status_code == 204
    slow = gate(projects_module, name)
    body = {"path": str(engine.folder)}
    if route == "/projects":
        body = {"path": str(engine.folder.parent / "new"), "name": "N"}
    opening = pool.submit(lambda: engine.call("POST", route, **body))
    assert slow.entered.wait(5)
    started = time.perf_counter()
    assert engine.call("GET", engine.url).status_code == 404
    assert engine.call("GET", "/templates").status_code == 200
    assert time.perf_counter() - started < LIMIT_S
    slow.release.set()
    assert opening.result(10).is_success


def test_concurrent_commits_and_pipelines_all_stay_listed(
    engine: Engine, pool: ThreadPoolExecutor
) -> None:
    imports = [engine.inspect().json()["import_id"] for _ in range(6)]
    commits = [pool.submit(engine.commit, i) for i in imports]
    created = [pool.submit(engine.pipeline) for _ in range(6)]
    manifest_ids = {f.result(20).json()["dataset_id"] for f in commits}
    pipeline_ids = {f.result(20)["pipeline_id"] for f in created}
    engine.call("POST", f"{engine.url}/close")
    engine.reopen()  # read back from project.json
    manifest = engine.call("GET", engine.url).json()
    assert set(manifest["datasets"]) == manifest_ids
    assert set(manifest["pipelines"]) == pipeline_ids


def _snv(engine: Engine, dataset_id: str) -> str:
    """A pipeline dataset -> SNV; the URL of its SNV node."""
    registry = default_registry()

    def node(node_id: str, block_id: str, **params: Any) -> dict[str, Any]:
        return {"node_id": node_id, "block_id": block_id, "params": params, "label": None,
                "block_version": registry.meta(block_id).version, "position": {"x": 0, "y": 0}}  # fmt: skip

    doc = engine.pipeline()
    doc["nodes"] = [node("nd_a", "data.dataset", dataset_id=dataset_id),
                    node("nd_b", "preprocess.snv")]  # fmt: skip
    doc["edges"] = [{"edge_id": "eg_1", "from_node": "nd_a", "from_port": "spectra",
                     "to_node": "nd_b", "to_port": "spectra"}]  # fmt: skip
    url = f"{engine.url}/pipelines/{doc['pipeline_id']}"
    saved = engine.client.put(f"/api/v1{url}", json=doc, headers={"If-Match": "0"})
    assert saved.status_code == 200, saved.text
    return f"{url}/nodes/nd_b"


def _key(engine: Engine, dataset_id: str) -> str:
    return str(engine.call("GET", f"{engine.url}/datasets/{dataset_id}").json()["result_key"])


@pytest.mark.parametrize("route", ["", "/data", "/preview"])
def test_writes_answer_while_a_result_is_read(
    engine: Engine, pool: ThreadPoolExecutor, gate: InstallGate, route: str
) -> None:
    dataset_id = engine.dataset()
    url = f"{engine.url}/results/{_key(engine, dataset_id)}{route}"
    doc = engine.pipeline()
    slow = gate(results_module, "load_dataset")
    reading = pool.submit(engine.call, "GET", url)
    assert slow.entered.wait(5)
    engine.assert_responsive(f"{engine.url}/datasets", f"{engine.url}/runs")
    started = time.perf_counter()
    saved = engine.client.put(
        f"/api/v1{engine.url}/pipelines/{doc['pipeline_id']}", json=doc, headers={"If-Match": "0"}
    )
    run = engine.call("POST", f"{engine.url}/runs", pipeline_id=doc["pipeline_id"], revision=1)
    assert time.perf_counter() - started < 2 * LIMIT_S
    assert (saved.status_code, run.status_code) == (200, 202)
    slow.release.set()
    assert reading.result(10).status_code == 200


def test_a_result_is_encoded_without_the_lock(
    engine: Engine, pool: ThreadPoolExecutor, gate: InstallGate
) -> None:
    key = _key(engine, engine.dataset())
    slow = gate(results_module, "columns_to_arrow")
    reading = pool.submit(engine.call, "GET", f"{engine.url}/results/{key}/data")
    assert slow.entered.wait(5)
    engine.assert_responsive()
    slow.release.set()
    assert reading.result(10).status_code == 200


def test_a_dataset_deleted_or_closed_while_it_is_read(
    engine: Engine, pool: ThreadPoolExecutor, gate: InstallGate
) -> None:
    """The reader answers what a later request would, not that the files are damaged."""
    dataset_id, copy = engine.dataset(), engine.dataset()
    key = _key(engine, dataset_id)
    assert key == _key(engine, copy)  # the same data twice
    url = f"{engine.url}/results/{key}"
    for gone, status, code in ((dataset_id, 200, None), (copy, 404, "RESULT_NOT_FOUND")):
        slow = gate(results_module, "load_dataset")
        reading = pool.submit(engine.call, "GET", url)
        assert slow.entered.wait(5)
        assert engine.call("DELETE", f"{engine.url}/datasets/{gone}").status_code == 204
        slow.release.set()
        answer = reading.result(10)
        assert (answer.status_code, answer.json().get("code")) == (status, code)

    key = _key(engine, engine.dataset())
    slow = gate(results_module, "checked_info")
    reading = pool.submit(engine.call, "GET", f"{engine.url}/results/{key}")
    assert slow.entered.wait(5)
    assert engine.call("POST", f"{engine.url}/close").status_code == 204
    for folder in (engine.folder / "data").iterdir():
        shutil.rmtree(folder)
    slow.release.set()
    assert reading.result(10).json()["code"] == "PROJECT_NOT_FOUND"


# (a2) live previews read a dataset once


def _reads(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """The datasets read from disk by live previews from now on."""
    real, seen = load_dataset_ports, list[str]()

    def spy(path: Path, dataset_id: str, ports: Any) -> Any:
        seen.append(dataset_id)
        return real(path, dataset_id, ports)

    monkeypatch.setattr(results_module, "load_dataset_ports", spy)
    return seen


def test_a_slider_drag_reads_the_dataset_once(
    engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    dataset_id = engine.dataset()
    url = f"{_snv(engine, dataset_id)}/preview"
    reads = _reads(monkeypatch)
    answers = [engine.call("POST", url, width=400).json() for _ in range(3)]
    assert reads == [dataset_id]
    assert answers[0]["kind"] == "spectra_before_after"
    assert all(a["before"] == answers[0]["before"] for a in answers)
    assert all(a["after"] == answers[0]["after"] for a in answers)

    # changed files are read again, a closed project and a deleted dataset are forgotten
    state = engine.folder / "data" / dataset_id / "state.json"
    os.utime(state, ns=(1, 1))
    assert engine.call("POST", url, width=400).status_code == 200
    assert reads == [dataset_id] * 2
    engine.call("POST", f"{engine.url}/close")
    engine.reopen()
    assert engine.call("POST", url, width=400).status_code == 200
    assert reads == [dataset_id] * 3
    engine.call("DELETE", f"{engine.url}/datasets/{dataset_id}?force=true")
    assert engine.call("POST", url, width=400).json()["code"] == "DATASET_NOT_FOUND"


def test_recent_datasets_are_capped_and_expire(
    engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    ids = [engine.dataset() for _ in range(3)]
    size = 3 * 3 * 8  # X of ROLES: 3 samples, 3 wavelengths, float64
    reads = _reads(monkeypatch)
    recent = results_module.RecentDatasets()

    def load(*names: str) -> list[str]:
        """What was read from disk for ``names``."""
        reads.clear()
        for name in names:
            assert recent.load(engine.folder, name, ["spectra"])["spectra"].source_id == name
        return list(reads)

    a, b, c = ids
    monkeypatch.setattr(results_module, "_RECENT_BYTES", 2 * size)
    assert load(a, b, a) == [a, b]
    assert load(c) == [c]  # b, the least recently used, makes room
    assert load(a, c) == []
    assert load(b) == [b]
    monkeypatch.setattr(results_module, "_RECENT_BYTES", size - 1)
    recent.clear()
    assert load(a, a) == [a, a]  # too large to keep

    monkeypatch.setattr(results_module, "_RECENT_BYTES", 2 * size)
    monkeypatch.setattr(results_module, "_RECENT_IDLE_S", 0.05)
    expiring = results_module.RecentDatasets()
    held = weakref.ref(expiring.load(engine.folder, a, ["spectra"])["spectra"])
    deadline = time.monotonic() + 10
    while held() is not None:
        assert time.monotonic() < deadline, "an unused dataset stays in memory"
        time.sleep(0.02)
        gc.collect()


# (b) the import job


def _csv(folder: Path) -> Path:
    path = folder / "a.csv"
    path.write_text(CSV, encoding="utf-8")
    return path


def test_the_job_reports_progress_and_its_result(tmp_path: Path, gate: InstallGate) -> None:
    hashing = gate(datasets_module, "file_sha256")
    job = ImportJob([_csv(tmp_path)], "auto")
    assert (job.done, job.total) == (0, 2)  # the table, then one file to hash
    job.start()
    assert hashing.entered.wait(5)
    assert job.done == 1
    hashing.release.set()
    table, source_files = job.result()
    assert (job.done, job.total) == (2, 2)
    assert table.n_rows == 3
    assert len(source_files[0]["sha256"]) == 64


def test_a_cancelled_job_ends_at_once_and_drops_its_result(
    tmp_path: Path, gate: InstallGate
) -> None:
    reader = gate(datasets_module, "read_files")
    hashing = gate(datasets_module, "file_sha256")
    job = ImportJob([_csv(tmp_path)], "auto")
    job.start()
    assert reader.entered.wait(5)
    job.cancel()
    with pytest.raises(CancelledError):
        job.result()
    reader.release.set()
    job.join(5)
    assert not hashing.entered.is_set()  # the thread stopped before the next step
    job.cancel()  # again: no effect


@pytest.fixture
def apart(monkeypatch: pytest.MonkeyPatch, gate: InstallGate) -> Gate:
    """Every file counts as large; the gate is what a read in the engine process would enter."""
    monkeypatch.setattr(datasets_module, "_APART_BYTES", 0)
    return gate(datasets_module, "read_files")


@pytest.mark.parametrize("text", [CSV, "sample,origin\na,FR\nb,DE\n"], ids=["spectra", "text"])
def test_large_files_are_read_outside_the_engine_process(
    tmp_path: Path, apart: Gate, text: str
) -> None:
    path = tmp_path / "a.csv"
    path.write_text(text, encoding="utf-8")
    job = ImportJob([path], "auto", header_row=1)
    job.start()
    table, source_files = job.result()
    assert not apart.entered.is_set()
    assert (job.done, job.total, len(source_files)) == (2, 2, 1)
    expected = read_files([path], header_row=1)
    for name in (f.name for f in fields(expected) if f.name != "columns"):
        assert getattr(table, name) == getattr(expected, name), name
    assert list(table.columns) == list(expected.columns)
    for name, values in expected.columns.items():
        assert table.columns[name].dtype == values.dtype
        np.testing.assert_array_equal(table.columns[name], values)
        assert not table.columns[name].flags.writeable


@pytest.mark.usefixtures("apart")
def test_errors_of_a_large_file_reach_the_request(engine: Engine, tmp_path: Path) -> None:
    empty = tmp_path / "empty.csv"
    empty.write_text("", encoding="utf-8")
    job = ImportJob([empty], "auto")
    job.start()
    with pytest.raises(VibeChemError) as caught:
        job.result()
    assert (caught.value.code, caught.value.params["reason"]) == ("IMPORT_FILE_INVALID", "empty")
    folder = tmp_path / "folder.csv"  # it has a size but cannot be opened
    folder.mkdir()
    refused = engine.call("POST", f"{engine.url}/imports", paths=[str(folder)])
    assert refused.json()["code"] == "REQUEST_INVALID"


def test_cancelling_a_large_import_kills_its_process(tmp_path: Path, apart: Gate) -> None:
    before = set(psutil.Process().children(recursive=True))
    # 40 MB: seconds of reading, so the cancel always comes before the end
    path = tmp_path / "big.csv"
    line = ",".join(["0.123456789"] * 1000)
    header = ",".join(["sample", *map(str, range(1000))])
    path.write_text("\n".join([header, *(f"s{i},{line}" for i in range(3500))]), encoding="utf-8")
    job = ImportJob([path], "auto")
    job.start()
    deadline = time.monotonic() + 10
    while not (started := set(psutil.Process().children(recursive=True)) - before):
        assert time.monotonic() < deadline, "no process was started"
        time.sleep(0.005)
    job.cancel()
    job.join(10)
    assert job.done == 0
    assert not apart.entered.is_set()
    _, alive = psutil.wait_procs(
        [p for p in started if "resource_tracker" not in " ".join(_command(p))], timeout=5
    )
    assert alive == []


def _command(process: psutil.Process) -> list[str]:
    try:
        return process.cmdline()
    except psutil.Error:  # ended already
        return []


def test_closing_the_project_cancels_its_import(
    engine: Engine, pool: ThreadPoolExecutor, gate: InstallGate
) -> None:
    reader = gate(datasets_module, "read_files")
    importing: Future[Any] = pool.submit(engine.inspect)
    assert reader.entered.wait(5)
    assert engine.call("POST", f"{engine.url}/close").status_code == 204
    # answered while the reader is still stuck
    assert importing.result(5).json()["code"] == "PROJECT_NOT_FOUND"
    engine.reopen()
    reader.release.set()
    assert engine.inspect().status_code == 200


def test_a_commit_that_outlives_its_project_leaves_nothing(
    engine: Engine, pool: ThreadPoolExecutor, gate: InstallGate
) -> None:
    import_id = engine.inspect().json()["import_id"]
    writer = gate(datasets_module, "save_dataset")
    committing = pool.submit(engine.commit, import_id)
    assert writer.entered.wait(5)
    assert engine.call("POST", f"{engine.url}/close").status_code == 204
    engine.reopen()  # the same project id, but another opening
    writer.release.set()
    assert committing.result(10).json()["code"] == "PROJECT_NOT_FOUND"
    assert engine.call("GET", engine.url).json()["datasets"] == []
    assert engine.folders() == []
    assert engine.commit(import_id).json()["code"] == "IMPORT_NOT_FOUND"


def test_a_refused_commit_can_be_sent_again(engine: Engine) -> None:
    import_id = engine.inspect().json()["import_id"]
    assert engine.commit(import_id, y=["nope"]).json()["code"] == "REQUEST_INVALID"
    assert engine.commit(import_id).status_code == 201


# (b2) tables nobody commits do not stay in memory


def _source(engine: Engine, name: str) -> Path:
    path = engine.folder.parent / f"{name}.csv"
    path.write_text(CSV, encoding="utf-8")
    return path


def _inspect(engine: Engine, path: Path) -> str:
    response = engine.call("POST", f"{engine.url}/imports", paths=[str(path)])
    assert response.status_code == 200, response.text
    return str(response.json()["import_id"])


def test_the_tables_of_the_four_latest_sources_wait_for_their_commit(engine: Engine) -> None:
    ids = [_inspect(engine, _source(engine, f"f{i}")) for i in range(5)]
    assert engine.commit(ids[0]).json()["code"] == "IMPORT_NOT_FOUND"
    # a refused commit makes the table the latest again
    assert engine.commit(ids[1], y=["nope"]).json()["code"] == "REQUEST_INVALID"
    _inspect(engine, _source(engine, "f5"))
    assert engine.commit(ids[2]).json()["code"] == "IMPORT_NOT_FOUND"
    for kept in (ids[1], ids[3], ids[4]):
        assert engine.commit(kept).status_code == 201


def test_every_table_of_one_source_waits(engine: Engine) -> None:
    """The import window reads each chosen sheet of a workbook before it commits the first."""
    ids = [_inspect(engine, engine.csv) for _ in range(7)]
    assert [engine.commit(i).status_code for i in ids] == [201] * 7


def test_a_table_being_committed_is_never_dropped(
    engine: Engine, pool: ThreadPoolExecutor, gate: InstallGate
) -> None:
    first = _inspect(engine, _source(engine, "first"))
    writer = gate(datasets_module, "save_dataset")
    committing = pool.submit(engine.commit, first)
    assert writer.entered.wait(5)
    for i in range(6):
        _inspect(engine, _source(engine, f"later{i}"))
    writer.release.set()
    assert committing.result(10).status_code == 201


def test_an_abandoned_table_is_dropped_after_a_while(
    engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(datasets_module, "_PENDING_TTL_S", 0.3)
    job = engine.call("POST", f"{engine.url}/imports/jobs", paths=[str(engine.csv)]).json()
    url = f"{engine.url}/imports/jobs/{job['import_id']}"
    deadline = time.monotonic() + 10
    while (answer := engine.call("GET", url)).status_code == 200:  # without another import
        assert time.monotonic() < deadline, "the table stays in memory"
        time.sleep(0.02)
    assert answer.json()["code"] == "IMPORT_NOT_FOUND"
    assert engine.commit(job["import_id"]).json()["code"] == "IMPORT_NOT_FOUND"


# (c) F-06: validate knows what the dataset has


def _supervised(engine: Engine, dataset_id: str, model: str) -> Any:
    registry = default_registry()

    def node(node_id: str, block_id: str, **params: Any) -> dict[str, Any]:
        return {"node_id": node_id, "block_id": block_id, "params": params, "label": None,
                "block_version": registry.meta(block_id).version, "position": {"x": 0, "y": 0}}  # fmt: skip

    doc = engine.pipeline()
    doc["nodes"] = [node("nd_a", "data.dataset", dataset_id=dataset_id), node("nd_b", model)]
    doc["edges"] = [{"edge_id": "eg_1", "from_node": "nd_a", "from_port": "spectra",
                     "to_node": "nd_b", "to_port": "spectra"}]  # fmt: skip
    url = f"{engine.url}/pipelines/{doc['pipeline_id']}"
    saved = engine.client.put(f"/api/v1{url}", json=doc, headers={"If-Match": "0"})
    assert saved.status_code == 200, saved.text
    return engine.call("POST", f"{url}/validate").json()


@pytest.mark.parametrize(
    ("model", "missing", "enough", "requirement"),
    [
        ("model.pls", {"y": []}, {}, "y"),
        ("model.plsda", {}, {"class_label": "origin"}, "classes"),
    ],
)
def test_validate_reports_a_target_the_dataset_lacks(
    engine: Engine, model: str, missing: dict[str, Any], enough: dict[str, Any], requirement: str
) -> None:
    body = _supervised(engine, engine.dataset(**missing), model)
    assert body["valid"] is False
    [issue] = body["issues"]
    assert (issue["code"], issue["node_id"], issue["port_id"]) == (
        "BLOCK_INPUT_REQUIREMENT_MISSING", "nd_b", "spectra",
    )  # fmt: skip
    assert issue["params"]["requirement"] == requirement
    assert _supervised(engine, engine.dataset(**enough), model)["issues"] == []


def test_validate_does_not_judge_a_dataset_it_does_not_know(engine: Engine) -> None:
    assert _supervised(engine, "ds_0", "model.pls")["issues"] == []


# (d) a project in a folder that already holds other files


def _create(engine: Engine, path: Path, name: str, **extra: Any) -> Any:
    engine.call("POST", f"{engine.url}/close")
    response = engine.call("POST", "/projects", path=str(path), name=name, **extra)
    if response.is_success:
        engine.call("POST", f"/projects/{response.json()['project_id']}/close")
    return response


def test_create_subfolder_takes_the_project_name_then_numbers(
    engine: Engine, tmp_path: Path
) -> None:
    parent = tmp_path / "Research"
    parent.mkdir()
    (parent / "notes.txt").write_text("x")
    for expected in ("Honey NIR", "Honey NIR 2", "Honey NIR 3"):
        body = _create(engine, parent, "Honey NIR", create_subfolder=True).json()
        assert body["path"] == (parent / expected).as_posix()
        assert body["name"] == "Honey NIR"
        assert (parent / expected / "project.json").is_file()
    assert not (parent / "project.json").exists()
    # without the option the documented refusal stays
    assert _create(engine, parent, "Honey NIR").json()["code"] == "PROJECT_PATH_NOT_EMPTY"


def test_create_subfolder_leaves_an_empty_or_new_folder_alone(
    engine: Engine, tmp_path: Path
) -> None:
    empty = tmp_path / "empty"
    empty.mkdir()
    for path in (empty, tmp_path / "new"):
        assert _create(engine, path, "N", create_subfolder=True).json()["path"] == path.as_posix()


@pytest.mark.parametrize("name", ["../../evil", "..", "a/b\\c:d", "C:\\x", ". ", "tab\tname"])
def test_create_subfolder_never_leaves_the_chosen_folder(
    engine: Engine, tmp_path: Path, name: str
) -> None:
    parent = tmp_path / "Research"
    parent.mkdir()
    (parent / "notes.txt").write_text("x")
    body = _create(engine, parent, name, create_subfolder=True).json()
    assert Path(body["path"]).parent == parent
    assert Path(body["path"], "project.json").is_file()
