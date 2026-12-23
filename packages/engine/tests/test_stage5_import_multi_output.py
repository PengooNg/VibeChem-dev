# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage5_import_multi_output.py
"""Stage 5.1: import options and column statistics, background import jobs, overlapping named
ranges (DATA_MODEL.md §2.5), and ``data.dataset`` nodes with several outputs from the graph
rules to the results routes (§4.3, §4.6)."""

from __future__ import annotations

import json
import threading
import time
from collections.abc import Callable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np
import openpyxl
import pytest
from fastapi.testclient import TestClient
from pydantic import BaseModel

import vibechem_engine.api.datasets as datasets_module
import vibechem_engine.api.runs as runs_module
from vibechem_core.blocks import default_registry
from vibechem_core.data import SpectralDataset
from vibechem_core.io import read_files
from vibechem_engine.api import create_app
from vibechem_engine.api.models import (
    DatasetInfo,
    ImportJobStatus,
    ImportPreview,
    MergedDataset,
    NodeOutputs,
    ResultSummary,
    Validation,
)
from vibechem_engine.compiler import PIPELINE_LEAKAGE, compile_pipeline
from vibechem_engine.graph import PIPELINE_PORT_UNKNOWN, validate_graph
from vibechem_engine.pipeline import DataMismatch, Pipeline
from vibechem_engine.project.datasets import load_dataset, load_dataset_outputs

REGISTRY = default_registry()
N = 24
AXIS = (900, 902, 904, 906, 908, 910)


def _rows() -> list[list[Any]]:
    rng = np.random.default_rng(5)
    X = rng.normal(1.0, 0.2, (N, len(AXIS)))
    y = X @ np.array([1.0, -2.0, 0.5, 3.0, 0.0, 1.5])
    return [
        [f"{i + 1:03d}", f"g{i // 2}", ("FR", "DE", "IT")[i % 3], f"note {i}", repr(float(y[i])),
         *(repr(float(v)) for v in X[i])]
        for i in range(N)
    ]  # fmt: skip


HEADER = ["sample", "group", "origin", "remark", "octane", *map(str, AXIS)]
ROWS = _rows()
CSV = "\n".join(",".join(map(str, row)) for row in [HEADER, *ROWS]) + "\n"
RANGES = [
    {"name": "Low", "from": "900", "to": "906", "role": "features"},
    {"name": "High", "from": "904", "to": "910", "role": "features"},  # 904 and 906 are in both
]
ROLES: dict[str, Any] = {
    "sample_id": "sample", "group_id": "group", "y": ["octane"], "class_label": None,
    "metadata": [],
}  # fmt: skip


class _Threads:
    """An in-process executor for runs."""

    def __init__(self, workers: int, _spill: Path) -> None:
        self.max_workers = workers
        self._pool = ThreadPoolExecutor(workers)

    def submit[R](self, fn: Callable[..., R], /, *args: object) -> Future[R]:
        return self._pool.submit(fn, *args)

    def share(self, array: Any, *, min_bytes: int = 0) -> Any:  # noqa: ARG002
        return array

    def release(self, shared: Any) -> None:
        pass

    def restart(self) -> None:
        pass

    def shutdown(self) -> None:
        self._pool.shutdown()


