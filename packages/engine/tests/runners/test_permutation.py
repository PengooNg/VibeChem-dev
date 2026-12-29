# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/runners/test_permutation.py
"""Engine runner tests for ``validate.permutation`` (T6.05b, METHODS.md#permutation-test)."""

from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.blocks import default_registry
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.errors import VibeChemWarning
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import PIPELINE_LEAKAGE, compile_pipeline
from vibechem_engine.executor import ProcessExecutor, default_workers
from vibechem_engine.pipeline import Pipeline
from vibechem_engine.runners import run_pipeline

from .test_runners import ThreadExecutor

REGISTRY = default_registry()
KEY = "res_" + "b" * 64


def _gasoline_dataset(n: int = 40) -> SpectralDataset:
    raw = load_reference_dataset("gasoline_nir")
    X = raw.spectra[:n]
    y = raw.target.astype(np.float64)[:n, None]
    return SpectralDataset(
        X,
        Axis(raw.axis, "nm"),
        signal_unit="absorbance",
        sample_ids=[f"g{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64),
        source_id="ds_gas",
        y=y,
        y_columns=["octane"],
        y_units=["RON"],
    )


def _random_y_dataset(n: int = 30, p: int = 12, seed: int = 2026) -> SpectralDataset:
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, p))
    y = rng.normal(size=(n, 1))
    return SpectralDataset(
        X,
        Axis(np.linspace(1000.0, 1000.0 + p - 1, p), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"r{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64),
        source_id="ds_rand",
        y=y,
        y_columns=["noise"],
        y_units=["a.u."],
    )


def _pls2_dataset(n: int = 30, p: int = 10, seed: int = 55) -> SpectralDataset:
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, p))
    y1 = 2.0 * X[:, 0] - 1.5 * X[:, 1] + rng.normal(scale=0.1, size=n)
    y2 = -1.0 * X[:, 1] + 2.5 * X[:, 2] + rng.normal(scale=0.1, size=n)
    return SpectralDataset(
        X,
        Axis(np.linspace(1000.0, 1000.0 + p - 1, p), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"m{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64),
        source_id="ds_pls2",
        y=np.column_stack([y1, y2]),
        y_columns=["y1", "y2"],
        y_units=["%", "%"],
    )


def _classification_dataset(n: int = 30, p: int = 8, seed: int = 9) -> SpectralDataset:
    rng = np.random.default_rng(seed)
    half = n // 2
    X = np.vstack(
        [
            rng.normal(loc=-1.5, scale=0.4, size=(half, p)),
            rng.normal(loc=1.5, scale=0.4, size=(n - half, p)),
        ]
    )
    return SpectralDataset(
        X,
        Axis(np.linspace(900.0, 900.0 + p - 1, p), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"c{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64),
        source_id="ds_cls",
        classes=["A"] * half + ["B"] * (n - half),
        class_column="cls",
    )


def _perm_pipeline(
    *,
    n_permutations: int = 19,
    seed: int = 0,
    model_block: str = "model.pls",
    model_params: dict[str, Any] | None = None,
    folds_block: str = "validate.contiguous_blocks",
    folds_params: dict[str, Any] | None = None,
    pre_block: str | None = None,
) -> dict[str, Any]:
    nodes: list[dict[str, Any]] = [
        {"node_id": "src", "block_id": "data.dataset", "params": {"dataset_id": "ds_1"}},
        {"node_id": "folds", "block_id": folds_block, "params": folds_params or {"k": 5}},
        {
            "node_id": "mdl",
            "block_id": model_block,
            "params": model_params or {"n_components": 4, "n_components_mode": "fixed"},
        },
        {
            "node_id": "perm",
            "block_id": "validate.permutation",
            "params": {"n_permutations": n_permutations, "seed": seed},
        },
    ]
    edges: list[dict[str, Any]] = [
        {
            "edge_id": "e_f",
            "from_node": "src",
            "from_port": "spectra",
            "to_node": "folds",
            "to_port": "spectra",
        },
        {
            "edge_id": "e_pm",
            "from_node": "mdl",
            "from_port": "model",
            "to_node": "perm",
            "to_port": "model",
        },
        {
            "edge_id": "e_pf",
            "from_node": "folds",
            "from_port": "folds",
            "to_node": "perm",
            "to_port": "folds",
        },
    ]
    if pre_block is not None:
        nodes.append({"node_id": "pre", "block_id": pre_block, "params": {}})
        edges += [
            {
                "edge_id": "e_sp",
                "from_node": "src",
                "from_port": "spectra",
                "to_node": "pre",
                "to_port": "spectra",
            },
            {
                "edge_id": "e_pm2",
                "from_node": "pre",
                "from_port": "spectra",
                "to_node": "mdl",
                "to_port": "spectra",
            },
        ]
    else:
        edges.append(
            {
                "edge_id": "e_sm",
                "from_node": "src",
                "from_port": "spectra",
                "to_node": "mdl",
                "to_port": "spectra",
            }
        )
    return {"nodes": nodes, "edges": edges}


def test_real_relation_gives_minimum_p_value_and_random_y_is_not_significant() -> None:
    """Done when: real relation -> p_value at minimum 1/(B+1); random Y -> not significant."""
    b = 19
    doc = _perm_pipeline(n_permutations=b, seed=42)
    compiled = compile_pipeline(doc, REGISTRY)

    real_run = run_pipeline(
        compiled,
        doc,
        REGISTRY,
        {"src": {"spectra": _gasoline_dataset()}},
        ThreadExecutor(),
        root_seed=11,
    )
    assert real_run.status == "succeeded"
    real_res = cast(Results, real_run.output("perm", "results"))
    assert real_res.kind == "permutation"
    assert real_res.metrics["p_value"] == pytest.approx(1.0 / (b + 1), abs=1e-12)
    assert real_res.metrics["p_value_train"] == pytest.approx(1.0 / (b + 1), abs=1e-12)
    assert real_res.metrics["score_cv"] > 0.9
    assert real_res.metrics["intercept_cv"] < real_res.metrics["score_cv"]
    assert len(real_res.details["correlations"]) == b + 1
    assert real_res.details["correlations"][0] == 1.0

    rand_run = run_pipeline(
        compiled,
        doc,
        REGISTRY,
        {"src": {"spectra": _random_y_dataset()}},
        ThreadExecutor(),
        root_seed=11,
    )
    assert rand_run.status == "succeeded"
    rand_res = cast(Results, rand_run.output("perm", "results"))
    assert rand_res.metrics["p_value"] > 0.05


@pytest.mark.parametrize("in_validation", [False, True])
def test_triplicates_do_not_make_a_random_y_significant(in_validation: bool) -> None:
    """R143 a: with nothing to find, ``p_value_train`` was at most 0.05 in nearly every run."""
    doc = _perm_pipeline(
        n_permutations=19,
        folds_block="validate.group_kfold",
        model_params={"n_components": 2, "n_components_mode": "fixed"},
    )
    if in_validation:
        folds = {"type": "group_kfold", "params": {"k": 5}}
        test = {"id": "p", "type": "permutation", "params": {"n_permutations": 19, "folds": folds}}
        doc["nodes"] = [n for n in doc["nodes"] if n["node_id"] in ("src", "mdl")]
        doc["nodes"].append({"node_id": "perm", "block_id": "validate.validation", "params": {}, "tests": [test]})  # fmt: skip
        doc["edges"] = [e for e in doc["edges"] if e["edge_id"] in ("e_pm", "e_sm")]
    alarms = 0
    for seed in range(12):
        rng = np.random.default_rng(seed)
        x = np.repeat(rng.normal(size=(15, 8)), 3, axis=0) + rng.normal(0, 0.1, (45, 8))
        data = SpectralDataset(
            x,
            Axis(np.arange(8) + 1000.0, "nm"),
            signal_unit="absorbance",
            sample_ids=[f"s{i}" for i in range(45)],
            row_index=np.arange(45, dtype=np.int64),
            source_id="ds_1",
            group_ids=[f"g{i // 3}" for i in range(45)],
            y=np.repeat(rng.normal(size=15), 3)[:, None],
            y_columns=["noise"],
            y_units=[""],
        )
        run = Pipeline(doc).run({"ds_1": data}, seed=seed, executor=ThreadExecutor())
        assert run.status == "succeeded", dict(run.errors)
        alarms += cast(Results, run.output("perm", "results")).metrics["p_value_train"] <= 0.05
    assert alarms <= 3  # 0.6 expected


def test_identical_results_on_one_core_and_all_cores(tmp_path: Path) -> None:
    """Done when: results are identical on 1 and on all cores."""
    ds = _gasoline_dataset(n=35)
    doc = _perm_pipeline(n_permutations=12, seed=7, pre_block="preprocess.msc")
    compiled = compile_pipeline(doc, REGISTRY)
    n_all = max(2, min(4, default_workers()))

    with ProcessExecutor(max_workers=1, spill_dir=tmp_path / "spill1") as ex1:
        r1 = run_pipeline(compiled, doc, REGISTRY, {"src": {"spectra": ds}}, ex1, root_seed=101)
    with ProcessExecutor(max_workers=n_all, spill_dir=tmp_path / "spillN") as ex_n:
        r_n = run_pipeline(compiled, doc, REGISTRY, {"src": {"spectra": ds}}, ex_n, root_seed=101)

    assert r1.status == "succeeded"
    assert r_n.status == "succeeded"
    res1 = cast(Results, r1.output("perm", "results"))
    res_n = cast(Results, r_n.output("perm", "results"))
    assert res1.metrics == res_n.metrics
    assert res1.details == res_n.details


def test_progress_events_and_cancel_within_five_seconds() -> None:
    """Done when: runs in parallel with progress and Cancel reaches 'Cancelled' within 5 s."""
    ds = _gasoline_dataset(n=40)
    doc = _perm_pipeline(n_permutations=8, seed=1)
    compiled = compile_pipeline(doc, REGISTRY)

    events: list[tuple[str, dict[str, object]]] = []
    lock = threading.Lock()

    def emit(kind: str, data: dict[str, object]) -> None:
        with lock:
            events.append((kind, data))

    out = run_pipeline(
        compiled, doc, REGISTRY, {"src": {"spectra": ds}}, ThreadExecutor(), root_seed=3, emit=emit
    )
    assert out.status == "succeeded"
    perm_states = [d["state"] for k, d in events if k == "node.state" and d["node_id"] == "perm"]
    assert perm_states == ["queued", "running", "done"]
    perm_progress = [d for k, d in events if k == "node.progress" and d["node_id"] == "perm"]
    assert len(perm_progress) >= 1
    assert perm_progress[-1]["done"] == 8
    assert perm_progress[-1]["total"] == 8

    # Cancel mid-flight on a larger permutation count and confirm < 5 s
    doc_big = _perm_pipeline(n_permutations=200, seed=2)
    compiled_big = compile_pipeline(doc_big, REGISTRY)
    cancel = threading.Event()
    cancel_events: list[tuple[str, dict[str, object]]] = []
    t_cancel: list[float] = []

    def emit_and_cancel(kind: str, data: dict[str, object]) -> None:
        with lock:
            cancel_events.append((kind, data))
        if kind == "node.progress" and data["node_id"] == "perm" and not cancel.is_set():
            t_cancel.append(time.monotonic())
            cancel.set()

    cancelled_run = run_pipeline(
        compiled_big,
        doc_big,
        REGISTRY,
        {"src": {"spectra": ds}},
        ThreadExecutor(),
        root_seed=3,
        emit=emit_and_cancel,
        cancel=cancel,
    )
    elapsed_since_cancel = time.monotonic() - (t_cancel[0] if t_cancel else time.monotonic())
    assert cancelled_run.status == "cancelled"
    assert elapsed_since_cancel < 5.0
    final_perm_state = [
        d["state"] for k, d in cancel_events if k == "node.state" and d["node_id"] == "perm"
    ][-1]
    assert final_perm_state == "idle"


def test_pls2_plsda_and_search_max_mode() -> None:
    # PLS2 with search_max auto LV selection
    doc_pls2 = _perm_pipeline(
        n_permutations=9,
        seed=5,
        model_params={"n_components": 5, "n_components_mode": "search_max"},
    )
    r_pls2 = run_pipeline(
        compile_pipeline(doc_pls2, REGISTRY),
        doc_pls2,
        REGISTRY,
        {"src": {"spectra": _pls2_dataset()}},
        ThreadExecutor(),
        root_seed=17,
    )
    assert r_pls2.status == "succeeded"
    res_pls2 = cast(Results, r_pls2.output("perm", "results"))
    assert res_pls2.details["score_name"] == "r2"
    assert res_pls2.metrics["p_value"] == pytest.approx(1.0 / 10.0, abs=1e-12)

    # PLS-DA classification
    doc_cls = _perm_pipeline(
        n_permutations=9,
        seed=6,
        model_block="model.plsda",
        model_params={"n_components": 2, "n_components_mode": "fixed"},
    )
    r_cls = run_pipeline(
        compile_pipeline(doc_cls, REGISTRY),
        doc_cls,
        REGISTRY,
        {"src": {"spectra": _classification_dataset()}},
        ThreadExecutor(),
        root_seed=17,
    )
    assert r_cls.status == "succeeded"
    res_cls = cast(Results, r_cls.output("perm", "results"))
    assert res_cls.details["score_name"] == "auc"
    assert res_cls.metrics["p_value"] == pytest.approx(1.0 / 10.0, abs=1e-12)


def test_permutation_cache_hit_and_leakage_rejection(tmp_path: Path) -> None:
    ds = _gasoline_dataset(n=30)
    doc = _perm_pipeline(n_permutations=5, seed=0)
    compiled = compile_pipeline(doc, REGISTRY)
    cache = ResultCache(tmp_path / "cache", cap_bytes=64 * 1024**2)

    first = run_pipeline(
        compiled,
        doc,
        REGISTRY,
        {"src": {"spectra": ds}},
        ThreadExecutor(),
        root_seed=9,
        cache=cache,
        source_keys={"src": {"spectra": KEY}},
    )
    second = run_pipeline(
        compiled,
        doc,
        REGISTRY,
        {"src": {"spectra": ds}},
        ThreadExecutor(),
        root_seed=9,
        cache=cache,
        source_keys={"src": {"spectra": KEY}},
    )
    assert first.status == "succeeded"
    assert second.status == "succeeded"
    assert "perm:run" in second.cached
    assert (
        cast(Results, first.output("perm", "results")).metrics
        == cast(Results, second.output("perm", "results")).metrics
    )

    # Changing params.seed misses cache and draws different permutations
    doc_seed2 = _perm_pipeline(n_permutations=5, seed=99)
    third = run_pipeline(
        compile_pipeline(doc_seed2, REGISTRY),
        doc_seed2,
        REGISTRY,
        {"src": {"spectra": ds}},
        ThreadExecutor(),
        root_seed=9,
        cache=cache,
        source_keys={"src": {"spectra": KEY}},
    )
    assert third.status == "succeeded"
    assert "perm:run" not in third.cached
    assert (
        cast(Results, first.output("perm", "results")).details["correlations"]
        != cast(Results, third.output("perm", "results")).details["correlations"]
    )

    # Non-predictive model (PCA) fails cleanly with BLOCK_INPUT_REQUIREMENT_MISSING
    doc_pca = _perm_pipeline(
        n_permutations=3,
        model_block="explore.pca",
        model_params={"n_components": 2},
    )
    pca_run = run_pipeline(
        compile_pipeline(doc_pca, REGISTRY),
        doc_pca,
        REGISTRY,
        {"src": {"spectra": ds}},
        ThreadExecutor(),
        root_seed=9,
    )
    assert pca_run.status == "failed"
    assert "perm:run" in pca_run.errors

    # Fitted preprocessing upstream of fold source must be blocked as PIPELINE_LEAKAGE
    leaky_doc: dict[str, Any] = {
        "nodes": [
            {"node_id": "src", "block_id": "data.dataset", "params": {"dataset_id": "ds_1"}},
            {"node_id": "msc", "block_id": "preprocess.msc", "params": {}},
            {"node_id": "folds", "block_id": "validate.contiguous_blocks", "params": {"k": 5}},
            {"node_id": "mdl", "block_id": "model.pls", "params": {"n_components": 3}},
            {
                "node_id": "perm",
                "block_id": "validate.permutation",
                "params": {"n_permutations": 5},
            },
        ],
        "edges": [
            {
                "edge_id": "e1",
                "from_node": "src",
                "from_port": "spectra",
                "to_node": "msc",
                "to_port": "spectra",
            },
            {
                "edge_id": "e2",
                "from_node": "msc",
                "from_port": "spectra",
                "to_node": "folds",
                "to_port": "spectra",
            },
            {
                "edge_id": "e3",
                "from_node": "msc",
                "from_port": "spectra",
                "to_node": "mdl",
                "to_port": "spectra",
            },
            {
                "edge_id": "e4",
                "from_node": "mdl",
                "from_port": "model",
                "to_node": "perm",
                "to_port": "model",
            },
            {
                "edge_id": "e5",
                "from_node": "folds",
                "from_port": "folds",
                "to_node": "perm",
                "to_port": "folds",
            },
        ],
    }
    leaky = compile_pipeline(leaky_doc, REGISTRY)
    assert any(i.code == PIPELINE_LEAKAGE for i in leaky.issues)


def test_permutation_runs_with_pcr_and_mlr() -> None:
    b = 4
    ds = _gasoline_dataset()
    doc_pcr = _perm_pipeline(
        n_permutations=b,
        seed=5,
        model_block="model.pcr",
        model_params={"n_components": 3, "n_components_mode": "fixed"},
    )
    run_pcr = run_pipeline(
        compile_pipeline(doc_pcr, REGISTRY),
        doc_pcr,
        REGISTRY,
        {"src": {"spectra": ds}},
        ThreadExecutor(),
        root_seed=17,
    )
    assert run_pcr.status == "succeeded", run_pcr.errors
    res_pcr = cast(Results, run_pcr.output("perm", "results"))
    assert res_pcr.kind == "permutation"
    assert {"p_value", "p_value_train", "score_cv", "score_train"} <= set(res_pcr.metrics)
    assert 1.0 / (b + 1) - 1e-12 <= res_pcr.metrics["p_value"] <= 1.0
    assert len(res_pcr.details["correlations"]) == b + 1
    assert res_pcr.details["correlations"][0] == 1.0

    doc_mlr = _perm_pipeline(
        n_permutations=b, seed=6, model_block="model.mlr", pre_block="preprocess.cut"
    )
    for node in doc_mlr["nodes"]:
        if node["node_id"] == "mdl":
            node["params"] = {}
        elif node["node_id"] == "pre":
            node["params"] = {"ranges": [[900.0, 908.0]]}
    run_mlr = run_pipeline(
        compile_pipeline(doc_mlr, REGISTRY),
        doc_mlr,
        REGISTRY,
        {"src": {"spectra": ds}},
        ThreadExecutor(),
        root_seed=17,
    )
    assert run_mlr.status == "succeeded", run_mlr.errors
    res_mlr = cast(Results, run_mlr.output("perm", "results"))
    assert res_mlr.kind == "permutation"
    assert {"p_value", "p_value_train", "score_cv", "score_train"} <= set(res_mlr.metrics)
    assert 1.0 / (b + 1) - 1e-12 <= res_mlr.metrics["p_value"] <= 1.0
    assert len(res_mlr.details["correlations"]) == b + 1
    assert res_mlr.details["correlations"][0] == 1.0


def test_permutation_runs_with_ridge() -> None:
    b = 4
    doc = _perm_pipeline(
        n_permutations=b, seed=7, model_block="model.ridge", model_params={"alpha": 0.01}
    )
    run_ridge = run_pipeline(
        compile_pipeline(doc, REGISTRY),
        doc,
        REGISTRY,
        {"src": {"spectra": _gasoline_dataset()}},
        ThreadExecutor(),
        root_seed=17,
    )
    assert run_ridge.status == "succeeded", run_ridge.errors
    res = cast(Results, run_ridge.output("perm", "results"))
    assert res.kind == "permutation"
    assert {"p_value", "p_value_train", "score_cv", "score_train"} <= set(res.metrics)
    assert 1.0 / (b + 1) - 1e-12 <= res.metrics["p_value"] <= 1.0
    assert len(res.details["correlations"]) == b + 1
    assert res.details["correlations"][0] == 1.0


@pytest.mark.parametrize("selector", ["select.jackknife", "select.selectivity_ratio"])
def test_permutation_r135_empty_selection_counts_as_failed_round(selector: str) -> None:
    """R135: empty variable selection on shuffled Y counts as a failed round and warns."""
    b = 9
    doc = _perm_pipeline(n_permutations=b, seed=42, pre_block=selector)
    out = run_pipeline(
        compile_pipeline(doc, REGISTRY),
        doc,
        REGISTRY,
        {"src": {"spectra": _gasoline_dataset()}},
        ThreadExecutor(),
        root_seed=17,
    )
    assert out.status == "succeeded", out.errors
    res = cast(Results, out.output("perm", "results"))
    assert res.kind == "permutation"
    assert res.metrics["p_value"] == pytest.approx(1.0 / (b + 1), abs=1e-12)
    warn_codes = [
        w.code for w in out.outputs["perm:run"].warnings if isinstance(w, VibeChemWarning)
    ]
    if selector == "select.jackknife":
        assert "BLOCK_SELECTION_EMPTY" in warn_codes
