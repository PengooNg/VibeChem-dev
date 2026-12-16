# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/runners/test_selection_cv.py
"""Variable selection inside cross-validation (T6.06c "Done when", METHODS.md#selection-in-cv):
no validation row reaches a selection fit (CV, grid search, nested CV), selection inside CV
on pure noise is not better than the null model, and ``details.selections`` equals the
selection block fitted separately on each fold's training rows.

scikit-learn ships no type information, so pyright's unknown-type checks are off here.
"""
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false

from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray
from sklearn.cross_decomposition import PLSRegression

from vibechem_core.block import Block, State, parse_params, port
from vibechem_core.blocks.model.pls import PLS
from vibechem_core.blocks.select.vip import VIP, VIPParams
from vibechem_core.blocks.validate.cv import CrossValidation
from vibechem_core.blocks.validate.folds import ContiguousBlocks
from vibechem_core.blocks.validate.grid_search import GridSearch
from vibechem_core.blocks.validate.nested_cv import NestedCV
from vibechem_core.data import Axis, Fold, FoldSet, Results, SpectralDataset
from vibechem_core.registry import Registry
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.executor import MappedArray
from vibechem_engine.runners import PipelineRun, run_pipeline

_N, _P, _OFFSET = 40, 300, 700
_VIP: dict[str, Any] = {"n_components": 3, "n_segments": 3, "threshold": 1.0}
_VIP_PARAMS = VIPParams(n_components=3, n_segments=3, threshold=1.0)
_SRC_KEY = "res_" + "7" * 64


class Source(Block):
    """A data node; the test supplies its output."""

    block_id = "test.source"
    version = "1.0.0"
    icon = "glyph-dummy"
    fitted = False
    inputs = ()
    outputs = (port("spectra", "Spectra"),)

    def apply(self, **kwargs: Any) -> Any:  # noqa: ARG002
        return None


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

    def share(self, array: NDArray[np.generic], *, min_bytes: int = 0) -> NDArray[np.generic]:  # noqa: ARG002
        return array

    def release(self, shared: MappedArray) -> None:
        pass

    def shutdown(self) -> None:
        self._pool.shutdown()


REGISTRY = Registry()
for _block in (Source, PLS, VIP, ContiguousBlocks, CrossValidation, GridSearch, NestedCV):
    REGISTRY.register(_block)


