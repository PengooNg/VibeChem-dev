# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/runners/test_events.py
"""``run_pipeline(emit=, cancel=, reuse=)`` and ``runners.events`` (T4.02b): node states
of the user's nodes over all stages, cumulative progress, final ``idle``/``stale`` (R58 a),
warnings in the node log (R60 b)."""

from __future__ import annotations

import threading
import warnings
from pathlib import Path
from typing import Any

from vibechem_core.block import Block, port
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, VibeChemWarning
from vibechem_core.registry import Registry
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.runners import PipelineRun, run_pipeline
from vibechem_engine.runners.events import log_node

from .test_runners import REGISTRY, ThreadExecutor, gasoline, pipeline  # noqa: F401  # pyright: ignore[reportUnusedImport]  (fixture)

KEY = "res_" + "a" * 64


class Warn(Block):
    """Passes spectra through and warns (a coded block warning)."""

    block_id = "test.warn"
    version = "1.0.0"
    icon = "glyph-dummy"
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)

    def apply(self, *, spectra: SpectralDataset, params: Any) -> SpectralDataset:  # noqa: ARG002
        warnings.warn(VibeChemWarning("BLOCK_CONSTANT_COLUMNS", {"columns": [0]}), stacklevel=2)
        return spectra


class Fail(Warn):
    block_id = "test.fail"

    def apply(self, *, spectra: SpectralDataset, params: Any) -> SpectralDataset:  # noqa: ARG002
        raise BlockInputError("BLOCK_INPUT_ROWS_MISMATCH", {"port_id": "spectra"})


TEST_REGISTRY = Registry()
for _block in (*REGISTRY, Warn, Fail):
    TEST_REGISTRY.register(_block)


