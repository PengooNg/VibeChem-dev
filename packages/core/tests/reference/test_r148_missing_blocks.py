# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/reference/test_r148_missing_blocks.py
"""Reference-report rows for the nine blocks missing from R148.

Every ``assert_reference`` row compares a VibeChem block output with an
independent calculation (direct NumPy/SciPy, hand counts, or the published
DD-SIMCA expected file), so all nine blocks appear in
``reports/reference_report.md`` when the reference suite runs.
"""

from __future__ import annotations

from typing import Any, cast

import numpy as np
import pytest
from numpy.typing import NDArray
from scipy.interpolate import CubicSpline  # pyright: ignore[reportMissingTypeStubs]

from vibechem_core.block import parse_params
from vibechem_core.blocks.data.average import Average, AverageParams
from vibechem_core.blocks.data.impute import Impute, ImputeParams
from vibechem_core.blocks.data.interpolate import Interpolate, InterpolateParams
from vibechem_core.blocks.data.select import Select, SelectParams
from vibechem_core.blocks.model.simca import SIMCA, SIMCAParams
from vibechem_core.blocks.preprocess.cut import Cut, CutParams
from vibechem_core.blocks.preprocess.shift_scale import ShiftScale, ShiftScaleParams
from vibechem_core.blocks.validate.folds import (
    MonteCarloCV,
    MonteCarloParams,
    RepeatedKFold,
    RepeatedKFoldParams,
)
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.reference_datasets import load_expected, load_reference_dataset
from vibechem_core.testing import assert_close, assert_reference

FOLD_OFFSET = 50  # row_index = position + FOLD_OFFSET


def make_dataset(
    values: Any,
    *,
    axis: Any | None = None,
    axis_unit: Any = "nm",
    signal_unit: Any = "absorbance",
    sample_ids: list[str] | None = None,
    row_offset: int = 0,
    group_ids: list[str] | None = None,
) -> SpectralDataset:
    X = np.asarray(values, dtype=np.float64)
    n, p = int(X.shape[0]), int(X.shape[1])
    if axis is None:
        axis = np.arange(1.0, p + 1.0)
    return SpectralDataset(
        X,
        Axis(np.asarray(axis, dtype=np.float64), axis_unit),
        signal_unit=signal_unit,
        sample_ids=[f"s{i}" for i in range(n)] if sample_ids is None else sample_ids,
        row_index=np.arange(n) + row_offset,
        source_id="ds_test",
        group_ids=group_ids,
    )


def fold_dataset(n: int, groups: list[str] | None = None) -> SpectralDataset:
    return make_dataset(
        np.zeros((n, 2)),
        axis=[1.0, 2.0],
        sample_ids=[f"s{i}" for i in range(n)],
        row_offset=FOLD_OFFSET,
        group_ids=groups,
    )


def olive_dataset() -> SpectralDataset:
    data = load_reference_dataset("olive_oil_ftir")
    groups = data.groups
    assert groups is not None
    return SpectralDataset(
        data.spectra,
        Axis(data.axis, "cm-1"),
        signal_unit="absorbance",
        sample_ids=[str(s) for s in data.sample_ids],
        row_index=np.arange(120),
        source_id="olive_oil_ftir",
        group_ids=[str(g) for g in groups],
        classes=[str(c) for c in data.target],
        class_column="country",
    )


def independent_group_stat(
    X: np.ndarray, groups: list[str], method: str
) -> tuple[np.ndarray, np.ndarray]:
    labels = np.asarray(groups)
    unique = np.unique(labels)
    _, first = np.unique(labels, return_index=True)
    order = unique[np.argsort(first)]
    fn = np.nanmean if method == "mean" else np.nanmedian
    rows = [fn(X[labels == label], axis=0) for label in order]
    return np.vstack(rows), order


# 1. data.average ----------------------------------------------------------------------
def test_average_matches_independent_numpy_group_statistics() -> None:
    data = olive_dataset()
    groups = list(data.group_ids or ())
    for method in ("mean", "median"):
        out = Average().apply(data, parse_params(AverageParams, {"method": method}))
        expected, order = independent_group_stat(data.X, groups, method)
        assert out.sample_ids == tuple(order.tolist())
        assert_close(out.X, expected, rtol=1e-12, atol=1e-12, name=f"average {method}")
        diff = float(np.max(np.abs(out.X - expected)))
        stat_name = "numpy.nanmean" if method == "mean" else "numpy.nanmedian"
        assert_reference(
            method=(f"data.average group {method} (max abs difference from direct NumPy)"),
            dataset="olive_oil_ftir, 60 oil groups",
            actual=diff,
            expected=0.0,
            rtol=0.0,
            atol=1e-12,
            source=f"direct {stat_name} per group from olive_oil_ftir.csv",
        )


