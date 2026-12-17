# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/runners/test_classifiers_cv.py
"""End-to-end runner tests for the classifier blocks (``model.lda``, ``model.qda``,
``model.pca_lda``, ``model.knn``, ``model.simca``) in ``validate.cv``, ``validate.nested_cv`` and
``validate.test_set``."""

from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.blocks import default_registry
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.executor import MappedArray
from vibechem_engine.runners import run_pipeline

REGISTRY = default_registry()


class ThreadExecutor:
    def __init__(self, workers: int = 2) -> None:
        self._workers = workers
        self._pool = ThreadPoolExecutor(workers)

    @property
    def max_workers(self) -> int:
        return self._workers

    def submit[R](self, fn: Callable[..., R], /, *args: object) -> Future[R]:
        return self._pool.submit(fn, *args)

    def restart(self) -> None:
        pass

    def share(self, array: np.ndarray[Any, np.dtype[Any]], *, min_bytes: int = 0) -> Any:  # noqa: ARG002
        return array

    def release(self, shared: MappedArray) -> None:
        pass

    def shutdown(self) -> None:
        self._pool.shutdown()


def _class_dataset(n: int = 60, p: int = 4, seed: int = 31) -> SpectralDataset:
    rng = np.random.default_rng(seed)
    labels = ["a", "b", "c"] * (n // 3)
    centres = rng.normal(scale=3.0, size=(3, p))
    codes = np.array([["a", "b", "c"].index(c) for c in labels])
    X = centres[codes] + rng.normal(size=(n, p))
    return SpectralDataset(
        X,
        Axis(np.linspace(1000.0, 1000.0 + p - 1, p), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64) + 100,
        source_id="ds_cal",
        classes=labels,
        class_column="grade",
    )


def _node(node_id: str, block_id: str, params: dict[str, Any]) -> dict[str, Any]:
    return {
        "node_id": node_id,
        "block_id": block_id,
        "block_version": REGISTRY.meta(block_id).version,
        "params": params,
        "position": {"x": 0, "y": 0},
        "label": None,
    }


def _doc(nodes: list[dict[str, Any]], wires: list[tuple[str, str, str, str]]) -> dict[str, Any]:
    return {
        "format_version": 1,
        "pipeline_id": "ppl_t608a",
        "name": "t608a",
        "revision": 0,
        "nodes": nodes,
        "edges": [
            {"edge_id": f"eg_{i}", "from_node": a, "from_port": b, "to_node": c, "to_port": d}
            for i, (a, b, c, d) in enumerate(wires)
        ],
        "created_at": "2026-12-16T00:00:00Z",
        "updated_at": "2026-12-16T00:00:00Z",
    }


def _run(doc: dict[str, Any], data: SpectralDataset) -> Any:
    compiled = compile_pipeline(doc, REGISTRY)
    assert compiled.issues == ()
    executor = ThreadExecutor()
    try:
        return run_pipeline(
            compiled,
            doc,
            REGISTRY,
            {"src": {"spectra": data}},
            executor,
            root_seed=3,
        )
    finally:
        executor.shutdown()


def _cv_doc(block_id: str, params: dict[str, Any]) -> dict[str, Any]:
    return _doc(
        [
            _node("src", "data.dataset", {"dataset_id": "cal"}),
            _node("folds", "validate.contiguous_blocks", {"k": 3}),
            _node("mdl", block_id, params),
            _node("cv", "validate.cv", {}),
        ],
        [
            ("src", "spectra", "folds", "spectra"),
            ("src", "spectra", "mdl", "spectra"),
            ("mdl", "model", "cv", "model"),
            ("folds", "folds", "cv", "folds"),
        ],
    )


def _nested_doc(block_id: str, params: dict[str, Any]) -> dict[str, Any]:
    return _doc(
        [
            _node("src", "data.dataset", {"dataset_id": "cal"}),
            _node("folds", "validate.contiguous_blocks", {"k": 3}),
            _node("mdl", block_id, params),
            _node(
                "cv",
                "validate.nested_cv",
                {
                    "inner_folds": {"block_id": "validate.contiguous_blocks", "params": {"k": 2}},
                    "n_jobs": 1,
                },
            ),
        ],
        [
            ("src", "spectra", "folds", "spectra"),
            ("src", "spectra", "mdl", "spectra"),
            ("mdl", "model", "cv", "model"),
            ("folds", "folds", "cv", "folds"),
        ],
    )


def _test_set_doc(block_id: str, params: dict[str, Any]) -> dict[str, Any]:
    return _doc(
        [
            _node("src", "data.dataset", {"dataset_id": "cal"}),
            _node(
                "split",
                "split.random",
                {"size_by": "fraction", "test_fraction": 0.25, "stratify": "classes", "seed": 3},
            ),
            _node("mdl", block_id, params),
            _node("ts", "validate.test_set", {}),
        ],
        [
            ("src", "spectra", "split", "spectra"),
            ("split", "train", "mdl", "spectra"),
            ("mdl", "model", "ts", "model"),
            ("split", "test", "ts", "spectra"),
        ],
    )


MODELS: list[tuple[str, dict[str, Any]]] = [
    ("model.lda", {}),
    ("model.qda", {"reg_param": 0.1}),
    ("model.pca_lda", {"n_components": 3, "n_components_mode": "fixed"}),
    ("model.knn", {"n_neighbors": 5}),
    ("model.simca", {"n_components": 3}),
]


@pytest.mark.parametrize(("block_id", "params"), MODELS)
def test_classifiers_cv_nested_cv_and_test_set(block_id: str, params: dict[str, Any]) -> None:
    data = _class_dataset()

    # validate.cv: classification metrics are computed and finite
    cv_run = _run(_cv_doc(block_id, params), data)
    assert cv_run.status == "succeeded", dict(cv_run.errors)
    cv_res = cast(Results, cv_run.output("cv", "results"))
    assert cv_res.kind == "cv"
    for key in ("accuracy_cv", "sensitivity_cv", "specificity_cv", "auc_cv"):
        assert key in cv_res.metrics, (block_id, key)
        assert np.isfinite(cv_res.metrics[key]), (block_id, key, cv_res.metrics[key])
    assert cv_res.details["per_class"].keys() == {"a", "b", "c"}
    assert cv_res.predictions is not None
    assert "class_pred" in cv_res.predictions
    assert "score_a" in cv_res.predictions
    if block_id == "model.simca":
        assert cv_res.metrics["n_lv"] == 1.0
        for c in ("a", "b", "c"):
            member = cv_res.predictions[f"member_{c}"]
            assert member.dtype == np.bool_
            assert np.array_equal(member, cv_res.predictions[f"score_{c}"] > 0)

    # validate.nested_cv: outer classification metrics are computed and finite
    nested_run = _run(_nested_doc(block_id, params), data)
    assert nested_run.status == "succeeded", dict(nested_run.errors)
    nested_res = cast(Results, nested_run.output("cv", "results"))
    assert nested_res.kind == "nested_cv"
    for key in ("accuracy_cv", "sensitivity_cv", "specificity_cv", "auc_cv"):
        assert key in nested_res.metrics, (block_id, key)
        assert np.isfinite(nested_res.metrics[key]), (block_id, key, nested_res.metrics[key])
    assert len(nested_res.details["outer"]) == 3
    assert nested_res.details["per_class"].keys() == {"a", "b", "c"}
    if block_id == "model.simca":
        assert nested_res.predictions is not None
        assert np.all(nested_res.predictions["n_lv"] == 1)
        for c in ("a", "b", "c"):
            member = nested_res.predictions[f"member_{c}"]
            assert member.dtype == np.bool_
            assert np.array_equal(member, nested_res.predictions[f"score_{c}"] > 0)

    # validate.test_set: prediction-set classification metrics are computed and finite
    ts_run = _run(_test_set_doc(block_id, params), data)
    assert ts_run.status == "succeeded", dict(ts_run.errors)
    ts_res = cast(Results, ts_run.output("ts", "results"))
    assert ts_res.kind == "test_set"
    for key in ("accuracy_p", "sensitivity_p", "specificity_p", "auc_p"):
        assert key in ts_res.metrics, (block_id, key)
        assert np.isfinite(ts_res.metrics[key]), (block_id, key, ts_res.metrics[key])
    assert ts_res.details["per_class"].keys() == {"a", "b", "c"}
    assert ts_res.predictions is not None
    assert "class_pred" in ts_res.predictions
    assert np.isfinite(ts_res.metrics["n_lv"])
    if block_id == "model.simca":
        assert ts_res.metrics["n_lv"] == 1.0
        for c in ("a", "b", "c"):
            member = ts_res.predictions[f"member_{c}"]
            assert member.dtype == np.bool_
            assert np.array_equal(member, ts_res.predictions[f"score_{c}"] > 0)