def _noise() -> SpectralDataset:
    rng = np.random.default_rng(20261216)
    return SpectralDataset(
        rng.normal(size=(_N, _P)),
        Axis(np.arange(_P, dtype=np.float64) + 1000.0, "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(_N)],
        row_index=np.arange(_N)[::-1] + _OFFSET,  # not the position, not sorted (R40)
        source_id="ds_noise",
        y=rng.normal(size=(_N, 1)),
        y_columns=["y"],
        y_units=["%"],
    )


def _run(
    validation: dict[str, Any],
    *,
    select: bool = True,
    cache: ResultCache | None = None,
) -> PipelineRun:
    """src -> folds (5 contiguous blocks); src [-> sel] -> pls (2 LV fixed) -> val; folds -> val."""
    nodes: list[dict[str, Any]] = [
        {"node_id": "src", "block_id": "test.source", "params": {}},
        {"node_id": "folds", "block_id": "validate.contiguous_blocks", "params": {"k": 5}},
        {
            "node_id": "pls",
            "block_id": "model.pls",
            "params": {"n_components": 2, "n_components_mode": "fixed"},
        },
        {"node_id": "val", **validation},
    ]
    edges = [
        ("src", "spectra", "folds", "spectra"),
        ("pls", "model", "val", "model"),
        ("folds", "folds", "val", "folds"),
    ]
    if select:
        nodes.append({"node_id": "sel", "block_id": "select.vip", "params": _VIP})
        edges += [("src", "spectra", "sel", "spectra"), ("sel", "spectra", "pls", "spectra")]
    else:
        edges.append(("src", "spectra", "pls", "spectra"))
    doc: dict[str, Any] = {
        "nodes": nodes,
        "edges": [
            {"edge_id": f"e{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
            for i, (a, ap, b, bp) in enumerate(edges)
        ],
    }
    compiled = compile_pipeline(doc, REGISTRY)
    assert not compiled.issues
    executor = ThreadExecutor()
    try:
        keys = None if cache is None else {"src": {"spectra": _SRC_KEY}}
        return run_pipeline(
            compiled,
            doc,
            REGISTRY,
            {"src": {"spectra": _noise()}},
            executor,
            root_seed=3,
            cache=cache,
            source_keys=keys,
        )
    finally:
        executor.shutdown()


_CV: dict[str, Any] = {"block_id": "validate.cv", "params": {}}
_GRID: dict[str, Any] = {
    "block_id": "validate.grid_search",
    "params": {"n_jobs": 1, "search_space": [[None, {"block_id": "select.vip", "params": _VIP}]]},
}
_NESTED: dict[str, Any] = {
    "block_id": "validate.nested_cv",
    "params": {
        "n_jobs": 1,
        "inner_folds": {"block_id": "validate.contiguous_blocks", "params": {"k": 4}},
    },
}


def _results(run: PipelineRun, node_id: str = "val") -> Results:
    assert run.status == "succeeded", run.errors
    return cast(Results, run.output(node_id, "results"))


def _folds(run: PipelineRun) -> list[Fold]:
    return list(cast(FoldSet, run.output("folds", "folds")).folds)


def _fold_state(run: PipelineRun, node_id: str, branch: str, fold: Fold) -> State:
    task_id = f"{node_id}:fit@{branch}/f{fold.fold}r{fold.repeat}"
    return cast(State, run.outputs[task_id].values["state"])


def _assert_training_rows_only(state: State, fold: Fold) -> None:
    assert state.fitted_rows is not None
    fitted = set(state.fitted_rows.row_index.tolist())
    assert fitted == set(fold.train.tolist())
    assert fitted.isdisjoint(fold.validation.tolist())


def _separate(fold: Fold) -> list[float]:
    """The selection block fitted on its own on the fold's training rows."""
    state = VIP().fit(_noise().rows(fold.train), _VIP_PARAMS)
    return [float(v) for v in state.arrays["axis"][state.arrays["keep"]]]


def _expected(folds: list[Fold], node_id: str = "sel") -> list[dict[str, Any]]:
    return [
        {
            "node_id": node_id,
            "block_id": "select.vip",
            "fold": f.fold,
            "repeat": f.repeat,
            "selected": _separate(f),
        }
        for f in folds
    ]


def test_cv_selection_sees_only_training_rows_and_is_recorded_per_fold() -> None:
    run = _run(_CV)
    folds = _folds(run)
    for fold in folds:
        _assert_training_rows_only(_fold_state(run, "sel", "val", fold), fold)
    assert _results(run).details["selections"] == _expected(folds)


def test_cv_on_pure_noise_is_not_better_than_the_null_model() -> None:
    results = _results(_run(_CV))
    null = results.details["rmsecv"][0]  # 0 LV: the training-fold mean
    assert results.metrics["rmsecv"] >= null


def test_selection_once_on_all_rows_would_beat_the_null_model() -> None:
    """The same VIP fitted once on all rows, then cross-validated (scikit-learn), reads
    better than the null model on noise: the test above can see a leak."""
    data = _noise()
    y = cast(NDArray[np.float64], data.y)[:, 0]
    keep = VIP().fit(data, _VIP_PARAMS).arrays["keep"]
    position = {r: i for i, r in enumerate(data.row_index.tolist())}
    folds = ContiguousBlocks().apply(data, parse_params(ContiguousBlocks.params_type, {"k": 5}))
    leaky, null = 0.0, 0.0
    for f in folds.folds:
        tr = [position[r] for r in f.train.tolist()]
        va = [position[r] for r in f.validation.tolist()]
        pls = PLSRegression(2, scale=False).fit(data.X[np.ix_(tr, keep)], y[tr])
        leaky += float(((np.ravel(pls.predict(data.X[np.ix_(va, keep)])) - y[va]) ** 2).sum())
        null += float(((y[tr].mean() - y[va]) ** 2).sum())
    assert np.sqrt(leaky / _N) < np.sqrt(null / _N)


def test_grid_search_refits_selection_per_fold_and_keeps_the_best_branch() -> None:
    run = _run(_GRID)
    folds = _folds(run)
    for fold in folds:
        for branch in ("val.c0", "val.c1"):
            _assert_training_rows_only(_fold_state(run, "sel", branch, fold), fold)
        _assert_training_rows_only(_fold_state(run, "val.c1.s0", "val.c1", fold), fold)
    branches = [_results(run, b).details["selections"] for b in ("val.c0", "val.c1")]
    assert branches[0] == _expected(folds)
    assert [e["node_id"] for e in branches[1]] == [n for _ in folds for n in ("sel", "val.c1.s0")]
    best = int(_results(run).details["best"])
    assert _results(run).details["selections"] == branches[best]


def test_nested_cv_records_the_outer_folds_of_the_chosen_branch() -> None:
    run = _run(_NESTED)
    folds = _folds(run)
    for fold in folds:
        _assert_training_rows_only(_fold_state(run, "sel", "val.c0", fold), fold)
    assert _results(run).details["selections"] == _expected(folds)


def test_no_selection_node_no_selections_key() -> None:
    assert "selections" not in _results(_run(_CV, select=False)).details


def test_a_cached_validation_node_keeps_its_selections(tmp_path: Path) -> None:
    first = _results(_run(_CV, cache=ResultCache(tmp_path, 10**9)))
    second_run = _run(_CV, cache=ResultCache(tmp_path, 10**9))
    assert "val:run" in second_run.cached
    assert _results(second_run).details["selections"] == first.details["selections"]


def test_selection_before_the_folds_is_leakage() -> None:
    """No "select once on all rows" mode: a real selection block upstream of the fold
    source is rejected by the compiler (METHODS.md#selection-in-cv)."""
    pairs = [
        ("src", "spectra", "sel", "spectra"),
        ("sel", "spectra", "folds", "spectra"),
        ("sel", "spectra", "pls", "spectra"),
        ("pls", "model", "val", "model"),
        ("folds", "folds", "val", "folds"),
    ]
    doc = {
        "nodes": [
            {"node_id": "src", "block_id": "test.source", "params": {}},
            {"node_id": "sel", "block_id": "select.vip", "params": _VIP},
            {"node_id": "folds", "block_id": "validate.contiguous_blocks", "params": {"k": 5}},
            {"node_id": "pls", "block_id": "model.pls", "params": {"n_components": 2}},
            {"node_id": "val", "block_id": "validate.cv", "params": {}},
        ],
        "edges": [
            {"edge_id": f"e{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
            for i, (a, ap, b, bp) in enumerate(pairs)
        ],
    }
    compiled = compile_pipeline(doc, REGISTRY)
    assert compiled.tasks == ()
    assert ("PIPELINE_LEAKAGE", "sel") in [(i.code, i.node_id) for i in compiled.issues]
