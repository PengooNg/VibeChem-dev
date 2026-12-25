# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/test_stage1_3_search_perm.py
"""Stage 1.3: T3 (default grid search on few cores) and R135 (a shuffled round of
``validate.permutation`` whose variable selection keeps nothing)."""

from __future__ import annotations

import math
import warnings
from typing import Any

import numpy as np
import pytest

from vibechem_core.block import parse_params
from vibechem_core.blocks import default_registry
from vibechem_core.blocks.model.pls import PLS, PLSParams
from vibechem_core.blocks.model.plsda import PLSDAParams
from vibechem_core.blocks.select import BLOCK_SELECTION_EMPTY
from vibechem_core.blocks.select.jackknife import Jackknife
from vibechem_core.blocks.select.selectivity_ratio import SelectivityRatio
from vibechem_core.blocks.validate.cv import FoldRun
from vibechem_core.blocks.validate.folds import ContiguousBlocks, FoldParams
from vibechem_core.blocks.validate.grid_search import (
    DEFAULT_SEARCH_SPACE,
    VALIDATION_SEARCH_PARALLEL_ONLY,
    GridSearchParams,
    candidate_chains,
    check_search_size,
    check_serial,
    effective_jobs,
)
from vibechem_core.blocks.validate.permutation import (
    PermutationBaseline,
    PermutationParams,
    PermutationScore,
    PermutationTest,
    permute_target,
    score_calibration,
    score_cv_runs,
    score_round,
    target_correlation,
)
from vibechem_core.data import Axis, FoldSet, Results, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning

SELECTORS = [Jackknife, SelectivityRatio]
N_LV = 3


# --- T3: the default search must start on any computer ---


@pytest.mark.parametrize("cores", [1, 2, 4, 8, 11, 12, 32])
@pytest.mark.parametrize("n_jobs", [None, 1, -1])
def test_default_search_starts_on_any_core_count(cores: int, n_jobs: int | None) -> None:
    n = len(candidate_chains(DEFAULT_SEARCH_SPACE, default_registry()))
    m = PLSDAParams().n_components  # the largest default of a model with an LV sweep
    assert (n, m) == (252, 20)
    params = parse_params(GridSearchParams, {} if n_jobs is None else {"n_jobs": n_jobs})
    workers = effective_jobs(params.n_jobs, cores)

    check_search_size(n, m)
    warning = check_serial(n * m, workers)  # must not raise
    if workers == 1:
        assert warning is None
    else:
        assert warning is not None
        assert warning.code == VALIDATION_SEARCH_PARALLEL_ONLY


def test_size_caps_do_not_depend_on_the_workers() -> None:
    check_search_size(1000, 50)
    assert check_serial(50_000, 1) is None
    for n, m, reason in ((1001, 1, "too_many_candidates"), (1000, 51, "search_too_large")):
        with pytest.raises(ParamError) as err:
            check_search_size(n, m)
        assert err.value.params["reason"] == reason


# --- R135: an empty selection fails the shuffled round, not the test ---


def _dataset(n: int = 40, p: int = 10, seed: int = 42) -> SpectralDataset:
    rng = np.random.default_rng(seed)
    conc = rng.normal(size=n)  # one analyte: a real relation both selectors find
    X = np.outer(conc, np.linspace(0.5, 1.5, p)) + rng.normal(scale=0.2, size=(n, p))
    y = (conc + rng.normal(scale=0.05, size=n))[:, None]
    return SpectralDataset(
        X,
        Axis(np.linspace(1000.0, 1000.0 + p - 1, p), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64),
        source_id="ds_perm",
        y=y,
        y_columns=["conc"],
        y_units=["%"],
    )


def _fit(selector: Any, train: SpectralDataset, val: SpectralDataset) -> tuple[Any, Any]:
    """Selection + PLS fitted on ``train`` (as the engine refits them) and ``val`` selected."""
    block, params = selector(), parse_params(selector.params_type, {})
    state = block.fit(train, params)
    chosen = block.apply(spectra=train, state=state, params=params)["spectra"]
    pls = PLS().fit(chosen, PLSParams(n_components=N_LV, n_components_mode="search_max"))
    return pls, block.apply(spectra=val, state=state, params=params)["spectra"]


def _scores(
    selector: Any, ds: SpectralDataset, folds: FoldSet, params: PermutationParams
) -> tuple[float, float]:
    full, full_in = _fit(selector, ds, ds)
    runs = [FoldRun(f, *_fit(selector, ds.rows(f.train), ds.rows(f.validation))) for f in folds.folds]  # fmt: skip
    return (
        score_calibration(full, full_in, N_LV)[0],
        score_cv_runs(full, folds, runs, N_LV, params)[0],
    )


