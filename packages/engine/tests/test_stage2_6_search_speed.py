# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage2_6_search_speed.py
"""Large searches (T7.02: A3, A4, A6, R108): planning is linear in the candidates, Cancel stops
it, candidates stay in memory, and the numbers do not change.

The search is the default one: 252 candidates on the 60 gasoline samples, 10 folds."""
# pyright: reportPrivateUsage=false

from __future__ import annotations

import threading
import time
from collections.abc import Callable, Iterator
from concurrent.futures import Future
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.blocks import default_registry
from vibechem_core.blocks.validate.grid_search import DEFAULT_SEARCH_SPACE
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_engine import runners
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.executor import ProcessExecutor
from vibechem_engine.runners import PipelineRun, run_pipeline
from vibechem_engine.runners.cached import RunCache
from vibechem_engine.runners.search import expand_search
from vibechem_engine.runners.shared import Sharer
from vibechem_engine.scheduler import Job, RunResult, run_jobs

REGISTRY = default_registry()
SNV: dict[str, Any] = {"block_id": "preprocess.snv", "params": {}}
AUTO: dict[str, Any] = {"block_id": "preprocess.autoscale", "params": {}}
SMALL: list[Any] = [[None, SNV], [None, AUTO]]
INNER: dict[str, Any] = {"block_id": "validate.kfold", "params": {"k": 3, "shuffle": True}}
KEYS = {"src": {"spectra": "res_" + "5" * 64}}
GRID, NESTED = "validate.grid_search", "validate.nested_cv"
N_DEFAULT = 252

# Recorded with the engine before T7.02 cp6 (commit 1792cf3), same document and seed 3.
BEST, BEST_RMSECV, SUM_RMSECV, SUM_N_LV = 136, 0.19383477787299233, 64.4878677570929, 1266


class Edge(dict[str, Any]):
    """An edge that counts how often any edge is read."""

    reads = 0

    def __getitem__(self, key: str) -> Any:
        Edge.reads += 1
        return super().__getitem__(key)


class Pool(ProcessExecutor):
    """The real worker pool; counts the submitted jobs."""

    submitted = 0

    def submit[R](self, fn: Callable[..., R], /, *args: object) -> Future[R]:
        self.submitted += 1
        return super().submit(fn, *args)


@pytest.fixture(scope="module")
def pool(tmp_path_factory: pytest.TempPathFactory) -> Iterator[Pool]:
    with Pool(4, tmp_path_factory.mktemp("spill")) as executor:
        yield executor


@pytest.fixture(scope="module")
def gasoline() -> SpectralDataset:
    data = load_reference_dataset("gasoline_nir")
    return SpectralDataset(
        data.spectra,
        Axis(data.axis, "nm"),
        signal_unit="absorbance",
        sample_ids=[str(s) for s in data.sample_ids],
        row_index=np.arange(len(data.spectra)),
        source_id="gasoline_nir",
        y=data.target.astype(np.float64)[:, None],
        y_columns=["octane"],
        y_units=["octane number"],
    )


