# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/validate/test_iso12099.py
"""Tests for ``validate.iso12099`` (T6.09b, METHODS.md#iso12099)."""

from __future__ import annotations

import math
from typing import Any, cast

import numpy as np
import pytest
import scipy.stats as sp_stats  # pyright: ignore[reportMissingTypeStubs]

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.stats import BLOCK_STATS_INSUFFICIENT_SAMPLES
from vibechem_core.blocks.validate.iso12099 import ISO12099Params, ISO12099Test
from vibechem_core.data import Results
from vibechem_core.errors import BlockInputError
from vibechem_core.testing import assert_close, assert_reference

_SP = cast(Any, sp_stats)


def _results(
    ids: list[str],
    y_true: list[float],
    y_pred: list[float],
    *,
    col: str = "y",
    y_unit: str | None = "%",
) -> Results:
    return Results(
        kind="cv",
        metrics={},
        y_unit=y_unit,
        predictions={
            "sample_id": np.asarray(ids, dtype=np.str_),
            f"y_true_{col}": np.asarray(y_true, dtype=np.float64),
            f"y_pred_{col}": np.asarray(y_pred, dtype=np.float64),
        },
    )


def test_iso12099_hand_calculated_reference() -> None:
    """Reference test: n=4 bias and slope values derived in closed form by hand."""
    # y_true = [0, 1, 2, 3], y_pred = [0, 0, 2, 2]
    # e = [0, -1, 0, -1]: bias = -1/2, sep = sqrt(1/3), se_bias = 1/(2*sqrt(3)),
    # t_bias = -sqrt(3).  y_pred mean 1, y_true mean 3/2, s_pp = 4, s_py = 4, slope = 1,
    # intercept = 1/2, rss = 1, s_res = 1/sqrt(2), se_slope = 1/(2*sqrt(2)), t_slope = 0.
    res = _results(["s0", "s1", "s2", "s3"], [0.0, 1.0, 2.0, 3.0], [0.0, 0.0, 2.0, 2.0])
    out = ISO12099Test().apply(res, ISO12099Params())
    table = out["table"]
    results = out["results"]

    assert results.kind == "statistics"
    assert results.y_unit == "%"
    assert results.predictions is None
    assert table["test"].tolist() == ["bias", "slope"]
    assert table["null_value"].tolist() == [0.0, 1.0]
    assert table["df"].tolist() == [3, 2]

    bias = -0.5
    sep = math.sqrt(1.0 / 3.0)
    se_bias = 1.0 / (2.0 * math.sqrt(3.0))
    t_bias = -math.sqrt(3.0)
    bias_ucl = float(_SP.t.ppf(0.975, 3)) * se_bias
    slope = 1.0
    intercept = 0.5
    se_slope = 1.0 / (2.0 * math.sqrt(2.0))
    rmsep = math.sqrt(0.5)

    assert_reference(
        method="ISO 12099 bias",
        dataset="hand calculation n=4",
        actual=results.metrics["bias"],
        expected=bias,
        rtol=0.0,
        atol=1e-12,
        source="Hand calculation: mean(0, -1, 0, -1) = -1/2",
    )
    assert_reference(
        method="ISO 12099 SEP",
        dataset="hand calculation n=4",
        actual=results.metrics["sep"],
        expected=sep,
        rtol=0.0,
        atol=1e-12,
        source="Hand calculation: sqrt((1/3)) from deviations +/-1/2 over df 3",
    )
    assert_reference(
        method="ISO 12099 bias t",
        dataset="hand calculation n=4",
        actual=results.metrics["bias_t"],
        expected=t_bias,
        rtol=0.0,
        atol=1e-12,
        source="Hand calculation: (-1/2) / (1/(2*sqrt(3))) = -sqrt(3)",
    )
    assert_reference(
        method="ISO 12099 slope",
        dataset="hand calculation n=4",
        actual=results.metrics["slope"],
        expected=slope,
        rtol=0.0,
        atol=1e-12,
        source="Hand calculation: s_py / s_pp = 4 / 4",
    )
    assert_reference(
        method="ISO 12099 intercept",
        dataset="hand calculation n=4",
        actual=results.metrics["intercept"],
        expected=intercept,
        rtol=0.0,
        atol=1e-12,
        source="Hand calculation: y_bar - b * yp_bar = 1.5 - 1",
    )
    assert_reference(
        method="ISO 12099 slope SE",
        dataset="hand calculation n=4",
        actual=results.metrics["slope_t"],
        expected=0.0,
        rtol=0.0,
        atol=1e-12,
        source="Hand calculation: (1 - 1) / se_slope = 0",
    )
    assert_reference(
        method="ISO 12099 RMSEP",
        dataset="hand calculation n=4",
        actual=results.metrics["rmsep"],
        expected=rmsep,
        rtol=0.0,
        atol=1e-12,
        source="Hand calculation: sqrt(mean(0, 1, 0, 1)) = 1/sqrt(2)",
    )
    assert_close(table["estimate"], [bias, slope], rtol=0.0, atol=1e-12)
    assert_close(table["se"], [se_bias, se_slope], rtol=0.0, atol=1e-12)
    assert_close(table["t_statistic"], [t_bias, 0.0], rtol=0.0, atol=1e-12)
    assert_close(
        table["ci_low"],
        [bias - bias_ucl, slope - float(_SP.t.ppf(0.975, 2)) * se_slope],
        rtol=0.0,
        atol=1e-12,
    )
    assert_close(
        table["ci_high"],
        [bias + bias_ucl, slope + float(_SP.t.ppf(0.975, 2)) * se_slope],
        rtol=0.0,
        atol=1e-12,
    )
    assert results.metrics["bias_ucl"] == pytest.approx(bias_ucl, abs=1e-12)
    assert table["reject_h0"].tolist() == [False, False]
    assert results.metrics["bias_p"] == pytest.approx(
        2.0 * float(_SP.t.sf(math.sqrt(3.0), 3)), abs=1e-12
    )
    assert results.metrics["slope_p"] == 1.0
    assert results.details["test"] == "iso12099"
    assert results.details["n_samples"] == 4