def _apply(base: PermutationBaseline, scores: list[PermutationScore]) -> tuple[Results, list[Any]]:
    unused: Any = None  # with a baseline, apply reads neither model, folds nor spectra
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        out = PermutationTest().apply(
            unused, unused, PermutationParams(n_permutations=len(scores)), [], unused, scores,
            baseline=base,
        )  # fmt: skip
    return out, [w.message for w in caught if isinstance(w.message, VibeChemWarning)]


@pytest.mark.parametrize("selector", SELECTORS)
def test_permutation_completes_when_shuffled_rounds_select_nothing(selector: Any) -> None:
    ds = _dataset()
    folds = ContiguousBlocks().apply(ds, FoldParams(k=4))
    params = PermutationParams(n_permutations=8)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        train, cv = _scores(selector, ds, folds, params)
        rounds: list[PermutationScore] = []
        for b in range(8):
            shuffled, _ = permute_target(ds, np.random.default_rng(b))
            corr = target_correlation(ds, shuffled, is_classification=False)
            rounds.append(score_round(corr, lambda s=shuffled: _scores(selector, s, folds, params)))

    empty = [r for r in rounds if r.empty_selection]
    assert empty, "the shuffled y must leave at least one round without a variable"
    assert all(math.isnan(r.score_cv) and math.isnan(r.score_train) for r in empty)

    out, found = _apply(PermutationBaseline(N_LV, train, cv, "r2", False), rounds)
    assert out.metrics["p_value"] == pytest.approx(1 / 9, abs=1e-12)
    assert [(w.code, dict(w.params)) for w in found] == [
        (BLOCK_SELECTION_EMPTY, {"count": len(empty), "n_permutations": 8})
    ]


def test_failed_rounds_count_in_the_p_value_by_hand() -> None:
    nan = float("nan")
    base = PermutationBaseline(2, 0.9, 0.5, "r2", False)
    scored = [PermutationScore(0.1, 0.3, 0.6), PermutationScore(0.2, 0.2, 0.1)]
    failed = [PermutationScore(0.3, nan, nan, empty_selection=True)] * 2

    # 4 rounds, one scored round >= 0.5, the 2 failed ones did not reach it: (1 + 1) / (4 + 1)
    out, found = _apply(base, scored + failed)
    assert out.metrics["p_value"] == pytest.approx(2 / 5, abs=1e-12)
    assert out.metrics["p_value_train"] == pytest.approx(1 / 5, abs=1e-12)
    assert out.metrics["n_permutations"] == 4.0
    assert len(found) == 1

    # every shuffled round failed: the real model beats all of them
    out, _ = _apply(base, failed)
    assert out.metrics["p_value"] == pytest.approx(1 / 3, abs=1e-12)

    # an undefined score of another kind stays excluded, without this warning
    out, found = _apply(base, [*scored, PermutationScore(0.3, nan, nan)])
    assert out.metrics["p_value"] == pytest.approx(2 / 3, abs=1e-12)
    assert found == []


def test_only_an_empty_selection_is_a_failed_round() -> None:
    def boom() -> tuple[float, float]:
        raise BlockInputError("BLOCK_MISSING_VALUES", {"port_id": "spectra"})

    with pytest.raises(BlockInputError) as err:
        score_round(0.1, boom)
    assert err.value.code == "BLOCK_MISSING_VALUES"


@pytest.mark.filterwarnings("ignore")  # BLOCK_PLS_EQUIVALENT_MLR: one LV on one variable
def test_a_round_that_keeps_fewer_variables_than_n_lv_is_scored() -> None:
    ds = _dataset()
    folds = ContiguousBlocks().apply(ds, FoldParams(k=4))
    narrow = ds.with_X(ds.X[:, :1], axis=Axis(ds.axis.values[:1], "nm"))
    fixed = PLSParams(n_components=1, n_components_mode="fixed")
    runs = [FoldRun(f, PLS().fit(narrow.rows(f.train), fixed), narrow.rows(f.validation)) for f in folds.folds]  # fmt: skip
    full = PLS().fit(narrow, fixed)
    params = PermutationParams()
    # one variable = one LV at most: the round is scored there, as score_calibration does
    assert score_cv_runs(full, folds, runs, 4, params) == score_cv_runs(
        full, folds, runs, 1, params
    )