class Engine:
    """The engine API with one open project; answers are checked against their models."""

    def __init__(self, client: TestClient, folder: Path) -> None:
        self.client, self.folder = client, folder
        self.id = str(self.call("POST", "/projects", path=str(folder), name="P").json()["project_id"])  # fmt: skip
        self.url = f"/projects/{self.id}"

    def call(self, method: str, url: str, **body: Any) -> Any:
        return self.client.request(method, f"/api/v1{url}", json=body or None)

    def ok(self, model: type[BaseModel], method: str, url: str, **body: Any) -> dict[str, Any]:
        response = self.call(method, f"{self.url}{url}", **body)
        assert response.is_success, response.text
        model.model_validate_json(response.content, strict=True)
        return dict(response.json())

    def file(self, text: str, name: str = "a.csv") -> str:
        path = self.folder.parent / name
        path.write_text(text, encoding="utf-8")
        return str(path)

    def inspect(self, *paths: str, **options: Any) -> dict[str, Any]:
        return self.ok(ImportPreview, "POST", "/imports", paths=list(paths), **options)

    def commit(self, import_id: str, **roles: Any) -> Any:
        url = f"{self.url}/imports/{import_id}/commit"
        return self.call("POST", url, name="D", roles={**ROLES, **roles})

    def dataset(self, **roles: Any) -> dict[str, Any]:
        response = self.commit(self.inspect(self.file(CSV))["import_id"], **roles)
        assert response.status_code == 201, response.text
        DatasetInfo.model_validate_json(response.content, strict=True)
        return dict(response.json())

    def job(self, import_id: str) -> dict[str, Any]:
        return self.ok(ImportJobStatus, "GET", f"/imports/jobs/{import_id}")

    def finished_job(self, import_id: str) -> dict[str, Any]:
        for _ in range(500):
            status = self.job(import_id)
            if status["status"] != "reading":
                return status
            time.sleep(0.01)
        raise AssertionError("the job did not end")

    def pipeline(self, nodes: list[dict[str, Any]], edges: list[dict[str, Any]]) -> dict[str, Any]:
        doc = self.call("POST", f"{self.url}/pipelines", name="A").json()
        response = self.client.put(
            f"/api/v1{self.url}/pipelines/{doc['pipeline_id']}",
            json={**doc, "nodes": nodes, "edges": edges}, headers={"If-Match": "0"},
        )  # fmt: skip
        assert response.status_code == 200, response.text
        return dict(response.json())

    def validate(self, doc: dict[str, Any]) -> dict[str, Any]:
        return self.ok(Validation, "POST", f"/pipelines/{doc['pipeline_id']}/validate")

    def start(self, doc: dict[str, Any]) -> Any:
        return self.call(
            "POST", f"{self.url}/runs", pipeline_id=doc["pipeline_id"], revision=doc["revision"]
        )

    def run(self, doc: dict[str, Any]) -> dict[str, Any]:
        response = self.start(doc)
        assert response.status_code == 202, response.text
        for _ in range(1500):
            found = self.call("GET", f"{self.url}/runs/{response.json()['run_id']}").json()
            if found["status"] not in ("queued", "running"):
                return dict(found)
            time.sleep(0.02)
        raise AssertionError("the run did not end")

    def outputs(self, doc: dict[str, Any], node_id: str) -> dict[str, Any]:
        return self.ok(NodeOutputs, "GET", f"/pipelines/{doc['pipeline_id']}/nodes/nd_{node_id}/outputs")  # fmt: skip


@pytest.fixture
def engine(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Engine]:
    monkeypatch.setattr(runs_module, "make_executor", _Threads)
    with TestClient(create_app("t"), headers={"Authorization": "Bearer t"}) as client:
        yield Engine(client, tmp_path / "p.vibechem")


class Gate:
    """Wraps a function: a call reports ``entered`` and waits until ``release`` is set."""

    def __init__(self, real: Callable[..., Any]) -> None:
        self.real, self.entered, self.release = real, threading.Event(), threading.Event()

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        self.entered.set()
        assert self.release.wait(30), "the gate was never released"
        return self.real(*args, **kwargs)


@pytest.fixture
def reader(monkeypatch: pytest.MonkeyPatch) -> Iterator[Gate]:
    """``read_files`` of the import routes waits until ``release``."""
    gate = Gate(read_files)
    monkeypatch.setattr(datasets_module, "read_files", gate)
    yield gate
    gate.release.set()


# the preview


def test_the_preview_tells_how_the_file_was_read(engine: Engine) -> None:
    body = engine.inspect(engine.file("Lab 7\n" + CSV))
    assert len(body["preview_rows"]) == 20
    assert {k: body[k] for k in ("sheets", "sheet", "encoding", "delimiter", "decimal",
                                 "orientation", "orientation_reason", "title_rows")} == {
        "sheets": [], "sheet": None, "encoding": "utf-8", "delimiter": ",", "decimal": ".",
        "orientation": "rows", "orientation_reason": None, "title_rows": ["Lab 7"],
    }  # fmt: skip