# 2. data.impute -----------------------------------------------------------------------
def test_impute_matches_independent_numpy_fills() -> None:
    X = np.array([[1.0, np.nan, 5.0], [3.0, 4.0, np.nan], [np.nan, 6.0, 7.0]])
    data = make_dataset(X, axis=[10.0, 20.0, 30.0], signal_unit="counts")
    for strategy, stat_name in (("mean", "numpy.nanmean"), ("median", "numpy.nanmedian")):
        fill = (np.nanmean if strategy == "mean" else np.nanmedian)(X, axis=0)
        expected = np.where(np.isnan(X), fill, X)
        params = parse_params(ImputeParams, {"strategy": strategy})
        state = Impute().fit(data, params)
        out = Impute().apply(data, params, state)
        assert_close(out.X, expected, rtol=0.0, atol=1e-12, name=f"impute {strategy}")
        assert_reference(
            method=(f"data.impute {strategy} fill (max abs difference from direct NumPy)"),
            dataset="hand calculation 3x3 with NaN",
            actual=float(np.max(np.abs(out.X - expected))),
            expected=0.0,
            rtol=0.0,
            atol=1e-12,
            source=f"direct {stat_name} per column on the same 3x3 matrix",
        )

    params = parse_params(ImputeParams, {"strategy": "constant", "fill_value": -2.5})
    state = Impute().fit(data, params)
    out = Impute().apply(data, params, state)
    expected = np.where(np.isnan(X), -2.5, X)
    assert_close(out.X, expected, rtol=0.0, atol=1e-12, name="impute constant")
    assert_reference(
        method="data.impute constant fill (max abs difference from direct fill value)",
        dataset="hand calculation 3x3 with NaN",
        actual=float(np.max(np.abs(out.X - expected))),
        expected=0.0,
        rtol=0.0,
        atol=1e-12,
        source="direct np.where mask fill with constant -2.5",
    )


# 3. data.interpolate ------------------------------------------------------------------
def test_interpolate_matches_numpy_and_scipy() -> None:
    x = np.array([0.0, 1.0, 2.0, 3.0, 4.0])
    X: NDArray[np.float64] = np.vstack([x**2, 3.0 * x - 1.0, x**3 - 2.0 * x**2 + x + 1.0])
    data = make_dataset(X, axis=x.tolist(), axis_unit="index", signal_unit="counts")
    target_axis = [0.5, 1.5, 2.5, 3.5]
    target = make_dataset(
        np.zeros((1, len(target_axis))),
        axis=target_axis,
        axis_unit="index",
        signal_unit="counts",
    )

    linear = Interpolate().apply(data, InterpolateParams(), target_axis=target)
    expected_linear = np.vstack(
        [cast(NDArray[np.float64], np.interp(target_axis, x, row)) for row in X]
    )
    assert_close(linear.X, expected_linear, rtol=0.0, atol=1e-12, name="interpolate linear")
    assert_reference(
        method=("data.interpolate linear (max abs difference from direct numpy.interp)"),
        dataset="hand calculation 3x5 spectra",
        actual=float(np.max(np.abs(linear.X - expected_linear))),
        expected=0.0,
        rtol=0.0,
        atol=1e-12,
        source="direct numpy.interp per row",
    )

    cubic = Interpolate().apply(
        data,
        parse_params(InterpolateParams, {"kind": "cubic"}),
        target_axis=target,
    )
    expected_cubic = np.vstack([CubicSpline(x, row)(target_axis) for row in X])
    assert_close(cubic.X, expected_cubic, rtol=1e-10, atol=1e-10, name="interpolate cubic")
    assert_reference(
        method=("data.interpolate cubic (max abs difference from scipy.interpolate.CubicSpline)"),
        dataset="hand calculation 3x5 spectra",
        actual=float(np.max(np.abs(cubic.X - expected_cubic))),
        expected=0.0,
        rtol=0.0,
        atol=1e-10,
        source="direct scipy.interpolate.CubicSpline (default not-a-knot) per row",
    )