def run(
    doc: dict[str, Any], data: SpectralDataset, **kwargs: Any
) -> tuple[PipelineRun, list[tuple[str, dict[str, Any]]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    lock = threading.Lock()

    def emit(kind: str, event: dict[str, Any]) -> None:
        with lock:  # the scheduler emits from its thread, runners from theirs
            events.append((kind, event))

    out = run_pipeline(
        compile_pipeline(doc, TEST_REGISTRY), doc, TEST_REGISTRY, {"src": {"spectra": data}},
        ThreadExecutor(), root_seed=7, emit=emit, **kwargs,
    )  # fmt: skip
    return out, events


def states(events: list[tuple[str, dict[str, Any]]]) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {}
    for kind, data in events:
        if kind == "node.state":
            found.setdefault(data["node_id"], []).append(data["state"])
    return found


def test_a_cv_run_sends_states_of_its_own_nodes_and_cumulative_progress(
    gasoline: SpectralDataset,  # noqa: F811
) -> None:
    out, events = run(pipeline("validate.kfold", {"k": 4}, pre="preprocess.snv"), gasoline)
    assert out.status == "succeeded"
    found = states(events)
    assert set(found) == {"src", "folds", "pls", "cv", "pre"}  # no generated or fold node ids
    assert found["src"] == ["done"]
    assert found["cv"] == ["queued", "running", "done"]
    # the re-fitted nodes run again for their folds
    assert found["pls"] == ["queued", "running", "done", "running", "done"]
    assert all(s[-1] == "done" for s in found.values())
    progress = [d for k, d in events if k == "run.progress"]
    done = [d["done_tasks"] for d in progress]
    assert done == sorted(done)
    assert done[-1] == progress[-1]["total_tasks"]
    assert progress[-1]["total_tasks"] > len(compile_pipeline(pipeline("validate.kfold", {"k": 4}, pre="preprocess.snv"), TEST_REGISTRY).tasks)  # fmt: skip


def test_a_cancelled_run_leaves_no_queued_or_running_node(gasoline: SpectralDataset) -> None:  # noqa: F811
    cancel = threading.Event()
    cancel.set()  # before the first job: nothing runs
    out, events = run(pipeline("validate.kfold", {"k": 4}, pre=None), gasoline, cancel=cancel)
    assert out.status == "cancelled"
    final = {n: s[-1] for n, s in states(events).items()}
    assert final == {"src": "done", "folds": "idle", "pls": "idle", "cv": "idle"}


def test_cancel_between_stages_stops_before_the_validation_node(
    gasoline: SpectralDataset,  # noqa: F811
) -> None:
    cancel = threading.Event()
    sent: list[tuple[str, dict[str, Any]]] = []

    def emit(kind: str, event: dict[str, Any]) -> None:
        sent.append((kind, event))
        if kind == "node.state" and event == {"node_id": "pls", "state": "done"}:
            cancel.set()  # stage 1 finished its fit; folds are next

    doc = pipeline("validate.kfold", {"k": 4}, pre=None)
    out = run_pipeline(
        compile_pipeline(doc, TEST_REGISTRY), doc, TEST_REGISTRY, {"src": {"spectra": gasoline}},
        ThreadExecutor(), root_seed=7, emit=emit, cancel=cancel,
    )  # fmt: skip
    assert out.status == "cancelled"
    final = {n: s[-1] for n, s in states(sent).items()}
    assert final["cv"] == "idle"
    assert "running" not in states(sent)["cv"]


def test_a_failed_node_is_error_and_its_dependants_stale(gasoline: SpectralDataset) -> None:  # noqa: F811
    out, events = run(pipeline("validate.kfold", {"k": 4}, pre="test.fail"), gasoline)
    assert out.status == "failed"
    final = {n: s[-1] for n, s in states(events).items()}
    assert final == {"src": "done", "folds": "done", "pre": "error", "pls": "stale", "cv": "stale"}
    error = next(d for k, d in events if k == "node.state" and d["state"] == "error")
    assert error["code"] == "BLOCK_INPUT_ROWS_MISMATCH"
    assert error["node_id"] == "pre"


def test_fold_task_warnings_reach_the_validation_node_log_once(
    gasoline: SpectralDataset,  # noqa: F811
) -> None:
    out, events = run(pipeline("validate.kfold", {"k": 4}, pre="test.warn"), gasoline)
    assert out.status == "succeeded"
    logs = [d for k, d in events if k == "log"]
    assert [(d["node_id"], d["code"]) for d in logs] == [
        ("cv", "BLOCK_CONSTANT_COLUMNS"),  # the 4 fold tasks of pre, once
        ("pre", "BLOCK_CONSTANT_COLUMNS"),  # its top-level task (pipeline node order)
    ]
    assert logs[1]["level"] == "warning"
    assert logs[1]["block_id"] == "test.warn"
    assert logs[1]["message_key"] == "warnings.block.constant_columns"
    assert logs[1]["params"] == {"columns": [0]}


def test_a_cached_run_sends_done_without_running_and_reuse_false_runs_again(
    gasoline: SpectralDataset,  # noqa: F811
    tmp_path: Path,
) -> None:
    cache = ResultCache(tmp_path, 10**9)
    doc = pipeline("validate.kfold", {"k": 4}, pre=None)
    keyed: dict[str, Any] = {"cache": cache, "source_keys": {"src": {"spectra": KEY}}}
    run(doc, gasoline, **keyed)
    again, events = run(doc, gasoline, **keyed)
    assert again.cached
    assert all(s == ["queued", "done"] for n, s in states(events).items() if n != "src")
    assert not [k for k, _ in events if k == "run.progress"]  # no job was submitted
    full, _ = run(doc, gasoline, reuse=False, **keyed)
    assert full.status == "succeeded"
    assert not full.cached


def test_log_node_maps_fold_tasks_to_their_validation_node() -> None:
    assert log_node("pls:fit@cv/f0r0") == "cv"
    assert log_node("src:select@cv/f1r0/train") == "cv"
    assert log_node("pls:apply") == "pls"