def test_the_preview_has_statistics_of_every_column(engine: Engine) -> None:
    text = (
        "sample,origin,remark,day,ok,fat\n"
        "a,FR,x1,2026-01-05,true,1.5\na,DE,x2,2026-01-06,False,NA\n"
        "b,FR,x3,,true,-2\nc,,x4,2026-01-08,TRUE,1.5\nd,FR,x5,2026-01-09,true,4\n"
    )
    body = engine.inspect(engine.file(text))
    stats = {s["name"]: s for s in body["column_stats"]}
    assert list(stats) == body["columns"]
    assert {n: s["inferred_type"] for n, s in stats.items()} == {
        "sample": "text", "origin": "category", "remark": "text", "day": "date", "ok": "boolean",
        "fat": "number",
    }  # fmt: skip
    assert stats["sample"] == {
        "name": "sample", "inferred_type": "text", "n_missing": 0, "pct_missing": 0.0,
        "n_unique": 4, "min": None, "max": None, "duplicate_count": 1,
        "problems": ["duplicate_ids"],
    }  # fmt: skip
    assert stats["fat"] == {
        "name": "fat", "inferred_type": "number", "n_missing": 1, "pct_missing": 20.0,
        "n_unique": 3, "min": -2.0, "max": 4.0, "duplicate_count": 1, "problems": [],
    }  # fmt: skip
    assert (stats["origin"]["n_missing"], stats["origin"]["n_unique"]) == (1, 2)


def test_import_options_reach_the_reader(engine: Engine) -> None:
    book = openpyxl.Workbook()
    book.create_sheet("Lab").append(["sample", "fat"])
    book["Lab"].append(["a", 1.5])
    path = engine.folder.parent / "b.xlsx"
    book.save(path)
    body = engine.inspect(str(path), sheet="Lab")
    assert (body["sheet"], body["sheets"], body["encoding"]) == ("Lab", ["Sheet", "Lab"], None)

    text = engine.file("t\nx|s1|s2\n1100|0,1|0,2\n1102|0,3|0,4\n", "c.txt")
    body = engine.inspect(
        text, delimiter="|", decimal=",", encoding="utf-8", header_row=2, orientation="columns"
    )
    assert (body["delimiter"], body["decimal"], body["orientation"]) == ("|", ",", "columns")
    assert body["preview_rows"] == [["s1", "0.1", "0.3"], ["s2", "0.2", "0.4"]]

    a = engine.file("sample,900,902\n01,1,2\n02,3,4\n", "a.csv")
    b = engine.file("code,fat\n1,1.5\n2,2.5\n", "b.csv")
    failed = engine.call("POST", f"{engine.url}/imports", paths=[a, b], combine="join")
    # "code" is all numbers, so the file has no suggested ID column
    assert (failed.status_code, failed.json()["code"]) == (422, "REQUEST_INVALID")
    b = engine.file("sample,fat\n1,1.5\n2,2.5\n", "b.csv")
    failed = engine.call("POST", f"{engine.url}/imports", paths=[a, b], combine="join")
    assert failed.json()["code"] == "IMPORT_FILE_INVALID"
    assert failed.json()["params"] == {"reason": "no_id_match", "leading_zero_matches": 2}
    body = engine.inspect(a, b, combine="join", join_column="sample", normalize_numeric_ids=True)
    assert body["columns"] == ["sample", "fat", "900", "902"]


@pytest.mark.parametrize(
    "options",
    [
        {"sheet": "Nope"},
        {"encoding": "no-such-codec"},
        {"delimiter": "ab"},
        {"delimiter": "\n"},
        {"delimiter": '"'},
        {"header_row": 0},
        {"decimal": ";"},
        {"orientation": "diagonal"},
        {"combine": "blend"},
    ],
)
def test_bad_import_options_are_refused(engine: Engine, options: dict[str, Any]) -> None:
    response = engine.call("POST", f"{engine.url}/imports", paths=[engine.file(CSV)], **options)
    assert (response.status_code, response.json()["code"]) == (422, "REQUEST_INVALID")


# background import jobs


def _start_job(engine: Engine, **body: Any) -> dict[str, Any]:
    response = engine.call("POST", f"{engine.url}/imports/jobs", **body)
    assert response.status_code == 202, response.text
    ImportJobStatus.model_validate_json(response.content, strict=True)
    return dict(response.json())


def test_an_import_job_reads_in_the_background_and_can_be_committed(
    engine: Engine, reader: Gate
) -> None:
    started = _start_job(engine, paths=[engine.file(CSV)])
    import_id = started["import_id"]
    assert started == {"import_id": import_id, "status": "reading", "done": 0, "total": 2,
                       "elapsed_s": started["elapsed_s"], "preview": None, "error": None}  # fmt: skip
    assert reader.entered.wait(5)
    first = engine.job(import_id)
    time.sleep(0.02)
    assert engine.job(import_id)["elapsed_s"] > first["elapsed_s"] >= 0
    assert engine.commit(import_id).json()["code"] == "IMPORT_NOT_FOUND"  # not read yet

    reader.release.set()
    done = engine.finished_job(import_id)
    assert (done["status"], done["done"], done["total"], done["error"]) == ("done", 2, 2, None)
    assert done["preview"]["import_id"] == import_id
    assert done["preview"] == {**engine.inspect(engine.file(CSV)), "import_id": import_id}
    assert engine.job(import_id)["elapsed_s"] == done["elapsed_s"]  # the clock stopped
    assert engine.commit(import_id, ranges=RANGES).status_code == 201


