# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/validate/test_permutation.py
"""Tests for ``validate.permutation`` (T6.05b, METHODS.md#permutation-test)."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pytest
from scipy.stats import linregress, spearmanr  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

import vibechem_core.blocks.validate.permutation as permutation_module
from vibechem_core.blocks.explore.pca import PCA, PCAParams
from vibechem_core.blocks.model.pls import PLS, PLSParams
from vibechem_core.blocks.model.plsda import PLSDA, PLSDAParams
from vibechem_core.blocks.validate.cv import FoldRun
from vibechem_core.blocks.validate.folds import ContiguousBlocks, FoldParams
from vibechem_core.blocks.validate.permutation import (
    PermutationParams,
    PermutationScore,
    PermutationTest,
    intercept_line,
    permutation_p_value,
    permute_target,
    prepare_permutation,
    score_calibration,
    score_cv_runs,
    target_correlation,
)
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError
from vibechem_core.testing import assert_close, assert_reference


def _regression_dataset(n: int = 30, p: int = 10, seed: int = 42) -> SpectralDataset:
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, p))
    beta = np.zeros(p)
    beta[:3] = [2.0, -1.5, 1.0]
    y = (X @ beta + rng.normal(scale=0.1, size=n))[:, None]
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


def _classification_dataset(n: int = 30, p: int = 8, seed: int = 7) -> SpectralDataset:
    rng = np.random.default_rng(seed)
    half = n // 2
    X0 = rng.normal(loc=-1.5, scale=0.5, size=(half, p))
    X1 = rng.normal(loc=1.5, scale=0.5, size=(n - half, p))
    X = np.vstack([X0, X1])
    classes = ["A"] * half + ["B"] * (n - half)
    return SpectralDataset(
        X,
        Axis(np.linspace(900.0, 900.0 + p - 1, p), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"c{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64),
        source_id="ds_cls",
        classes=classes,
        class_column="group",
    )


def test_p_value_matches_hand_calculation_reference() -> None:
    """Reference test (Phipson & Smyth 2010): p = (1 + count(s_b >= s_0)) / (B + 1)."""
    # Original score 0.80; 9 permuted scores with 2 >= 0.80 (0.80 tie and 0.90 higher) -> (1+2)/(9+1) = 0.3
    permuted = [0.10, -0.20, 0.50, 0.80, 0.90, 0.05, 0.30, -0.05, 0.40]
    p = permutation_p_value(0.80, permuted)
    assert_reference(
        method="permutation_p_value",
        dataset="hand calculation (B=9, 2 >= s0 incl. tie)",
        actual=p,
        expected=0.3,
        rtol=0.0,
        atol=1e-12,
        source="Phipson & Smyth (2010), p = (1 + b) / (B + 1) = 3 / 10",
    )

    # Minimum p-value when no permutation beats or ties original: 1 / (B + 1)
    p_min = permutation_p_value(0.95, [0.1, 0.2, 0.3, 0.4])
    assert_reference(
        method="permutation_p_value_min",
        dataset="hand calculation (B=4, 0 >= s0)",
        actual=p_min,
        expected=0.2,
        rtol=0.0,
        atol=1e-12,
        source="Phipson & Smyth (2010), p_min = 1 / (B + 1) = 1 / 5",
    )


def test_p_value_handles_non_finite_values() -> None:
    assert math.isnan(permutation_p_value(float("nan"), [0.1, 0.2]))
    assert math.isnan(permutation_p_value(0.5, [float("nan"), float("nan")]))
    # One NaN permutation ignored -> 2 finite permutations, 1 >= 0.5 -> (1 + 1) / (2 + 1)
    assert_close(
        permutation_p_value(0.5, [0.1, float("nan"), 0.6]), 2.0 / 3.0, rtol=0.0, atol=1e-12
    )


def test_intercept_line_matches_hand_calculation_and_scipy() -> None:
    """Reference test (Lindgren 1996 / o3): line through (1, s0) and (mean(r_perm), mean(s_perm))."""
    correlations = np.array([1.0, 0.2, 0.4, 0.0, 0.2])  # mean(perm) = 0.2
    scores = np.array([0.9, 0.1, 0.2, -0.1, 0.2])  # mean(perm) = 0.1
    # Slope = (0.9 - 0.1) / (1.0 - 0.2) = 1.0; intercept = 0.9 - 1.0 * 1.0 = -0.1
    intercept, slope = intercept_line(correlations, scores)
    assert_reference(
        method="permutation_intercept",
        dataset="hand calculation (x0=1, y0=0.9, x_bar=0.2, y_bar=0.1)",
        actual=intercept,
        expected=-0.1,
        rtol=0.0,
        atol=1e-12,
        source="Exact 2-point line through (1, s0) and (mean(r), mean(s))",
    )
    assert_reference(
        method="permutation_slope",
        dataset="hand calculation (x0=1, y0=0.9, x_bar=0.2, y_bar=0.1)",
        actual=slope,
        expected=1.0,
        rtol=0.0,
        atol=1e-12,
        source="Exact 2-point line through (1, s0) and (mean(r), mean(s))",
    )
    lr: Any = linregress(
        [correlations[0], float(np.mean(correlations[1:]))],
        [scores[0], float(np.mean(scores[1:]))],
    )
    assert_close(intercept, float(lr.intercept), rtol=0.0, atol=1e-12)
    assert_close(slope, float(lr.slope), rtol=0.0, atol=1e-12)


def test_intercept_line_returns_nan_when_x_degenerate() -> None:
    intercept, slope = intercept_line(np.array([1.0, 1.0]), np.array([0.8, 0.8]))
    assert math.isnan(intercept)
    assert math.isnan(slope)


def test_target_correlation_matches_scipy_spearman_and_binary_identity() -> None:
    ds = _regression_dataset(n=12, p=4, seed=1)
    perm, _ = permute_target(ds, np.random.default_rng(123))
    r = target_correlation(ds, perm, is_classification=False)
    assert ds.y is not None
    assert perm.y is not None
    sp_reg: Any = spearmanr(ds.y[:, 0], perm.y[:, 0])
    assert_close(r, abs(float(sp_reg.statistic)), rtol=0.0, atol=1e-12)
    assert_close(target_correlation(ds, ds, is_classification=False), 1.0, rtol=0.0, atol=1e-12)

    cls_ds = _classification_dataset(n=12, p=4, seed=2)
    cls_perm, _ = permute_target(cls_ds, np.random.default_rng(456))
    r_cls = target_correlation(cls_ds, cls_perm, is_classification=True)
    y_bin = np.array([1.0 if c == "B" else 0.0 for c in cls_ds.classes or ()])
    y_bin_p = np.array([1.0 if c == "B" else 0.0 for c in cls_perm.classes or ()])
    sp_cls: Any = spearmanr(y_bin, y_bin_p)
    assert_close(r_cls, abs(float(sp_cls.statistic)), rtol=0.0, atol=1e-12)
    assert_close(
        target_correlation(cls_ds, cls_ds, is_classification=True), 1.0, rtol=0.0, atol=1e-12
    )


def test_permute_target_preserves_spectra_and_row_index() -> None:
    ds = _regression_dataset(n=20, p=5, seed=3)
    perm, order = permute_target(ds, np.random.default_rng(99))
    assert np.array_equal(perm.X, ds.X)
    assert np.array_equal(perm.row_index, ds.row_index)
    assert perm.sample_ids == ds.sample_ids
    assert perm.y is not None
    assert ds.y is not None
    assert np.array_equal(perm.y, ds.y[order])
    assert not np.array_equal(perm.y, ds.y)


def _grouped(
    groups: list[str] | None, y: list[float] | None = None, classes: list[str] | None = None
) -> SpectralDataset:
    n = len(y or classes or ())
    return SpectralDataset(
        np.zeros((n, 2)),
        Axis([1.0, 2.0], "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64),
        source_id="ds_groups",
        group_ids=groups,
        y=None if y is None else np.array(y)[:, None],
        y_columns=[] if y is None else ["y"],
        y_units=[] if y is None else [""],
        classes=classes,
        class_column=None if classes is None else "cls",
    )


def test_replicates_get_one_shuffled_response_whatever_the_group_sizes() -> None:
    """R143 a: one draw per group, given to all its rows; every group's response is used once."""
    groups = [*"aaabbcccccdeee"]
    value = {"a": 1.0, "b": 2.0, "c": 3.0, "d": 4.0, "e": 5.0}
    ds = _grouped(groups, [value[g] for g in groups])
    seen: set[tuple[float, ...]] = set()
    for seed in range(200):
        perm, order = permute_target(ds, np.random.default_rng(seed))
        assert perm.y is not None
        assert ds.y is not None
        assert np.array_equal(perm.y, ds.y[order])
        got = {g: {float(v) for v in perm.y[np.array(groups) == g, 0]} for g in value}
        assert all(len(v) == 1 for v in got.values())
        assert sorted(next(iter(v)) for v in got.values()) == [1.0, 2.0, 3.0, 4.0, 5.0]
        seen.add(tuple(next(iter(got[g])) for g in value))
    assert len(seen) > 90  # of the 5! = 120 orders