def doc(validation: str = GRID, space: list[Any] | None = None, **params: Any) -> dict[str, Any]:
    """src -> folds; src -> pls -> validation node; ``space=None``: the default 252 candidates."""
    if validation == NESTED:
        params = {"inner_folds": INNER, "search_space": DEFAULT_SEARCH_SPACE.to_json(), **params}
    if space is not None:
        params["search_space"] = space
    nodes = [
        ("src", "data.dataset", {"dataset_id": "gasoline"}),
        ("folds", "validate.contiguous_blocks", {"k": 10}),
        ("pls", "model.pls", {"n_components": 10}),
        ("val", validation, params),
    ]
    edges = [("src", "spectra", "folds", "spectra"), ("src", "spectra", "pls", "spectra"),
             ("pls", "model", "val", "model"), ("folds", "folds", "val", "folds")]  # fmt: skip
    return {
        "nodes": [{"node_id": n, "block_id": b, "params": p} for n, b, p in nodes],
        "edges": [
            {"edge_id": f"e{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
            for i, (a, ap, b, bp) in enumerate(edges)
        ],
    }


def run(
    pipeline: dict[str, Any], data: SpectralDataset, executor: ProcessExecutor, **kwargs: Any
) -> PipelineRun:
    if "cache" in kwargs:
        kwargs["source_keys"] = KEYS
    return run_pipeline(
        compile_pipeline(pipeline, REGISTRY), pipeline, REGISTRY, {"src": {"spectra": data}},
        executor, root_seed=3, **kwargs,
    )  # fmt: skip


def results(out: PipelineRun) -> Results:
    assert out.status == "succeeded", out.errors
    return cast(Results, out.output("val", "results"))


def assert_same(a: Results, b: Results) -> None:
    """Bit for bit: metrics, predictions, candidate table and details."""
    np.testing.assert_equal(dict(a.metrics), dict(b.metrics))
    np.testing.assert_equal(dict(a.details), dict(b.details))
    for x, y in ((a.predictions, b.predictions), (a.candidates, b.candidates)):
        np.testing.assert_equal(dict(x or {}), dict(y or {}))


def expanded(validation: str, n_steps: int | None = None) -> tuple[dict[str, Any], int]:
    """The search's pipeline with its candidates; ``n_steps`` first options of the third slot."""
    space: list[Any] = DEFAULT_SEARCH_SPACE.to_json()  # type: ignore[assignment]
    space = [*space[:2], space[2][:n_steps], space[3]]
    pipeline, search = expand_search(
        doc(validation, space), "val", REGISTRY, max_workers=4, cpu_count=8
    )
    return pipeline, len(search.branches)


@pytest.mark.parametrize("validation", [GRID, NESTED])
def test_planning_is_linear_in_the_candidates(validation: str) -> None:
    reads: dict[int, int] = {}
    for n_steps in (1, None):
        pipeline, n = expanded(validation, n_steps)
        pipeline["edges"] = [Edge(e) for e in pipeline["edges"]]
        Edge.reads = 0
        assert len(compile_pipeline(pipeline, REGISTRY).fold_plans) == n + 1
        reads[n] = Edge.reads
    assert list(reads) == [36, N_DEFAULT]
    # 7 x the candidates, with one step more in most of them; a quadratic plan reads about 50 x
    assert reads[N_DEFAULT] < 1.5 * 7 * reads[36], reads


@pytest.mark.parametrize("validation", [GRID, NESTED])
def test_the_default_search_is_planned_within_a_second(validation: str) -> None:
    pipeline, n = expanded(validation)
    assert n == N_DEFAULT
    started = time.perf_counter()
    compiled = compile_pipeline(pipeline, REGISTRY)
    assert time.perf_counter() - started < 1.0  # about 10 s before
    assert not compiled.issues


PLANNING = {
    "compile": (runners, "compile_pipeline"),  # the candidates are planned
    "keys": (RunCache, "plan"),  # their cache keys are made
    "jobs": (Sharer, "pack"),  # their jobs are built
}


@pytest.mark.parametrize("validation", [GRID, NESTED])
@pytest.mark.parametrize("moment", PLANNING)
def test_cancel_while_a_search_is_prepared_stops_at_once(
    moment: str,
    validation: str,
    gasoline: SpectralDataset,
    pool: Pool,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner, name = PLANNING[moment]
    real = getattr(owner, name)
    cancel = threading.Event()
    pressed: list[float] = []
    calls = [0]

    def press(*args: Any, **kwargs: Any) -> Any:
        calls[0] += 1
        if not pressed:
            pressed.append(time.perf_counter())
            cancel.set()
        return real(*args, **kwargs)

    monkeypatch.setattr(owner, name, press)
    before = pool.submitted
    pipeline = doc(validation)
    out = run(pipeline, gasoline, pool, cache=ResultCache(tmp_path, 10**9), cancel=cancel)
    # A cancelled search stops as soon as the planning call returns (0.63 s on a loaded macOS CI
    # runner); the uncancelled default search takes minutes, so 2 s still separates the two clearly.
    assert time.perf_counter() - pressed[0] < 2.0
    assert out.status == "cancelled"
    assert not out.errors
    assert pool.submitted == before
    assert calls[0] < 20  # not once per candidate


def test_the_default_search_keeps_its_numbers_in_few_jobs_and_files(
    gasoline: SpectralDataset, pool: Pool, tmp_path: Path
) -> None:
    cache = ResultCache(tmp_path, 10**9)
    before = pool.submitted
    found = results(first := run(doc(n_jobs=4), gasoline, pool, cache=cache))
    table = cast(dict[str, Any], found.candidates)
    assert len(table["rmsecv"]) == N_DEFAULT
    assert found.details["best"] == BEST
    np.testing.assert_allclose(table["rmsecv"][BEST], BEST_RMSECV, rtol=1e-9, atol=0)
    np.testing.assert_allclose(table["rmsecv"].sum(), SUM_RMSECV, rtol=1e-9, atol=0)
    assert table["n_lv"].sum() == SUM_N_LV
    # one job for a candidate's full-row tasks and one for its ten folds (about 4000 jobs before)
    assert pool.submitted - before <= 2 * N_DEFAULT + 3
    # folds, the two PLS tasks and the search: no file per candidate (1430 entries before)
    assert len(cache) == 4

    # What comes back per fold is what scoring needs: the model and its validation input
    task = f"pls:fit@val.c{BEST}/f0r0"
    assert task not in first.outputs  # a candidate has its own model node
    kept = {t for t, o in first.outputs.items() if f"@val.c{BEST}/f0r0" in t and o.values}
    assert f"val.c{BEST}.model:fit@val.c{BEST}/f0r0" in kept
    assert len(kept) == 2

    # The stored search covers its candidates: nothing runs, also after a restart
    before = pool.submitted
    again = run(doc(n_jobs=4), gasoline, pool, cache=ResultCache(tmp_path, 10**9))
    assert pool.submitted == before
    assert again.cached >= {f"val.c{i}:run" for i in range(N_DEFAULT)} | {"val:run"}
    assert_same(results(again), found)


@pytest.mark.parametrize("validation", [GRID, NESTED])
def test_workers_and_merged_jobs_change_no_bit(
    validation: str,
    gasoline: SpectralDataset,
    pool: Pool,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pipeline = doc(validation, SMALL, n_jobs=4)
    wide = results(run(pipeline, gasoline, pool))
    with ProcessExecutor(1, tmp_path) as one:
        assert_same(results(run(pipeline, gasoline, one)), wide)
    sizes: list[int] = []

    def spy(jobs: list[Job], *args: Any, **kwargs: Any) -> RunResult:
        sizes.extend(len(cast(Any, j.args[0])) for j in jobs if j.fn is runners.execute_fold)
        return run_jobs(jobs, *args, **kwargs)

    monkeypatch.setattr(runners, "run_jobs", spy)
    monkeypatch.setattr(runners, "_JOBS_PER_WORKER", 1)  # merge the folds of a candidate
    assert_same(results(run(pipeline, gasoline, pool)), wide)
    if validation == GRID:  # a nested node's inner jobs are wrapped, its outer folds never merged
        assert max(sizes) == 10


def test_a_damaged_search_entry_runs_the_candidates_again(
    gasoline: SpectralDataset, pool: Pool, tmp_path: Path
) -> None:
    first = run(doc(space=SMALL), gasoline, pool, cache=ResultCache(tmp_path, 10**9))
    key = first.keys["val:run"]["results"].removeprefix("res_")
    (tmp_path / "entries" / key / "state.json").write_text("{}", encoding="utf-8")
    again = run(doc(space=SMALL), gasoline, pool, cache=ResultCache(tmp_path, 10**9))
    assert "val:run" not in again.cached
    assert_same(results(again), results(first))