# 4. data.select -----------------------------------------------------------------------
def test_select_matches_direct_numpy_indexing() -> None:
    X = np.arange(20, dtype=np.float64).reshape(4, 5)
    axis = np.array([5.0, 10.0, 15.0, 20.0, 25.0])
    data = make_dataset(X, axis=axis.tolist(), sample_ids=["a", "b", "c", "d"])

    included = Select().apply(
        data,
        parse_params(
            SelectParams,
            {
                "row_mode": "include",
                "row_sample_ids": "d, b",
                "column_mode": "include",
                "column_ranges": [[10.0, 20.0]],
            },
        ),
    )
    row_mask = np.array([False, True, False, True])
    col_mask = (axis >= 10.0) & (axis <= 20.0)
    expected_include = X[np.ix_(row_mask, col_mask)]
    assert included.sample_ids == ("b", "d")
    assert_close(included.X, expected_include, rtol=0.0, atol=0.0, name="select include")
    assert_reference(
        method=("data.select include rows/columns (max abs difference from direct NumPy indexing)"),
        dataset="hand calculation 4x5",
        actual=float(np.max(np.abs(included.X - expected_include))),
        expected=0.0,
        rtol=0.0,
        atol=0.0,
        source="direct boolean mask indexing X[np.ix_(row_mask, col_mask)]",
    )

    excluded = Select().apply(
        data,
        parse_params(
            SelectParams,
            {
                "row_mode": "exclude",
                "row_sample_ids": "a",
                "column_mode": "exclude",
                "column_ranges": [[15.0, 25.0]],
            },
        ),
    )
    expected_exclude = X[
        np.ix_(np.array([False, True, True, True]), ~((axis >= 15.0) & (axis <= 25.0)))
    ]
    assert excluded.sample_ids == ("b", "c", "d")
    assert_close(excluded.X, expected_exclude, rtol=0.0, atol=0.0, name="select exclude")
    assert_reference(
        method=("data.select exclude rows/columns (max abs difference from direct NumPy indexing)"),
        dataset="hand calculation 4x5",
        actual=float(np.max(np.abs(excluded.X - expected_exclude))),
        expected=0.0,
        rtol=0.0,
        atol=0.0,
        source="direct boolean mask indexing X[np.ix_(~row_mask, ~col_mask)]",
    )


# 5. preprocess.cut --------------------------------------------------------------------
def test_cut_matches_direct_numpy_mask_on_both_axis_orders() -> None:
    ascending = np.array([10.0, 20.0, 30.0, 40.0, 50.0, 60.0])
    X = np.arange(12, dtype=np.float64).reshape(2, 6) + 1.0
    for label, axis in (("ascending", ascending), ("descending", ascending[::-1])):
        data = make_dataset(X, axis=axis.tolist(), axis_unit="cm-1")
        out = Cut().apply(data, parse_params(CutParams, {"ranges": [[20.0, 40.0]]}))
        mask = (axis >= 20.0) & (axis <= 40.0)
        expected = X[:, mask]
        assert_close(out.X, expected, rtol=0.0, atol=0.0, name=f"cut {label}")
        assert_close(out.axis.values, axis[mask], rtol=0.0, atol=0.0, name=f"cut axis {label}")
        assert_reference(
            method=(
                f"preprocess.cut inclusive [20, 40] on {label} cm-1 axis "
                "(max abs difference from direct NumPy mask)"
            ),
            dataset=f"hand calculation 2x6 {label} cm-1",
            actual=float(np.max(np.abs(out.X - expected))),
            expected=0.0,
            rtol=0.0,
            atol=0.0,
            source="direct inclusive boolean mask (lo <= axis <= hi)",
        )


# 6. preprocess.shift_scale ------------------------------------------------------------
def test_shift_scale_matches_direct_linear_transform() -> None:
    gas = load_reference_dataset("gasoline_nir")
    X = gas.spectra[:5]
    data = make_dataset(
        X,
        axis=gas.axis,
        axis_unit="nm",
        sample_ids=[str(s) for s in gas.sample_ids[:5]],
    )
    out = ShiftScale().apply(data, parse_params(ShiftScaleParams, {"offset": -1.25, "scale": 2.5}))
    expected = 2.5 * X - 1.25
    assert_close(out.X, expected, rtol=1e-12, atol=1e-12, name="shift/scale")
    assert_reference(
        method=("preprocess.shift_scale a*X + b (max abs difference from direct numpy expression)"),
        dataset="gasoline_nir rows 1-5, scale=2.5, offset=-1.25",
        actual=float(np.max(np.abs(out.X - expected))),
        expected=0.0,
        rtol=0.0,
        atol=1e-12,
        source="direct numpy a * X + b with a=2.5, b=-1.25",
    )