def test_iso12099_cross_check_scipy_references() -> None:
    y_true = np.array([1.2, 2.1, 2.9, 4.2, 5.1, 5.8, 7.0, 7.9, 9.1, 10.0])
    y_pred = np.array([1.0, 2.3, 2.8, 4.0, 5.2, 6.1, 6.8, 8.2, 9.0, 10.1])
    ids = [f"s{i}" for i in range(y_true.size)]
    out = ISO12099Test().apply(_results(ids, y_true.tolist(), y_pred.tolist()), ISO12099Params())
    results = out["results"]

    e = y_pred - y_true
    t_res = _SP.ttest_1samp(e, 0.0)
    assert_reference(
        method="ISO 12099 bias t vs scipy",
        dataset="10 synthetic predictions",
        actual=results.metrics["bias_t"],
        expected=float(t_res.statistic),
        rtol=1e-12,
        atol=1e-12,
        source="scipy.stats.ttest_1samp(y_pred - y_true, 0.0)",
    )
    assert_reference(
        method="ISO 12099 bias p vs scipy",
        dataset="10 synthetic predictions",
        actual=results.metrics["bias_p"],
        expected=float(t_res.pvalue),
        rtol=1e-12,
        atol=1e-12,
        source="scipy.stats.ttest_1samp(y_pred - y_true, 0.0)",
    )
    lr = _SP.linregress(y_pred, y_true)
    assert_reference(
        method="ISO 12099 slope vs scipy",
        dataset="10 synthetic predictions",
        actual=results.metrics["slope"],
        expected=float(lr.slope),
        rtol=1e-12,
        atol=1e-12,
        source="scipy.stats.linregress(y_pred, y_true)",
    )
    assert_reference(
        method="ISO 12099 intercept vs scipy",
        dataset="10 synthetic predictions",
        actual=results.metrics["intercept"],
        expected=float(lr.intercept),
        rtol=1e-12,
        atol=1e-12,
        source="scipy.stats.linregress(y_pred, y_true)",
    )
    assert_reference(
        method="ISO 12099 slope SE vs scipy",
        dataset="10 synthetic predictions",
        actual=out["table"]["se"][1],
        expected=float(lr.stderr),
        rtol=1e-12,
        atol=1e-12,
        source="scipy.stats.linregress(y_pred, y_true).stderr",
    )
    df_slope = y_true.size - 2
    expected_t_slope = (float(lr.slope) - 1.0) / float(lr.stderr)
    assert results.metrics["slope_t"] == pytest.approx(expected_t_slope, abs=1e-12)
    assert results.metrics["slope_p"] == pytest.approx(
        2.0 * float(_SP.t.sf(abs(expected_t_slope), df_slope)), abs=1e-12
    )
    assert_close(out["table"]["df"], np.array([y_true.size - 1, df_slope]), rtol=0.0, atol=0.0)