@pytest.mark.parametrize(
    ("text", "options", "code"),
    [
        ("", {}, "IMPORT_FILE_INVALID"),
        (CSV, {"encoding": "no-such-codec"}, "REQUEST_INVALID"),
        (None, {}, "REQUEST_INVALID"),
    ],
)
def test_a_job_that_cannot_read_its_file_fails_with_the_problem(
    engine: Engine, text: str | None, options: dict[str, Any], code: str
) -> None:
    path = str(engine.folder.parent / "none.csv") if text is None else engine.file(text)
    failed = engine.finished_job(_start_job(engine, paths=[path], **options)["import_id"])
    assert (failed["status"], failed["preview"]) == ("failed", None)
    direct = engine.call("POST", f"{engine.url}/imports", paths=[path], **options).json()
    assert failed["error"] == direct  # the same problem as the blocking route
    assert failed["error"]["code"] == code


def test_a_cancelled_job_ends_at_once(engine: Engine, reader: Gate) -> None:
    import_id = _start_job(engine, paths=[engine.file(CSV)])["import_id"]
    assert reader.entered.wait(5)
    url = f"{engine.url}/imports/jobs/{import_id}"
    assert engine.call("DELETE", url).status_code == 204
    assert engine.finished_job(import_id)["status"] == "cancelled"  # the reader is still stuck
    assert engine.call("DELETE", url).status_code == 204
    reader.release.set()
    time.sleep(0.05)
    assert engine.job(import_id)["status"] == "cancelled"
    assert engine.commit(import_id).json()["code"] == "IMPORT_NOT_FOUND"


def test_deleting_a_finished_job_drops_its_table(engine: Engine) -> None:
    import_id = _start_job(engine, paths=[engine.file(CSV)])["import_id"]
    engine.finished_job(import_id)
    assert engine.call("DELETE", f"{engine.url}/imports/jobs/{import_id}").status_code == 204
    status = engine.job(import_id)
    assert (status["status"], status["preview"]) == ("cancelled", None)
    assert engine.commit(import_id).json()["code"] == "IMPORT_NOT_FOUND"


def test_unknown_jobs_and_jobs_of_a_closed_project_are_not_found(
    engine: Engine, reader: Gate
) -> None:
    import_id = _start_job(engine, paths=[engine.file(CSV)])["import_id"]
    assert reader.entered.wait(5)
    assert engine.call("POST", f"{engine.url}/close").status_code == 204
    engine.call("POST", "/projects/open", path=str(engine.folder))
    reader.release.set()
    for method in ("GET", "DELETE"):
        for found in (import_id, "imp_0"):
            response = engine.call(method, f"{engine.url}/imports/jobs/{found}")
            assert (response.status_code, response.json()["code"]) == (404, "IMPORT_NOT_FOUND")


# commit: named ranges, factors and info


def test_overlapping_ranges_become_outputs_of_one_dataset(engine: Engine) -> None:
    info = engine.dataset(ranges=RANGES)
    assert (info["n_variables"], info["signal_unit"]) == (4, "arbitrary")
    assert info["axis"] == {"unit": "index", "min": 900.0, "max": 906.0, "step": 2.0}
    assert info["outputs"] == [
        {"port_id": "low", "name": "Low", "n_variables": 4,
         "axis": {"unit": "index", "min": 900.0, "max": 906.0, "step": 2.0}},
        {"port_id": "high", "name": "High", "n_variables": 4,
         "axis": {"unit": "index", "min": 904.0, "max": 910.0, "step": 2.0}},
    ]  # fmt: skip
    assert engine.ok(DatasetInfo, "GET", f"/datasets/{info['dataset_id']}") == info

    outputs = load_dataset_outputs(engine.folder, info["dataset_id"])
    assert list(outputs) == ["low", "high"]
    low, high = outputs["low"], outputs["high"]
    X = np.array([[float(v) for v in row[5:]] for row in ROWS])
    np.testing.assert_array_equal(low.X, X[:, :4])
    np.testing.assert_array_equal(high.X, X[:, 2:])
    np.testing.assert_array_equal(load_dataset(engine.folder, info["dataset_id"]).X, low.X)
    assert low.source_id == high.source_id == info["dataset_id"]
    for name in ("sample_ids", "group_ids", "y_columns", "classes"):
        assert getattr(low, name) == getattr(high, name)
    np.testing.assert_array_equal(low.row_index, high.row_index)
    np.testing.assert_array_equal(low.y, high.y)  # pyright: ignore[reportArgumentType]
    assert not list(engine.folder.rglob("*.pkl"))


