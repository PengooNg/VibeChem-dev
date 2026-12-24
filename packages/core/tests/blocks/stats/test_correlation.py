# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/stats/test_correlation.py
"""Tests for ``stats.correlation`` (docs/METHODS.md#stats-correlation)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    parse_params,
)
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.stats import BLOCK_STATS_INSUFFICIENT_SAMPLES
from vibechem_core.blocks.stats.correlation import CorrelationTest, CorrelationTestParams
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference

# R datasets::mtcars: mpg and wt (32 cars).
MTCARS_MPG = [
    21.0,
    21.0,
    22.8,
    21.4,
    18.7,
    18.1,
    14.3,
    24.4,
    22.8,
    19.2,
    17.8,
    16.4,
    17.3,
    15.2,
    10.4,
    10.4,
    14.7,
    32.4,
    30.4,
    33.9,
    21.5,
    15.5,
    15.2,
    13.3,
    19.2,
    27.3,
    26.0,
    30.4,
    15.8,
    19.7,
    15.0,
    21.4,
]
MTCARS_WT = [
    2.62,
    2.875,
    2.32,
    3.215,
    3.44,
    3.46,
    3.57,
    3.19,
    3.15,
    3.44,
    3.44,
    4.07,
    3.73,
    3.78,
    5.25,
    5.424,
    5.345,
    2.2,
    1.615,
    1.835,
    2.465,
    3.52,
    3.435,
    3.84,
    3.845,
    1.935,
    2.14,
    1.513,
    3.17,
    2.77,
    3.57,
    2.78,
]


def make_dataset(
    X: Any | None = None,
    *,
    y: Any | None = None,
    y_columns: tuple[str, ...] = ("y",),
    y_units: tuple[str, ...] = ("u",),
    metadata: dict[str, Any] | None = None,
    axis: Any | None = None,
) -> SpectralDataset:
    if X is None:
        if y is not None:
            n = len(y)
        elif metadata:
            n = len(next(iter(metadata.values())))
        else:
            n = 0
        arr = np.zeros((n, 1), dtype=np.float64)
    else:
        arr = np.asarray(X, dtype=np.float64)
        if arr.ndim == 1:
            arr = arr[:, None]
    n, p = int(arr.shape[0]), int(arr.shape[1])
    if y is None:
        y_arr = None
        cols: tuple[str, ...] = ()
        units: tuple[str, ...] = ()
    else:
        y_arr = np.asarray(y, dtype=np.float64)
        if y_arr.ndim == 1:
            y_arr = y_arr[:, None]
        k = int(y_arr.shape[1])
        cols = y_columns if len(y_columns) == k else tuple(f"y{i}" for i in range(k))
        units = y_units if len(y_units) == k else tuple("" for _ in range(k))
    ax = np.arange(1000.0, 1000.0 + p) if axis is None else np.asarray(axis, dtype=np.float64)
    return SpectralDataset(
        arr,
        Axis(ax, "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        y=y_arr,
        y_columns=cols,
        y_units=units,
        metadata=metadata,
    )


def params(**values: Any) -> CorrelationTestParams:
    return parse_params(CorrelationTestParams, values)


def mtcars_dataset() -> SpectralDataset:
    return make_dataset(
        y=np.array(MTCARS_MPG),
        y_columns=("mpg",),
        y_units=("mpg",),
        metadata={"wt": np.array(MTCARS_WT)},
    )


def test_pearson_mtcars_reference() -> None:
    # R cor.test(mtcars$mpg, mtcars$wt): t = -9.559, df = 30, p = 1.294e-10,
    # r = -0.8676594, 95% CI [-0.9338264, -0.7440872].
    out = CorrelationTest().apply(
        mtcars_dataset(),
        params(method="pearson", x_target="y", x_column="mpg", y_target="metadata", y_column="wt"),
    )
    table = out["table"]
    results = out["results"]
    assert isinstance(results, Results)
    assert list(table) == [
        "method",
        "x_name",
        "y_name",
        "n",
        "statistic",
        "p_value",
        "reject_h0",
    ]
    assert table["method"].tolist() == ["pearson"]
    assert table["x_name"].tolist() == ["mpg"]
    assert table["y_name"].tolist() == ["wt"]
    assert table["n"].tolist() == [32]
    assert_close(table["statistic"], [-0.8676593765172278], rtol=1e-12, atol=1e-12)
    assert_close(table["p_value"], [1.293958701350513e-10], rtol=1e-10, atol=1e-24)
    assert table["reject_h0"].tolist() == [True]
    for name in ("statistic", "p_value"):
        assert np.isfinite(table[name]).all()
    assert results.kind == "statistics"
    assert results.metrics["n"] == 32.0
    assert results.details["ci_low"] == pytest.approx(-0.9338264132849942)
    assert results.details["ci_high"] == pytest.approx(-0.7440871964601126)
    assert_reference(
        method="Pearson correlation r",
        dataset="R datasets::mtcars (mpg vs wt, n=32)",
        actual=float(table["statistic"][0]),
        expected=-0.8676593765172278,
        rtol=1e-10,
        atol=1e-12,
        source="R cor.test(mtcars$mpg, mtcars$wt): r = -0.8676594, p = 1.294e-10",
    )
    assert_reference(
        method="Pearson 95% confidence interval lower bound",
        dataset="R datasets::mtcars (mpg vs wt, n=32)",
        actual=float(results.details["ci_low"]),
        expected=-0.9338264132849942,
        rtol=1e-9,
        atol=1e-12,
        source="R cor.test(mtcars$mpg, mtcars$wt): 95% CI [-0.9338264, -0.7440872]",
    )


def test_spearman_mtcars_reference() -> None:
    # R cor.test(mtcars$mpg, mtcars$wt, method="spearman"): rho = -0.8864220,
    # p = 1.488e-11 (tie-corrected asymptotic t approximation).
    out = CorrelationTest().apply(
        mtcars_dataset(),
        params(
            method="spearman",
            x_target="y",
            x_column="mpg",
            y_target="metadata",
            y_column="wt",
        ),
    )
    table = out["table"]
    results = out["results"]
    assert list(table) == [
        "method",
        "x_name",
        "y_name",
        "n",
        "statistic",
        "p_value",
        "reject_h0",
    ]
    assert table["method"].tolist() == ["spearman"]
    assert_close(table["statistic"], [-0.8864220332702978], rtol=1e-12, atol=1e-12)
    assert_close(table["p_value"], [1.487594858127495e-11], rtol=1e-10, atol=1e-24)
    assert table["reject_h0"].tolist() == [True]
    assert "ci_low" not in results.details
    assert "ci_high" not in results.details
    assert_reference(
        method="Spearman rank correlation rho",
        dataset="R datasets::mtcars (mpg vs wt, n=32)",
        actual=float(table["statistic"][0]),
        expected=-0.8864220332702978,
        rtol=1e-10,
        atol=1e-12,
        source="R cor.test(mtcars$mpg, mtcars$wt, method='spearman'): rho = -0.886422",
    )


def test_correlation_small_n_and_perfect_r_have_finite_ci() -> None:
    ds = make_dataset(
        metadata={
            "x": np.array([1.0, 2.0, 3.0]),
            "y": np.array([2.0, 4.0, 6.0]),
        }
    )
    out = CorrelationTest().apply(
        ds,
        params(
            method="pearson",
            x_target="metadata",
            x_column="x",
            y_target="metadata",
            y_column="y",
        ),
    )
    table = out["table"]
    results = out["results"]
    r_exact = float(table["statistic"][0])
    assert r_exact == pytest.approx(1.0, abs=1e-12)
    assert np.isfinite(table["p_value"]).all()
    assert results.details["ci_low"] == r_exact
    assert results.details["ci_high"] == r_exact
    for name in ("statistic", "p_value"):
        assert np.isfinite(table[name]).all()

    # n=3, non-perfect: the interval falls back to r instead of NaN.
    ds3 = make_dataset(
        metadata={
            "x": np.array([1.0, 2.0, 3.0]),
            "y": np.array([2.0, 4.0, 5.0]),
        }
    )
    out3 = CorrelationTest().apply(
        ds3,
        params(
            method="pearson",
            x_target="metadata",
            x_column="x",
            y_target="metadata",
            y_column="y",
        ),
    )
    r = float(out3["table"]["statistic"][0])
    assert np.isfinite(out3["table"]["p_value"][0])
    assert out3["results"].details["ci_low"] == r
    assert out3["results"].details["ci_high"] == r


def test_correlation_targets_wavelength_and_multicolumn_y() -> None:
    X = [[1.0, 1.0, 1.0], [2.0, 2.0, 2.0], [3.0, 3.0, 3.0], [4.0, 4.0, 4.0]]
    ds = make_dataset(
        X,
        axis=[1000.0, 1100.0, 1200.0],
        y=[[2.0, 2.0], [4.0, 4.0], [5.0, 6.0], [8.0, 8.0]],
        y_columns=("a", "b"),
        y_units=("u1", "ppm"),
        metadata={"x": np.array([1.0, 2.0, 3.0, 4.0])},
    )
    out = CorrelationTest().apply(
        ds,
        params(
            method="pearson",
            x_target="wavelength",
            x_wavelength=1110.0,
            y_target="y",
            y_column="b",
        ),
    )
    table = out["table"]
    results = out["results"]
    assert table["x_name"].tolist() == ["1100"]
    assert table["y_name"].tolist() == ["b"]
    assert table["n"].tolist() == [4]
    assert results.y_unit == "ppm"
    assert_close(table["statistic"], [1.0], rtol=1e-12, atol=1e-12)
    assert np.isfinite(table["p_value"]).all()
    assert results.details["ci_low"] == 1.0


def test_correlation_alternative_and_metadata_targets() -> None:
    ds = make_dataset(
        metadata={
            "x": np.array([1.0, 2.0, 3.0, 4.0, 5.0]),
            "y": np.array([5.0, 4.0, 2.0, 3.0, 1.0]),
        }
    )
    less = CorrelationTest().apply(
        ds,
        params(
            x_target="metadata",
            x_column="x",
            y_target="metadata",
            y_column="y",
            alternative="less",
        ),
    )
    two = CorrelationTest().apply(
        ds,
        params(
            x_target="metadata",
            x_column="x",
            y_target="metadata",
            y_column="y",
            alternative="two-sided",
        ),
    )
    assert float(less["table"]["p_value"][0]) < float(two["table"]["p_value"][0])
    assert less["results"].details["alternative"] == "less"
    assert float(two["table"]["statistic"][0]) < 0.0


def test_correlation_errors_are_typed() -> None:
    with pytest.raises(BlockInputError) as few:
        CorrelationTest().apply(
            make_dataset(metadata={"x": np.array([1.0, 2.0]), "y": np.array([2.0, 4.0])}),
            params(
                x_target="metadata",
                x_column="x",
                y_target="metadata",
                y_column="y",
            ),
        )
    assert few.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert few.value.params["test"] == "pearson"
    assert few.value.params["reason"] == "too_few_samples"
    assert few.value.params["minimum"] == 3
    assert few.value.params["found"] == 2

    with pytest.raises(BlockInputError) as zero_x:
        CorrelationTest().apply(
            make_dataset(metadata={"x": np.array([1.0, 1.0, 1.0]), "y": np.array([2.0, 3.0, 4.0])}),
            params(
                x_target="metadata",
                x_column="x",
                y_target="metadata",
                y_column="y",
            ),
        )
    assert zero_x.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert zero_x.value.params["test"] == "pearson"
    assert zero_x.value.params["reason"] == "zero_variance"
    assert zero_x.value.params["variable"] == "x"

    with pytest.raises(BlockInputError) as zero_y:
        CorrelationTest().apply(
            make_dataset(metadata={"x": np.array([1.0, 2.0, 3.0]), "y": np.array([2.0, 2.0, 2.0])}),
            params(
                x_target="metadata",
                x_column="x",
                y_target="metadata",
                y_column="y",
            ),
        )
    assert zero_y.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert zero_y.value.params["variable"] == "y"

    with pytest.raises(BlockInputError) as zero_both:
        CorrelationTest().apply(
            make_dataset(metadata={"x": np.array([1.0, 1.0, 1.0]), "y": np.array([2.0, 2.0, 2.0])}),
            params(
                x_target="metadata",
                x_column="x",
                y_target="metadata",
                y_column="y",
            ),
        )
    assert zero_both.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert zero_both.value.params["variable"] == "both"

    with pytest.raises(BlockInputError) as no_y:
        CorrelationTest().apply(make_dataset(X=[1.0, 2.0, 3.0]), params(x_target="y"))
    assert no_y.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert no_y.value.params["requirement"] == "y"

    with pytest.raises(ParamError) as bad_y_column:
        CorrelationTest().apply(
            make_dataset(y=[1.0, 2.0, 3.0], y_columns=("a",)),
            params(x_target="y", x_column="missing", y_target="metadata"),
        )
    assert bad_y_column.value.code == BLOCK_PARAM_INVALID
    assert bad_y_column.value.params["param_id"] == "x_column"

    with pytest.raises(ParamError) as nonnumeric:
        CorrelationTest().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0],
                y_columns=("a",),
                metadata={"label": np.array(["x", "y", "z"])},
            ),
            params(
                x_target="y",
                x_column="a",
                y_target="metadata",
                y_column="label",
            ),
        )
    assert nonnumeric.value.code == BLOCK_PARAM_INVALID
    assert nonnumeric.value.params["param_id"] == "y_column"

    with pytest.raises(BlockInputError) as missing:
        CorrelationTest().apply(
            make_dataset(
                y=[1.0, 2.0, 3.0],
                y_columns=("a",),
                metadata={"wt": np.array([1.0, np.nan, 3.0])},
            ),
            params(
                x_target="y",
                x_column="a",
                y_target="metadata",
                y_column="wt",
            ),
        )
    assert missing.value.code == BLOCK_MISSING_VALUES
    assert missing.value.params["port_id"] == "spectra"


def test_correlation_names_the_wavelength_that_lies_outside_the_axis() -> None:
    """Audit F04: it silently used the end point."""
    ds = make_dataset(
        [[1.0, 2.0], [3.0, 4.0], [5.0, 7.0]], axis=[1000.0, 1100.0], y=[1.0, 2.0, 4.0]
    )
    with pytest.raises(ParamError) as err:
        CorrelationTest().apply(ds, params(x_target="wavelength", x_wavelength=5000.0))
    assert err.value.code == BLOCK_PARAM_INVALID
    assert err.value.params["param_id"] == "x_wavelength"
