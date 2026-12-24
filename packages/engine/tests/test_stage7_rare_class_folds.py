# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage7_rare_class_folds.py
"""B20: a fold whose training rows hold one class must not stop the run (METHODS.md N29)."""

from __future__ import annotations

from collections import Counter
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.blocks.model._classify import BLOCK_CLASS_TOO_SMALL
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE
from vibechem_core.blocks.validate.cv import VALIDATION_CLASS_MISSING_IN_FOLD
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.errors import BlockInputError, VibeChemWarning
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.runners import PipelineRun, run_pipeline

from .runners.test_runners import ThreadExecutor
from .test_stage7_validation_runner import REGISTRY

BLOCKS = {"id": "a", "type": "contiguous", "params": {"k": 5}}
PLSDA: dict[str, Any] = {"n_components": 3}


def _data(n_rare: int = 2, n_common: int = 50) -> SpectralDataset:
    n = n_rare + n_common
    rng = np.random.default_rng(5)
    X = rng.normal(size=(n, 12))
    X[:n_rare] += 3.0
    return SpectralDataset(
        X,
        Axis(np.arange(12.0) + 1000, "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="rare",
        classes=["rare"] * n_rare + ["common"] * n_common,
        class_column="kind",
    )


def _run(nodes: list[tuple[str, str, dict[str, Any]]], wires: list[tuple[str, str, str, str]],
         data: SpectralDataset) -> PipelineRun:  # fmt: skip
    doc = {
        "nodes": [
            {"node_id": n, "block_id": b, "params": p}
            for n, b, p in [("src", "data.dataset", {"dataset_id": "d"}), *nodes]
        ],
        "edges": [
            {"edge_id": f"e{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
            for i, (a, ap, b, bp) in enumerate(wires)
        ],
    }
    compiled = compile_pipeline(doc, REGISTRY)
    assert not compiled.issues, compiled.issues
    return run_pipeline(
        compiled, doc, REGISTRY, {"src": {"spectra": data}}, ThreadExecutor(), root_seed=3
    )


def _cv(
    data: SpectralDataset, model: str = "model.plsda", k: int = 5, node: str = "validate.cv",
    params: dict[str, Any] | None = None, model_params: dict[str, Any] | None = None,
) -> PipelineRun:  # fmt: skip
    default = PLSDA if model == "model.plsda" else {}
    return _run(
        [
            ("folds", "validate.contiguous_blocks", {"k": k}),
            ("da", model, default if model_params is None else model_params),
            ("val", node, params or {}),
        ],
        [
            ("src", "spectra", "folds", "spectra"),
            ("src", "spectra", "da", "spectra"),
            ("da", "model", "val", "model"),
            ("folds", "folds", "val", "folds"),
        ],
        data,
    )


def _validation(data: SpectralDataset, tests: list[dict[str, Any]]) -> PipelineRun:
    return _run(
        [("da", "model.plsda", PLSDA), ("val", "validate.validation", {"tests": tests})],
        [("src", "spectra", "da", "spectra"), ("da", "model", "val", "model")],
        data,
    )


def _missing(run: PipelineRun) -> list[dict[str, Any]]:
    return [
        dict(w.params)
        for w in run.outputs["val:run"].warnings
        if isinstance(w, VibeChemWarning) and w.code == VALIDATION_CLASS_MISSING_IN_FOLD
    ]


def _check(results: Results) -> None:
    """Every row is predicted once; the fold that never saw ``rare`` predicts ``common``."""
    table = cast(dict[str, Any], results.predictions)
    assert sorted(table["row_index"].tolist()) == list(range(52))
    fold = table["fold"] == table["fold"][table["class_true"] == "rare"][0]
    assert set(table["class_pred"][fold]) == {"common"}
    assert (table["score_common"][fold] == 1).all()
    assert (table["score_rare"][fold] == 0).all()
    assert results.details["per_class"]["rare"]["sensitivity"] == 0


# QDA takes the same path, but two rare rows are too few for its covariance on all rows
@pytest.mark.parametrize("model", ["model.plsda", "model.lda", "model.knn", "model.pca_lda"])
def test_cv_survives_a_fold_without_the_rare_class(model: str) -> None:
    run = _cv(_data(), model)
    assert run.status == "succeeded", dict(run.errors)
    _check(cast(Results, run.output("val", "results")))
    assert [p["class"] for p in _missing(run)] == ["rare"]


def test_validation_node_survives_a_fold_without_the_rare_class() -> None:
    run = _validation(_data(), [BLOCKS])
    assert run.status == "succeeded", dict(run.errors)
    results = cast(Results, run.output("val", "results"))
    [entry] = results.details["models"][0]["tests"]
    assert entry["metrics"]["accuracy_cv"] > 0.9
    assert [p["class"] for p in _missing(run)] == ["rare"]


def test_the_other_folds_keep_their_lv_sweep() -> None:
    """The fold without a model has no LV count of its own, so it must not cap the others."""
    results = cast(Results, _cv(_data()).output("val", "results"))
    assert results.details["lv"] == [0, 1, 2, 3]


def test_nested_and_permutation_survive_it_too() -> None:
    inner = {"type": "kfold", "params": {"k": 3, "seed": 1}}
    tests = [
        {**BLOCKS, "inner": inner},
        {
            "id": "p",
            "type": "permutation",
            "params": {"n_permutations": 9, "folds": {"type": "contiguous", "params": {"k": 5}}},
        },
    ]  # fmt: skip
    run = _validation(_data(), tests)
    assert run.status == "succeeded", dict(run.errors)
    entry = cast(Results, run.output("val", "results")).details["models"][0]
    assert entry["status"] == "succeeded", entry["error"]
    assert Counter(p["class"] for p in _missing(run))["rare"] >= 1


def test_a_permutation_at_a_fixed_lv_count_survives_it() -> None:
    fixed = {"n_components": 3, "n_components_mode": "fixed"}
    run = _cv(
        _data(), node="validate.permutation", params={"n_permutations": 99}, model_params=fixed
    )
    assert run.status == "succeeded", dict(run.errors)


def test_the_run_still_fails_when_no_fold_can_be_fitted() -> None:
    data = _data(26, 26)  # 2 contiguous folds: each trains on the other class only
    run = _cv(data, k=2)
    assert run.status == "failed"
    [error] = {e.code for e in run.errors.values() if isinstance(e, BlockInputError)}
    assert error == BLOCK_CONSTANT_RESPONSE
    validation = _validation(data, [{**BLOCKS, "params": {"k": 2}}])
    assert validation.status == "failed"


def test_the_model_itself_stays_strict() -> None:
    """DC-02: one class on all rows is an error, not a constant model."""
    run = _cv(_data(0, 52))
    assert run.status == "failed"
    assert cast(BlockInputError, run.errors["da:fit"]).code == BLOCK_CONSTANT_RESPONSE


def test_simca_stays_strict() -> None:
    """A constant answer would call every row a member of the class without a SIMCA model."""
    run = _cv(_data(4, 48), "model.simca", model_params={"n_components": 1})
    assert run.status == "failed"
    assert {cast(Any, e).code for e in run.errors.values()} == {BLOCK_CLASS_TOO_SMALL}