def test_one_range_and_spectral_columns_give_the_same_single_output(engine: Engine) -> None:
    whole = {"from": "900", "to": "910"}
    plain = engine.dataset(spectral_columns=whole)
    named = engine.dataset(ranges=[{"name": "NIR 900", **whole, "role": "features"}])
    assert [o["port_id"] for o in (*plain["outputs"], *named["outputs"])] == ["spectra", "spectra"]
    assert named["outputs"][0]["name"] == "NIR 900"
    assert named["result_key"] == plain["result_key"]
    assert list(load_dataset_outputs(engine.folder, plain["dataset_id"])) == ["spectra"]
    two = engine.dataset(ranges=RANGES)
    first = engine.dataset(spectral_columns={"from": "900", "to": "906"})
    assert two["result_key"] != first["result_key"]  # the extra range is part of the content


def test_port_ids_are_unique_snake_case_names(engine: Engine) -> None:
    names = ["Vùng 1", "vung-1", "1100-2498", "近赤外", "Train", "test", "Spectra"]
    ranges = [{"name": name, "from": "900", "to": "904"} for name in names]
    info = engine.dataset(ranges=ranges)
    assert [o["name"] for o in info["outputs"]] == names
    # "train" and "test" name row subsets for the leakage rules; "spectra" is the first range
    assert [o["port_id"] for o in info["outputs"]] == [
        "vung_1", "vung_1_2", "range_1100_2498", "range_4", "range_train", "range_test",
        "range_spectra",
    ]  # fmt: skip


def test_factors_and_info_are_metadata(engine: Engine) -> None:
    info = engine.dataset(ranges=RANGES, metadata=["origin"], factors=["origin"], info=["remark"])
    assert info["metadata_columns"] == ["origin", "remark"]
    assert (info["factor_columns"], info["info_columns"]) == (["origin"], ["remark"])
    metadata = load_dataset(engine.folder, info["dataset_id"]).metadata
    assert metadata is not None
    assert metadata["remark"][1] == "note 1"


@pytest.mark.parametrize(
    "roles",
    [
        {},  # neither ranges nor spectral_columns
        {"ranges": []},
        {"ranges": [{"name": "R", "from": "900", "to": "77"}]},
        {"ranges": [{"name": "R", "from": "906", "to": "900"}]},
        {"ranges": [{"name": "R", "from": "remark", "to": "900"}]},
        {"ranges": [{"name": "", "from": "900", "to": "902"}]},
        {"ranges": [{"name": "R", "from": "900", "to": "902", "role": "target"}]},
        {"ranges": [{"name": "R", "from": "octane", "to": "902"}]},  # octane is Y
        {"ranges": RANGES, "factors": ["nope"]},
        {"ranges": RANGES, "info": ["octane"]},  # Y and Info
        {"ranges": RANGES, "factors": ["904"]},  # in two ranges, but also a factor
        {"ranges": RANGES, "metadata": ["origin", "origin"]},
    ],
)
def test_bad_ranges_and_roles_are_refused(engine: Engine, roles: dict[str, Any]) -> None:
    import_id = engine.inspect(engine.file(CSV))["import_id"]
    response = engine.commit(import_id, **roles)
    assert (response.status_code, response.json()["code"]) == (422, "REQUEST_INVALID")
    assert engine.commit(import_id, ranges=RANGES).status_code == 201