def test_groups_with_different_responses_inside_move_whole_and_shuffled() -> None:
    """R143 a: equal sizes keep every value; the order inside changes too, or batches that
    measured the same standards would give the original response again."""
    groups = [g for g in "abc" for _ in range(4)]
    ds = _grouped(groups, [10.0 * i + k for i in range(3) for k in range(4)])
    perm, _ = permute_target(ds, np.random.default_rng(1))
    assert perm.y is not None
    assert ds.y is not None
    assert sorted(perm.y[:, 0]) == sorted(ds.y[:, 0])
    assert all(len({v // 10 for v in perm.y[i : i + 4, 0]}) == 1 for i in (0, 4, 8))
    same = _grouped(groups, [1.0, 2.0, 3.0, 4.0] * 3)
    for seed in range(20):
        moved = permute_target(same, np.random.default_rng(seed))[0]
        assert moved.y is not None
        assert same.y is not None
        assert not np.array_equal(moved.y, same.y)


def test_a_shuffle_never_loses_a_class() -> None:
    """R143 a: class B is one row of a large group; a smaller group could leave it out."""
    groups = [*"aaaaa", *"bcdef"]
    ds = _grouped(groups, classes=["B", *"AAAA", *"AAAAA"])
    for seed in range(50):
        perm, _ = permute_target(ds, np.random.default_rng(seed))
        assert set(perm.classes or ()) == {"A", "B"}


def test_a_shuffle_that_nearly_always_loses_a_class_ends(monkeypatch: pytest.MonkeyPatch) -> None:
    """Twelve large groups with a class of their own among 60 single rows: all twelve must draw
    a large group, about 1 draw in 10^13."""
    groups = [f"g{i}" for i in range(12) for _ in range(30)] + [f"s{i}" for i in range(60)]
    classes = [c for i in range(12) for c in [f"c{i}", *["A"] * 29]] + ["A"] * 60
    ds = _grouped(groups, classes=classes)
    draws = 0
    shuffled = permutation_module._shuffled_rows  # pyright: ignore[reportPrivateUsage]

    def counted(*args: Any) -> Any:
        nonlocal draws
        draws += 1
        assert draws <= 1000, "the loop does not end"
        return shuffled(*args)

    monkeypatch.setattr(permutation_module, "_shuffled_rows", counted)
    perm, order = permute_target(ds, np.random.default_rng(0))
    assert draws == 1000
    assert set(perm.classes or ()) == set(classes)
    assert sorted(order) == list(range(len(groups)))
    # the last resort keeps every group in its place and shuffles the rows inside it
    assert [groups[i] for i in order] == groups
    assert not np.array_equal(order, np.arange(len(groups)))


def test_rows_without_a_replicate_shuffle_as_before() -> None:
    """R143 a: no groups, blank labels and one row per group all give the plain row shuffle."""
    y = list(np.random.default_rng(0).normal(size=12))
    want = np.random.default_rng(7).permutation(12)
    for groups in (None, [""] * 12, [f"g{i}" for i in range(12)]):
        order = permute_target(_grouped(groups, y), np.random.default_rng(7))[1]
        assert np.array_equal(order, want), groups


def test_prepare_and_apply_regression_and_classification() -> None:
    ds = _regression_dataset(n=25, p=6, seed=10)
    folds = ContiguousBlocks().apply(ds, FoldParams(k=5))
    pls_params = PLSParams(n_components=3, n_components_mode="fixed")
    full_state = PLS().fit(ds, pls_params)
    fold_runs = [
        FoldRun(f, PLS().fit(ds.rows(f.train), pls_params), ds.rows(f.validation))
        for f in folds.folds
    ]
    params = PermutationParams(n_permutations=4, seed=0)
    baseline = prepare_permutation(full_state, folds, params, fold_runs, ds)
    assert baseline.n_lv == 3
    assert baseline.score_name == "r2"
    assert not baseline.is_classification
    assert baseline.score_train > 0.95
    assert baseline.score_cv > 0.90

    # Verify standalone calibration and CV scoring helpers match baseline
    s_tr, name_tr = score_calibration(full_state, ds, baseline.n_lv)
    s_cv, name_cv = score_cv_runs(full_state, folds, fold_runs, baseline.n_lv, params)
    assert name_tr == name_cv == "r2"
    assert_close(s_tr, baseline.score_train, rtol=0.0, atol=1e-12)
    assert_close(s_cv, baseline.score_cv, rtol=0.0, atol=1e-12)

    fake_scores = [
        PermutationScore(correlation=0.1, score_train=0.2, score_cv=-0.1),
        PermutationScore(correlation=0.3, score_train=0.3, score_cv=0.0),
        PermutationScore(correlation=0.2, score_train=0.25, score_cv=-0.05),
        PermutationScore(correlation=0.05, score_train=0.15, score_cv=-0.2),
    ]
    results = PermutationTest().apply(
        model=full_state,
        folds=folds,
        params=params,
        fold_runs=fold_runs,
        full_spectra=ds,
        permutation_scores=fake_scores,
        baseline=baseline,
        effective_seed=7,
    )
    assert results.kind == "permutation"
    assert results.predictions is None
    assert results.y_unit is None
    assert_close(results.metrics["p_value"], 1.0 / 5.0, rtol=0.0, atol=1e-12)
    assert_close(results.metrics["p_value_train"], 1.0 / 5.0, rtol=0.0, atol=1e-12)
    assert results.metrics["n_permutations"] == 4.0
    assert results.metrics["n_lv"] == 3.0
    assert len(results.details["correlations"]) == 5
    assert results.details["correlations"][0] == 1.0
    assert results.details["seed"] == 7

    # Classification (PLS-DA) baseline uses AUC
    cls_ds = _classification_dataset(n=24, p=6, seed=11)
    cls_folds = ContiguousBlocks().apply(cls_ds, FoldParams(k=4))
    plsda_params = PLSDAParams(n_components=2, n_components_mode="fixed")
    cls_state = PLSDA().fit(cls_ds, plsda_params)
    cls_runs = [
        FoldRun(f, PLSDA().fit(cls_ds.rows(f.train), plsda_params), cls_ds.rows(f.validation))
        for f in cls_folds.folds
    ]
    cls_base = prepare_permutation(cls_state, cls_folds, params, cls_runs, cls_ds)
    assert cls_base.is_classification
    assert cls_base.score_name == "auc"
    assert cls_base.score_cv > 0.9


def test_non_predictive_model_raises_typed_error() -> None:
    ds = _regression_dataset(n=20, p=6, seed=5)
    folds = ContiguousBlocks().apply(ds, FoldParams(k=4))
    pca_state = PCA().fit(ds, PCAParams(n_components=2))
    with pytest.raises(BlockInputError) as exc_info:
        prepare_permutation(pca_state, folds, PermutationParams(n_permutations=2), [], ds)
    assert exc_info.value.code == "BLOCK_INPUT_REQUIREMENT_MISSING"
