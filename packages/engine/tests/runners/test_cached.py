# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/runners/test_cached.py
"""The result cache and memory budget in the run path (T4.02a "Done when", R70).

Pipelines: src -> folds; src -> snv -> pls -> validation node; folds -> validation node,
on gasoline rows 1-40, with a grid search and a nested CV variant.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest
from numpy.typing import NDArray

from vibechem_core.block import Block, State, port
from vibechem_core.blocks.model.pls import PLS
from vibechem_core.blocks.preprocess.snv import SNV
from vibechem_core.blocks.validate.cv import CrossValidation
from vibechem_core.blocks.validate.folds import ContiguousBlocks
from vibechem_core.blocks.validate.grid_search import GridSearch
from vibechem_core.blocks.validate.nested_cv import NestedCV
from vibechem_core.data import Axis, Fold, FoldSet, Results, Spatial, SpectralDataset
from vibechem_core.errors import VibeChemWarning
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_core.registry import Registry
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.executor import MappedArray
from vibechem_engine.runners import PipelineRun, run_pipeline
from vibechem_engine.runners.cached import decode, encode
from vibechem_engine.runners.search import expand_search

SRC_KEY = "res_" + "5" * 64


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


REGISTRY = Registry()
for _block in (Source, SNV, PLS, ContiguousBlocks, CrossValidation, GridSearch, NestedCV):
    REGISTRY.register(_block)
SNV_: dict[str, Any] = {"block_id": "preprocess.snv", "params": {}}


class CountingExecutor:
    """Threads in this process; counts submitted jobs and the most running at once."""

    def __init__(self, workers: int = 2) -> None:
        self._pool = ThreadPoolExecutor(workers)
        self._workers = workers
        self._lock = threading.Lock()
        self.submitted = self.running = self.peak = 0

    @property
    def max_workers(self) -> int:
        return self._workers

    def submit[R](self, fn: Callable[..., R], /, *args: object) -> Future[R]:
        def tracked() -> R:
            with self._lock:
                self.running += 1
                self.peak = max(self.peak, self.running)
            try:
                time.sleep(0.01)  # let a second job start if the scheduler allows it
                return fn(*args)
            finally:
                with self._lock:
                    self.running -= 1

        self.submitted += 1
        return self._pool.submit(tracked)

    def restart(self) -> None:
        pass

    def share(self, array: NDArray[np.generic], *, min_bytes: int = 0) -> NDArray[np.generic]:  # noqa: ARG002
        return array

    def release(self, shared: MappedArray) -> None:
        pass

    def shutdown(self) -> None:
        self._pool.shutdown()


@pytest.fixture(scope="module")
def gasoline() -> SpectralDataset:
    data = load_reference_dataset("gasoline_nir")
    return SpectralDataset(
        data.spectra[:40],
        Axis(data.axis, "nm"),
        signal_unit="absorbance",
        sample_ids=[str(s) for s in data.sample_ids[:40]],
        row_index=np.arange(40)[::-1] + 1000,
        source_id="gasoline_nir",
        y=data.target.astype(np.float64)[:40, None],
        y_columns=["octane"],
        y_units=["octane number"],
    )


def doc(validation: str = "validate.cv", params: dict[str, Any] | None = None, n_lv: int = 6, k: int = 4) -> dict[str, Any]:  # fmt: skip
    nodes: list[dict[str, Any]] = [
        {"node_id": "src", "block_id": "test.source", "params": {}},
        {"node_id": "folds", "block_id": "validate.contiguous_blocks", "params": {"k": k}},
        {"node_id": "snv", "block_id": "preprocess.snv", "params": {}},
        {"node_id": "pls", "block_id": "model.pls", "params": {"n_components": n_lv}},
        {"node_id": "val", "block_id": validation, "params": params or {}},
    ]
    edges = [("src", "spectra", "folds", "spectra"), ("src", "spectra", "snv", "spectra"),
             ("snv", "spectra", "pls", "spectra"), ("pls", "model", "val", "model"),
             ("folds", "folds", "val", "folds")]  # fmt: skip
    return {
        "nodes": nodes,
        "edges": [
            {"edge_id": f"e{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
            for i, (a, ap, b, bp) in enumerate(edges)
        ],
    }


def run(
    pipeline: dict[str, Any],
    data: SpectralDataset,
    cache: ResultCache | None,
    executor: CountingExecutor | None = None,
    registry: Registry = REGISTRY,
    root_seed: int = 11,
    **kw: Any,
) -> PipelineRun:
    compiled = compile_pipeline(pipeline, registry)
    keys = {"src": {"spectra": SRC_KEY}} if cache is not None else None
    out = run_pipeline(
        compiled,
        pipeline,
        registry,
        {"src": {"spectra": data}},
        executor or CountingExecutor(),
        root_seed=root_seed,
        cache=cache,
        source_keys=keys,
        **kw,
    )
    assert out.status == "succeeded", out.errors
    return out


def metrics(out: PipelineRun) -> dict[str, float]:
    return dict(cast(Results, out.output("val", "results")).metrics)


def top_level(pipeline: dict[str, Any]) -> set[str]:
    """Top-level task ids, searches expanded into their branches."""
    for node in pipeline["nodes"]:
        if node["block_id"] in ("validate.grid_search", "validate.nested_cv"):
            pipeline, _ = expand_search(pipeline, node["node_id"], REGISTRY, max_workers=2, cpu_count=2)  # fmt: skip
    return {t.task_id for t in compile_pipeline(pipeline, REGISTRY).tasks} - {"src:run"}


VARIANTS: dict[str, tuple[str, dict[str, Any]]] = {
    "cv": ("validate.cv", {}),
    "search": ("validate.grid_search", {"search_space": [[None, SNV_]]}),
    "nested": (
        "validate.nested_cv",
        {
            "inner_folds": {"block_id": "validate.contiguous_blocks", "params": {"k": 3}},
            "search_space": [[None, SNV_]],
        },
    ),
}


@pytest.mark.parametrize("variant", VARIANTS)
def test_a_second_identical_run_starts_zero_tasks(
    variant: str, gasoline: SpectralDataset, tmp_path: Path
) -> None:
    pipeline = doc(*VARIANTS[variant])
    cache = ResultCache(tmp_path, 10**9)
    first, counter = run(pipeline, gasoline, cache), CountingExecutor()
    second = run(pipeline, gasoline, ResultCache(tmp_path, 10**9), counter)  # reopened from disk
    assert counter.submitted == 0
    assert first.cached == frozenset()
    never_top_level: set[str] = {t for t in top_level(pipeline) if t.startswith("val.c")} if variant == "nested" else set()  # fmt: skip
    assert second.cached == top_level(pipeline) - never_top_level
    assert not any("@" in t for t in second.outputs)  # no fold task ran
    np.testing.assert_equal(metrics(second), metrics(first))
    np.testing.assert_equal(
        metrics(first), metrics(run(pipeline, gasoline, None))
    )  # cache changes nothing


def test_one_parameter_change_reruns_only_that_node_and_its_dependants(
    gasoline: SpectralDataset, tmp_path: Path
) -> None:
    cache = ResultCache(tmp_path, 10**9)
    run(doc(), gasoline, cache)
    counter = CountingExecutor()
    changed = run(doc(n_lv=5), gasoline, cache, counter)
    assert counter.submitted > 0  # pls and the fold jobs ran
    assert changed.cached == top_level(doc()) - {"pls:fit", "pls:apply", "val:run"}
    np.testing.assert_equal(metrics(changed), metrics(run(doc(n_lv=5), gasoline, None)))
    other_folds = run(doc(k=5), gasoline, cache)
    assert other_folds.cached == top_level(doc()) - {"folds:run", "val:run"}


def test_the_seed_keys_only_what_uses_it(gasoline: SpectralDataset, tmp_path: Path) -> None:
    cache = ResultCache(tmp_path, 10**9)
    run(doc(), gasoline, cache)
    reseeded = run(doc(), gasoline, cache, root_seed=12)
    assert reseeded.cached == top_level(doc()) - {"val:run"}  # validation nodes always key it


class SNV2(SNV):
    """SNV under another id, used only as a nested-CV candidate."""

    block_id = "test.snv2"


class SNV2Bumped(SNV2):
    version = "2.0.0"


def test_a_nested_candidate_block_version_is_in_the_key(
    gasoline: SpectralDataset, tmp_path: Path
) -> None:
    def registry(snv2: type[Block]) -> Registry:
        r = Registry()
        for block in (Source, SNV, PLS, ContiguousBlocks, CrossValidation, GridSearch, NestedCV, snv2):  # fmt: skip
            r.register(block)
        return r

    candidate: dict[str, Any] = {"block_id": "test.snv2", "params": {}}
    params: dict[str, Any] = {**VARIANTS["nested"][1], "search_space": [[None, candidate]]}
    cache = ResultCache(tmp_path, 10**9)
    run(doc("validate.nested_cv", params), gasoline, cache, registry=registry(SNV2))
    bumped = run(doc("validate.nested_cv", params), gasoline, cache, registry=registry(SNV2Bumped))
    assert "folds:run" in bumped.cached
    assert "val:run" not in bumped.cached


def test_a_failing_cache_is_a_miss_not_a_failed_run(
    gasoline: SpectralDataset, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    cache = ResultCache(tmp_path, 10**9)
    first = run(doc(), gasoline, cache)

    def broken(*_: object) -> None:
        raise OSError("locked")

    monkeypatch.setattr(cache, "get", broken)
    monkeypatch.setattr(cache, "put", broken)
    again = run(doc(), gasoline, cache)
    assert again.cached == frozenset()
    np.testing.assert_equal(metrics(again), metrics(first))


def test_source_keys_must_match_the_sources(gasoline: SpectralDataset, tmp_path: Path) -> None:
    compiled = compile_pipeline(doc(), REGISTRY)
    with pytest.raises(ValueError, match="source_keys"):
        run_pipeline(compiled, doc(), REGISTRY, {"src": {"spectra": gasoline}}, CountingExecutor(),
                     root_seed=1, cache=ResultCache(tmp_path, 10**9))  # fmt: skip


def test_a_budget_below_two_jobs_runs_them_one_at_a_time(
    gasoline: SpectralDataset, tmp_path: Path
) -> None:
    wide = CountingExecutor(workers=4)
    run(doc(), gasoline, None, wide)
    assert wide.peak > 1
    narrow = CountingExecutor(workers=4)
    budget = 3 * gasoline.X.nbytes  # each job is estimated at 2 x the source bytes
    out = run(doc(), gasoline, ResultCache(tmp_path, 10**9), narrow, memory_budget_bytes=budget)
    assert narrow.peak == 1
    np.testing.assert_equal(metrics(out), metrics(run(doc(), gasoline, None)))


def _same(a: object, b: object) -> None:
    if isinstance(a, np.ndarray):
        x, y = cast(NDArray[Any], a), cast(NDArray[Any], b)
        np.testing.assert_array_equal(x, y)
        assert x.dtype == y.dtype
    elif isinstance(a, SpectralDataset | FoldSet | Results | Fold | Axis | Spatial | State):
        assert type(a) is type(b)
        for name in a.__dataclass_fields__ if hasattr(a, "__dataclass_fields__") else ("values", "arrays"):  # fmt: skip
            _same(getattr(a, name), getattr(b, name))
    elif hasattr(a, "items"):  # dict or read-only mapping
        mapping = cast(dict[str, Any], a)
        assert set(mapping) == set(cast(dict[str, Any], b))
        for k in mapping:
            _same(mapping[k], cast(dict[str, Any], b)[k])
    elif isinstance(a, tuple | list):
        for x, y in zip(cast(list[Any], a), cast(list[Any], b), strict=True):
            _same(x, y)
    elif isinstance(a, float) and np.isnan(a):
        assert isinstance(b, float)
        assert np.isnan(b)
    else:
        assert a == b, (a, b)


def test_codec_round_trips_every_output_type_with_its_warnings() -> None:
    data = SpectralDataset(
        [[1.0, np.nan], [3.0, 4.0]],
        Axis([1000.0, 1002.0], "cm-1"),
        signal_unit="absorbance",
        sample_ids=["a", "b"],
        row_index=[7, 3],
        source_id="ds_1",
        group_ids=["g1", "g1"],
        y=[[1.5], [2.5]],
        y_columns=["fat"],
        y_units=["%"],
        classes=["x", "y"],
        class_column="kind",
        metadata={"batch": np.array([1, 2]), "site": np.array(["n", "s"])},
        spatial=Spatial(1, 4, [0, 3], "cube_1"),
        history=["SNV(ddof=1)"],
    )
    folds = FoldSet("kfold", "ds_1", 2, (Fold(0, 0, [7], [3]), Fold(1, 0, [3], [7])), False, 4)
    results = Results(
        "cv",
        {"rmsecv": 0.5, "n_lv": 3},
        "%",
        {"y_pred": np.array([1.0, 2.0]), "sample_id": np.array(["a", "b"])},
        None,
        True,
        {"curve": [1.0, 0.5], "sd": float("nan")},
    )
    found = (VibeChemWarning("BLOCK_X", {"n": 2}), UserWarning("plain"))
    for value in (data, folds, results, State({"a": [1]}, {"w": np.ones(3)}), {"y": np.ones(2)}, None):  # fmt: skip
        back, notes = decode(encode(value, found))
        _same(value, back)
        assert [str(w) for w in notes] == [str(w) for w in found]
        assert isinstance(notes[0], VibeChemWarning)
        assert notes[0].code == "BLOCK_X"


def test_values_the_codec_cannot_store_raise() -> None:
    with pytest.raises(TypeError):
        encode(object())
    with pytest.raises(TypeError):
        encode({"labels": np.array(["a", None], dtype=object)})