def test_a_metadata_merge_keeps_every_range(engine: Engine) -> None:
    info = engine.dataset(ranges=RANGES, factors=["origin"])
    url = f"/datasets/{info['dataset_id']}/metadata"
    table = engine.file("sample,farm\n001,F1\n2,F2\n3,F3\n", "farm.csv")
    merged = engine.ok(MergedDataset, "POST", url, paths=[table], name="M")
    assert (merged["merge"]["matched"], merged["merge"]["leading_zero_matches"]) == (1, 2)
    zeros = engine.ok(MergedDataset, "POST", url, paths=[table], name="M",
                      options={"normalize_numeric_ids": True})  # fmt: skip
    assert (zeros["merge"]["matched"], zeros["merge"]["leading_zero_matches"]) == (3, 0)
    assert zeros["outputs"] == info["outputs"]
    assert zeros["factor_columns"] == ["origin"]
    before = load_dataset_outputs(engine.folder, info["dataset_id"])
    after = load_dataset_outputs(engine.folder, zeros["dataset_id"])
    np.testing.assert_array_equal(after["high"].X, before["high"].X)
    assert after["high"].metadata is not None
    assert after["high"].metadata["farm"][:3].tolist() == ["F1", "F2", "F3"]


def test_a_dataset_of_an_older_version_has_one_output(engine: Engine) -> None:
    info = engine.dataset(spectral_columns={"from": "900", "to": "910"})
    state = engine.folder / "data" / info["dataset_id"] / "state.json"
    doc = json.loads(state.read_text(encoding="utf-8"))
    for key in ("outputs", "factor_columns", "info_columns"):
        del doc["values"][key]
    state.write_text(json.dumps(doc), encoding="utf-8")
    assert engine.ok(DatasetInfo, "GET", f"/datasets/{info['dataset_id']}") == info
    assert list(load_dataset_outputs(engine.folder, info["dataset_id"])) == ["spectra"]


# graph rules, compiler and leakage


def _node(node_id: str, block_id: str, **params: Any) -> dict[str, Any]:
    return {"node_id": f"nd_{node_id}", "block_id": block_id, "params": params, "label": None,
            "block_version": REGISTRY.meta(block_id).version, "position": {"x": 0, "y": 0}}  # fmt: skip