# 7. model.simca -----------------------------------------------------------------------
@pytest.mark.filterwarnings("ignore:BLOCK_SIMCA_REJECTS_OWN")
def test_simca_logs_published_ddsimca_reference_values() -> None:
    data = olive_dataset()
    ref = load_expected("olive_oil_ftir_simca")
    classes_ref = cast(dict[str, dict[str, Any]], ref["classes"])
    for alpha in (0.05, 0.01):
        params = parse_params(
            SIMCAParams, {"n_components": 3, "acceptance": "dd_simca", "alpha": alpha}
        )
        state = SIMCA().fit(data, params)
        table = SIMCA().apply(data, parse_params(SIMCAParams, {}), state)
        classes = cast(list[str], state.values["classes"])
        a_key = f"{alpha:g}"
        for g, c in enumerate(classes):
            assert_reference(
                method=f"model.simca DD-SIMCA f_crit ({c}, alpha={a_key})",
                dataset="olive_oil_ftir, 3 components",
                actual=float(state.arrays["f_crit"][g]),
                expected=float(classes_ref[c][f"f_crit_alpha_{a_key}"]),
                rtol=1e-10,
                atol=1e-12,
                source=(
                    "ddsimca-py 1.1.0 reference values "
                    "(testdata/expected/olive_oil_ftir_simca.json)"
                ),
            )
        actual_accepted = sum(
            int(np.asarray(table[f"member_{c}"], dtype=bool).sum()) for c in classes
        )
        expected_accepted = sum(
            int(np.asarray(classes_ref[c][f"accepted_alpha_{a_key}"], dtype=bool).sum())
            for c in classes
        )
        assert_reference(
            method=(f"model.simca DD-SIMCA accepted member count (alpha={a_key})"),
            dataset="olive_oil_ftir, 3 components, 4 classes x 120 rows",
            actual=float(actual_accepted),
            expected=float(expected_accepted),
            rtol=0.0,
            atol=0.0,
            source=(
                "ddsimca-py 1.1.0 reference values (testdata/expected/olive_oil_ftir_simca.json)"
            ),
        )


# 8. validate.monte_carlo --------------------------------------------------------------
def test_monte_carlo_matches_hand_split_counts_and_properties() -> None:
    ds = fold_dataset(12)
    params = parse_params(MonteCarloParams, {"n_splits": 8, "test_fraction": 0.25, "seed": 5})
    first = MonteCarloCV().apply(ds, params)
    second = MonteCarloCV().apply(ds, params)

    assert_reference(
        method="validate.monte_carlo split count (n_splits=8)",
        dataset="hand calculation 12 rows, test_fraction=0.25",
        actual=float(len(first.folds)),
        expected=8.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: 8 splits = 0.25 x 12 test rows (3 of 12) each",
    )
    assert_reference(
        method="validate.monte_carlo 25% test split size (3 of 12) count",
        dataset="hand calculation 12 rows, test_fraction=0.25",
        actual=float(sum(1 for f in first.folds if f.validation.size == 3)),
        expected=8.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: each of 8 splits holds 3 validation rows",
    )
    assert_reference(
        method="validate.monte_carlo train/validation split size count (9/3)",
        dataset="hand calculation 12 rows, test_fraction=0.25",
        actual=float(sum(1 for f in first.folds if f.train.size == 9 and f.validation.size == 3)),
        expected=8.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: each split is 9 train + 3 validation rows",
    )
    disjoint_violations = sum(
        int(np.intersect1d(f.train, f.validation).size > 0) for f in first.folds
    )
    assert_reference(
        method="validate.monte_carlo train/validation overlap violations",
        dataset="hand calculation 12 rows, test_fraction=0.25",
        actual=float(disjoint_violations),
        expected=0.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: train and validation rows are disjoint sets",
    )
    deterministic_diffs = sum(
        1
        for fa, fb in zip(first.folds, second.folds, strict=True)
        if not (np.array_equal(fa.train, fb.train) and np.array_equal(fa.validation, fb.validation))
    )
    assert_reference(
        method="validate.monte_carlo repeated-run fold differences (seed 5)",
        dataset="hand calculation 12 rows, test_fraction=0.25",
        actual=float(deterministic_diffs),
        expected=0.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: same seed and parameters give identical splits",
    )

    groups = [f"g{i // 2}" for i in range(12)]
    gds = fold_dataset(12, groups)
    gparams = parse_params(
        MonteCarloParams,
        {"n_splits": 10, "size_by": "count", "n_test": 2, "group_aware": True},
    )
    gfolds = MonteCarloCV().apply(gds, gparams)
    pos_of = {int(r): i for i, r in enumerate(gds.row_index.tolist())}
    two_group_splits = 0
    group_overlap_pairs = 0
    for f in gfolds.folds:
        tr_g = {groups[pos_of[int(r)]] for r in f.train.tolist()}
        va_g = {groups[pos_of[int(r)]] for r in f.validation.tolist()}
        group_overlap_pairs += len(tr_g & va_g)
        if len(va_g) == 2 and f.validation.size == 4:
            two_group_splits += 1
    assert_reference(
        method="validate.monte_carlo group-aware split count (10 splits, 2 of 6 groups)",
        dataset="hand calculation 12 rows, 6 groups of 2",
        actual=float(len(gfolds.folds)),
        expected=10.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: 10 group-aware splits, 2 validation groups (4 rows) each",
    )
    assert_reference(
        method="validate.monte_carlo group-aware 4-row split count",
        dataset="hand calculation 12 rows, 6 groups of 2",
        actual=float(two_group_splits),
        expected=10.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: each split holds 2 whole groups = 4 validation rows",
    )
    assert_reference(
        method="validate.monte_carlo group-aware train/validation group overlap pairs",
        dataset="hand calculation 12 rows, 6 groups of 2",
        actual=float(group_overlap_pairs),
        expected=0.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: no group appears in both train and validation",
    )