def test_perfect_prediction_zero_bias_and_unit_slope() -> None:
    vals = [1.0, 2.0, 3.0, 4.0]
    out = ISO12099Test().apply(_results(["a", "b", "c", "d"], vals, vals), ISO12099Params())
    results = out["results"]
    table = out["table"]
    assert results.metrics["bias"] == 0.0
    assert results.metrics["sep"] == 0.0
    assert results.metrics["bias_t"] == 0.0
    assert results.metrics["bias_p"] == 1.0
    assert results.metrics["slope"] == 1.0
    assert results.metrics["intercept"] == 0.0
    assert results.metrics["slope_t"] == 0.0
    assert results.metrics["slope_p"] == 1.0
    assert table["t_statistic"].tolist() == [0.0, 0.0]
    assert table["p_value"].tolist() == [1.0, 1.0]
    assert table["reject_h0"].tolist() == [False, False]
    for value in results.metrics.values():
        assert math.isfinite(value)


def test_significant_bias_detection() -> None:
    n = 12
    y_true = np.arange(1.0, n + 1.0)
    y_pred = y_true + np.linspace(0.8, 1.2, n)
    out = ISO12099Test().apply(
        _results([f"s{i}" for i in range(n)], y_true.tolist(), y_pred.tolist()),
        ISO12099Params(),
    )
    results = out["results"]
    assert results.metrics["bias"] == pytest.approx(1.0, abs=1e-12)
    assert results.metrics["bias_p"] < 0.05
    assert bool(out["table"]["reject_h0"][0])
    assert results.details["bias"]["ci_low"] > 0.0


def test_significant_slope_deviation_detection() -> None:
    n = 10
    y_pred = np.arange(1.0, n + 1.0)
    noise = 0.05 * np.where(np.arange(n) % 2 == 0, 1.0, -1.0)
    y_true = 2.0 * y_pred + noise
    out = ISO12099Test().apply(
        _results([f"s{i}" for i in range(n)], y_true.tolist(), y_pred.tolist()),
        ISO12099Params(),
    )
    results = out["results"]
    assert results.metrics["slope"] == pytest.approx(2.0, abs=0.02)
    assert results.metrics["slope_p"] < 0.05
    assert bool(out["table"]["reject_h0"][1])
    assert bool(results.details["slope"]["reject_h0"])


def test_too_few_samples_raises() -> None:
    res = _results(["s0", "s1"], [1.0, 2.0], [1.0, 2.0])
    with pytest.raises(BlockInputError) as exc:
        ISO12099Test().apply(res, ISO12099Params())
    assert exc.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert exc.value.params["test"] == "iso12099"
    assert exc.value.params["reason"] == "too_few_samples"
    assert exc.value.params["minimum"] == 3
    assert exc.value.params["found"] == 2