def _edges(*wires: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for i, wire in enumerate(wires):
        (a, ap), (b, bp) = (side.strip().split(".") for side in wire.split("->"))
        out.append({"edge_id": f"eg_{i}", "from_node": f"nd_{a}", "from_port": ap, "to_node": f"nd_{b}", "to_port": bp})  # fmt: skip
    return out


def _data(node_id: str = "d", ports: str = "low,high", dataset_id: str = "ds_1") -> dict[str, Any]:
    return _node(node_id, "data.dataset", dataset_id=dataset_id, output_ports=ports)


def _doc(nodes: list[dict[str, Any]], *wires: str) -> dict[str, Any]:
    return {"nodes": nodes, "edges": _edges(*wires)}


def _found(doc: dict[str, Any]) -> list[tuple[str, str | None, str | None]]:
    return [(i.code, i.node_id, i.port_id) for i in compile_pipeline(doc, REGISTRY).issues]


def test_named_outputs_validate_and_compile() -> None:
    nodes = [_data(), _node("a", "preprocess.snv"), _node("b", "preprocess.snv")]
    doc = _doc(nodes, "d.low -> a.spectra", "d.high -> b.spectra")
    assert Pipeline(doc).validate() == []
    tasks = {t.node_id: t for t in compile_pipeline(doc, REGISTRY).tasks}
    assert [(i.task_id, i.output) for n in "ab" for i in tasks[f"nd_{n}"].inputs] == [
        ("nd_d:run", "low"), ("nd_d:run", "high")]  # fmt: skip
    # named ports replace ``spectra``
    [issue] = validate_graph(_doc(nodes, "d.spectra -> a.spectra", "d.high -> b.spectra"), REGISTRY)[:1]  # fmt: skip
    assert (issue.code, issue.node_id, issue.port_id) == (PIPELINE_PORT_UNKNOWN, "nd_d", "spectra")


@pytest.mark.parametrize("ports", ["Low", "low,low", "low,test", 3])
def test_bad_output_ports_are_one_issue(ports: Any) -> None:
    doc = _doc([_data(ports=ports), _node("a", "preprocess.snv")], "d.low -> a.spectra")
    issues = [i.code for i in Pipeline(doc).validate() if i.node_id == "nd_d"]
    assert issues == ["BLOCK_PARAM_INVALID"]


_CV = [_node("k", "validate.kfold", k=3), _node("p", "model.pls", n_components=2),
       _node("cv", "validate.cv")]  # fmt: skip
_CV_WIRES = ("k.folds -> cv.folds", "p.model -> cv.model")
_LEAK = [(PIPELINE_LEAKAGE, "nd_m", "reference")]


def test_a_second_output_of_the_data_node_leaks_like_the_first() -> None:
    split, msc = _node("s", "split.random"), _node("m", "preprocess.msc")
    # hold-out: the other range of the unsplit dataset holds the test rows
    doc = _doc([_data(), split, msc], "d.low -> s.spectra", "s.train -> m.spectra",
               "d.high -> m.reference")  # fmt: skip
    assert _found(doc) == _LEAK
    # cross-validation: ... and every fold's validation rows
    wires = ("d.low -> k.spectra", "d.low -> m.spectra", "m.spectra -> p.spectra", *_CV_WIRES)
    assert _found(_doc([_data(), msc, *_CV], *wires)) == []
    assert _found(_doc([_data(), msc, *_CV], *wires, "d.high -> m.reference")) == _LEAK
    # each range split on its own: not the same training rows
    twice = _doc([_data(), split, _node("t", "split.random", seed=1), msc], "d.low -> s.spectra",
                 "d.high -> t.spectra", "s.train -> m.spectra", "t.train -> m.reference")  # fmt: skip
    assert _found(twice) == _LEAK


def test_two_data_nodes_with_other_ports_of_one_dataset_are_one_source() -> None:
    nodes = [_data(ports="low"), _data("e", "high"), _node("s", "split.random"),
             _node("m", "preprocess.msc")]  # fmt: skip
    wires = ("d.low -> s.spectra", "s.train -> m.spectra", "e.high -> m.reference")
    assert _found(_doc(nodes, *wires)) == _LEAK
    nodes[1] = _data("e", "high", "ds_2")  # another dataset is never leaky
    assert _found(_doc(nodes, *wires)) == []


def test_a_model_tested_on_another_range_of_its_training_rows_leaks() -> None:
    nodes = [_data(), _node("p", "model.pls", n_components=2), _node("t", "validate.test_set")]
    doc = _doc(nodes, "d.low -> p.spectra", "p.model -> t.model", "d.high -> t.spectra")
    assert _found(doc) == [(PIPELINE_LEAKAGE, "nd_t", "model")]


# runs and results


def _two_models(dataset_id: str, ports: str = "low,high") -> dict[str, Any]:
    """PLS on SNV spectra of ``low`` in cross-validation, and SNV of ``high``."""
    return _doc(
        [_data(ports=ports, dataset_id=dataset_id), _node("a", "preprocess.snv"),
         _node("b", "preprocess.snv"), *_CV],
        "d.low -> a.spectra", "d.high -> b.spectra", "a.spectra -> p.spectra",
        "d.low -> k.spectra", *_CV_WIRES,
    )  # fmt: skip


def test_a_run_serves_every_output_of_the_data_node(engine: Engine) -> None:
    info = engine.dataset(ranges=RANGES)
    doc = engine.pipeline(**_two_models(info["dataset_id"]))
    assert engine.validate(doc)["issues"] == []
    assert engine.run(doc)["status"] == "succeeded"

    found = engine.outputs(doc, "d")
    assert found["state"] == "done"
    assert [(o["port_id"], o["port_type"]) for o in found["outputs"]] == [
        ("low", "Spectra"), ("high", "Spectra")]  # fmt: skip
    keys = [o["result_key"] for o in found["outputs"]]
    assert len({*keys, info["result_key"]}) == 3
    assert [o["summary"]["axis"]["min"] for o in found["outputs"]] == [900.0, 904.0]
    summary = engine.ok(ResultSummary, "GET", f"/results/{keys[1]}")
    assert summary["content"]["axis"] == {"unit": "index", "min": 904.0, "max": 910.0}
    for tail in ("data", "preview"):
        assert engine.call("GET", f"{engine.url}/results/{keys[1]}/{tail}").status_code == 200
    # an export of the result key writes that range, not the first one
    out = engine.folder.parent / "high.csv"
    engine.call("POST", f"{engine.url}/exports", kind="data", format="csv", output_path=str(out),
                options={"result_key": keys[1]})  # fmt: skip
    for _ in range(500):
        if out.exists() and out.read_text(encoding="utf-8").count("\n") > N:
            break
        time.sleep(0.01)
    header = out.read_text(encoding="utf-8-sig").splitlines()[0]
    assert "910" in header
    assert "900" not in header

    for node_id in "abp":  # what depends on the data node is current too
        assert engine.outputs(doc, node_id)["state"] == "done"
    assert engine.validate(doc)["stale_nodes"] == []
    assert engine.run(doc)["status"] == "succeeded"
    assert engine.outputs(doc, "d") == found


def test_a_changed_port_list_makes_the_node_stale(engine: Engine) -> None:
    info = engine.dataset(ranges=RANGES)
    nodes = [_data(dataset_id=info["dataset_id"]), _node("a", "preprocess.snv")]
    doc = engine.pipeline(nodes, _edges("d.low -> a.spectra"))
    engine.run(doc)

    def put(ports: str, port: str) -> dict[str, Any]:
        changed = {**doc, "nodes": [_data(ports=ports, dataset_id=info["dataset_id"]), nodes[1]],
                   "edges": _edges(f"d.{port} -> a.spectra")}  # fmt: skip
        url = f"/api/v1{engine.url}/pipelines/{doc['pipeline_id']}"
        response = engine.client.put(url, json=changed, headers={"If-Match": str(doc["revision"])})
        return dict(response.json())

    doc = put("", "spectra")
    found = engine.outputs(doc, "d")
    assert (found["state"], [o["port_id"] for o in found["outputs"]]) == ("stale", ["low", "high"])
    engine.run(doc)  # without ``output_ports`` the node gives the first range as ``spectra``
    found = engine.outputs(doc, "d")
    assert [(o["port_id"], o["result_key"]) for o in found["outputs"]] == [
        ("spectra", info["result_key"])]  # fmt: skip
    assert found["outputs"][0]["summary"]["shape"] == [N, 4]


def test_a_port_the_dataset_does_not_have_is_refused(engine: Engine) -> None:
    dataset_id = engine.dataset(ranges=RANGES)["dataset_id"]
    nodes = [_data(ports="low,raman", dataset_id=dataset_id), _node("a", "preprocess.snv")]
    doc = engine.pipeline(nodes, _edges("d.raman -> a.spectra"))
    checked = engine.validate(doc)
    assert (checked["valid"], checked["leakage_safe"]) == (False, False)
    [issue] = checked["issues"]
    assert (issue["code"], issue["node_id"], issue["port_id"]) == (
        PIPELINE_PORT_UNKNOWN, "nd_d", "raman")  # fmt: skip
    refused = engine.start(doc)
    assert (refused.status_code, refused.json()["code"]) == (422, "RUN_PIPELINE_INVALID")
    assert refused.json()["issues"] == [issue]


def test_the_leakage_rules_guard_the_routes(engine: Engine) -> None:
    dataset_id = engine.dataset(ranges=RANGES)["dataset_id"]
    nodes = [_data(dataset_id=dataset_id), _node("s", "split.random"), _node("m", "preprocess.msc")]
    wires = ("d.low -> s.spectra", "s.train -> m.spectra", "d.high -> m.reference")
    doc = engine.pipeline(nodes, _edges(*wires))
    checked = engine.validate(doc)
    assert (checked["valid"], checked["leakage_safe"]) == (False, False)
    assert engine.start(doc).json()["issues"][0]["code"] == PIPELINE_LEAKAGE


# the Python API


def _outputs(engine: Engine) -> dict[str, SpectralDataset]:
    return load_dataset_outputs(engine.folder, engine.dataset(ranges=RANGES)["dataset_id"])


def test_pipeline_run_takes_the_outputs_by_port(engine: Engine, tmp_path: Path) -> None:
    outputs = _outputs(engine)
    doc = _two_models("ds_1")
    run = Pipeline(doc).run({"ds_1": outputs}, executor=_Threads(2, tmp_path))
    assert run.status == "succeeded"
    b = run.output("nd_b", "spectra")
    assert isinstance(b, SpectralDataset)
    np.testing.assert_array_equal(b.axis.values, [904.0, 906.0, 908.0, 910.0])


def test_pipeline_run_refuses_outputs_that_do_not_fit(engine: Engine, tmp_path: Path) -> None:
    outputs = _outputs(engine)
    pipeline, pool = Pipeline(_two_models("ds_1")), _Threads(1, tmp_path)
    for data in (
        outputs["low"],  # one dataset for two ports
        {"low": outputs["low"]},  # no "high"
        {**outputs, "high": outputs["high"].subset(np.arange(5))},  # other rows
    ):
        with pytest.raises(DataMismatch):
            pipeline.run({"ds_1": data}, executor=pool)