# 9. validate.repeated_kfold -----------------------------------------------------------
def test_repeated_kfold_matches_hand_fold_counts_and_coverage() -> None:
    ds = fold_dataset(7)
    params = parse_params(RepeatedKFoldParams, {"k": 3, "repeats": 2, "seed": 11})
    folds = RepeatedKFold().apply(ds, params)
    again = RepeatedKFold().apply(ds, params)
    other_seed = RepeatedKFold().apply(
        ds, parse_params(RepeatedKFoldParams, {"k": 3, "repeats": 2, "seed": 12})
    )

    assert folds.n_folds == 3
    assert folds.n_repeats == 2
    assert_reference(
        method="validate.repeated_kfold total fold count (k=3 x repeats=2)",
        dataset="hand calculation 7 rows",
        actual=float(len(folds.folds)),
        expected=6.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: k x repeats = 3 x 2 = 6 folds",
    )

    coverage_misses = 0
    duplicate_rows = 0
    for repeat in range(2):
        rep = [f for f in folds.folds if f.repeat == repeat]
        validated = np.concatenate([f.validation for f in rep])
        coverage_misses += int(np.setdiff1d(ds.row_index, validated).size)
        duplicate_rows += int(validated.size - np.unique(validated).size)
    assert_reference(
        method="validate.repeated_kfold validation coverage misses per repeat",
        dataset="hand calculation 7 rows",
        actual=float(coverage_misses),
        expected=0.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: each repeat validates every one of the 7 rows",
    )
    assert_reference(
        method="validate.repeated_kfold duplicate validation rows per repeat",
        dataset="hand calculation 7 rows",
        actual=float(duplicate_rows),
        expected=0.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: each row is validated exactly once per repeat",
    )
    partition_violations = sum(
        1
        for f in folds.folds
        if sorted(np.concatenate([f.train, f.validation]).tolist()) != ds.row_index.tolist()
    )
    assert_reference(
        method="validate.repeated_kfold train+validation partition violations",
        dataset="hand calculation 7 rows",
        actual=float(partition_violations),
        expected=0.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: train and validation together hold all 7 rows",
    )
    deterministic_diffs = sum(
        1
        for fa, fb in zip(folds.folds, again.folds, strict=True)
        if not (np.array_equal(fa.train, fb.train) and np.array_equal(fa.validation, fb.validation))
    )
    assert_reference(
        method="validate.repeated_kfold repeated-run fold differences (seed 11)",
        dataset="hand calculation 7 rows",
        actual=float(deterministic_diffs),
        expected=0.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: same seed and parameters give identical folds",
    )
    other_seed_diffs = sum(
        1
        for fa, fb in zip(folds.folds, other_seed.folds, strict=True)
        if not (np.array_equal(fa.train, fb.train) and np.array_equal(fa.validation, fb.validation))
    )
    assert other_seed_diffs > 0
    assert_reference(
        method="validate.repeated_kfold differing folds at seed 11 vs 12 (count > 0 check)",
        dataset="hand calculation 7 rows",
        actual=float(int(other_seed_diffs > 0)),
        expected=1.0,
        rtol=0.0,
        atol=0.0,
        source="hand expectation: a different seed changes the shuffled folds",
    )