def test_constant_predictions_raises() -> None:
    res = _results(["s0", "s1", "s2"], [1.0, 2.0, 3.0], [1.5, 1.5, 1.5])
    with pytest.raises(BlockInputError) as exc:
        ISO12099Test().apply(res, ISO12099Params())
    assert exc.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert exc.value.params["test"] == "iso12099_slope"
    assert exc.value.params["reason"] == "zero_variance"


def test_constant_nonzero_bias_raises() -> None:
    res = _results(["s0", "s1", "s2"], [1.0, 2.0, 3.0], [2.0, 3.0, 4.0])
    with pytest.raises(BlockInputError) as exc:
        ISO12099Test().apply(res, ISO12099Params())
    assert exc.value.code == BLOCK_STATS_INSUFFICIENT_SAMPLES
    assert exc.value.params["test"] == "iso12099_bias"
    assert exc.value.params["reason"] == "zero_variance"


def test_missing_predictions_and_classification_raise() -> None:
    empty = Results(kind="cv", metrics={}, predictions=None)
    with pytest.raises(BlockInputError) as exc:
        ISO12099Test().apply(empty, ISO12099Params())
    assert exc.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert exc.value.params["requirement"] == "regression_predictions"

    classification = Results(
        kind="test_set",
        metrics={},
        predictions={
            "sample_id": np.array(["a", "b", "c"], dtype=np.str_),
            "class_true": np.array(["x", "y", "x"], dtype=np.str_),
            "class_pred": np.array(["x", "x", "x"], dtype=np.str_),
        },
    )
    with pytest.raises(BlockInputError) as exc2:
        ISO12099Test().apply(classification, ISO12099Params())
    assert exc2.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert exc2.value.params["requirement"] == "regression_predictions"

    regression = _results(["a", "b", "c"], [1.0, 2.0, 3.0], [1.0, 2.0, 3.0])
    with pytest.raises(BlockInputError) as exc3:
        ISO12099Test().apply(regression, ISO12099Params(y_column="missing"))
    assert exc3.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert exc3.value.params["requirement"] == "y_column"
    assert exc3.value.params["column"] == "missing"


def test_non_finite_values_raise() -> None:
    res = _results(["a", "b", "c"], [1.0, float("nan"), 3.0], [1.0, 2.0, 3.0])
    with pytest.raises(BlockInputError) as exc:
        ISO12099Test().apply(res, ISO12099Params())
    assert exc.value.code == BLOCK_MISSING_VALUES
    assert exc.value.params["port_id"] == "results"


def test_repeated_cv_rows_average_predictions_per_sample_id() -> None:
    # s0 has two rows (1.1, 1.3 -> mean 1.2, error 0.2); s1 and s2 have one row each.
    res = _results(
        ["s0", "s0", "s1", "s2"],
        [1.0, 1.0, 2.0, 3.0],
        [1.1, 1.3, 2.4, 3.4],
    )
    out = ISO12099Test().apply(res, ISO12099Params())
    results = out["results"]
    e = np.array([0.2, 0.4, 0.4])
    assert results.metrics["n_samples"] == 3.0
    assert results.metrics["bias"] == pytest.approx(float(np.mean(e)), abs=1e-12)
    assert results.metrics["rmsep"] == pytest.approx(float(np.sqrt(np.mean(e**2))), abs=1e-12)
    assert results.metrics["sep"] == pytest.approx(float(np.std(e, ddof=1)), abs=1e-12)
    # Averaged y_pred = [1.2, 2.4, 3.4] against y_true = [1, 2, 3]
    lr = _SP.linregress([1.2, 2.4, 3.4], [1.0, 2.0, 3.0])
    assert results.metrics["slope"] == pytest.approx(float(lr.slope), abs=1e-12)
    assert results.metrics["intercept"] == pytest.approx(float(lr.intercept), abs=1e-12)
