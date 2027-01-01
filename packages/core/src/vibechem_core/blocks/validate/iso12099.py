# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/validate/iso12099.py
"""
Block:          ISO 12099:2010 bias and slope tests
Class:          validate
Ports:          in  -> results : Results
                out -> table   : Table
                out -> results : Results (kind = statistics)
Reference:      ISO 12099:2010 §5.4.1, §5.4.2; Fearn (2002), NIR news 13(6), 12-13;
                Virtanen et al. (2020), Nat. Methods 17, 261-272
METHODS:        docs/METHODS.md#iso12099
Implementation: own NumPy code + ``scipy.stats.t``
Fitted:         No (bias and slope tests on an existing predictions table)
Reviewer:       Quan

Tests an existing regression prediction table for significant bias
(``mean(y_pred - y_true)`` against 0) and significant slope deviation from 1
(reference regressed on prediction, ``y_true = a + b * y_pred``), following
ISO 12099:2010 §5.4.1–§5.4.2 with two-sided Student-t tests. The tests need independent
samples: in a pipeline the engine names the replicate of each ``sample_id``, and the tests
count a replicate once.
"""

from __future__ import annotations

import math
import warnings
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_INPUT_ROWS_MISMATCH,
    Block,
    Param,
    port,
)
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.stats import BLOCK_STATS_INSUFFICIENT_SAMPLES
from vibechem_core.data import Results
from vibechem_core.errors import BlockInputError, VibeChemWarning
from vibechem_core.metrics import METRIC_FEW_SAMPLES

_MINIMUM = {"sep": 20, "bias": 10}  # samples ISO 12099 asks for (METHODS.md#regression-metrics)


@dataclass(frozen=True)
class ISO12099Params:
    y_column: str = Param("", control="column_picker")
    alpha: float = Param(0.05, min=1e-6, max=0.5)


def _extract_pairs(
    results: Results, requested: str
) -> tuple[str, NDArray[np.float64], NDArray[np.float64]]:
    preds = results.predictions
    if preds is None or "sample_id" not in preds:
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            {"port_id": "results", "requirement": "regression_predictions"},
        )
    true_cols = [k for k in preds if k.startswith("y_true_")]
    if not any(f"y_pred_{k[len('y_true_') :]}" in preds for k in true_cols):
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            {"port_id": "results", "requirement": "regression_predictions"},
        )
    if requested == "":
        first_true = next(k for k in true_cols if f"y_pred_{k[len('y_true_') :]}" in preds)
        col = first_true[len("y_true_") :]
    else:
        col = requested
    if f"y_true_{col}" not in preds or f"y_pred_{col}" not in preds:
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            {"port_id": "results", "requirement": "y_column", "column": col},
        )
    ids_arr = np.asarray(preds["sample_id"], dtype=np.str_).ravel()
    y_true = np.asarray(preds[f"y_true_{col}"], dtype=np.float64).ravel()
    y_pred = np.asarray(preds[f"y_pred_{col}"], dtype=np.float64).ravel()
    if not (ids_arr.size == y_true.size == y_pred.size):
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            {"port_id": "results", "requirement": "regression_predictions"},
        )
    if not (np.isfinite(y_true).all() and np.isfinite(y_pred).all()):
        raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "results"})
    return col, y_true, y_pred


def _sd(values: NDArray[np.float64], noise: float) -> float:
    """The sample SD; 0 for values equal within ``noise``, whose SD is only rounding."""
    return float(np.std(values, ddof=1)) if float(np.ptp(values)) > noise else 0.0


class ISO12099Test(Block):
    block_id = "validate.iso12099"
    version = "1.0.1"  # counts a replicate once: 1.0.0 p-values must not be served
    icon = "glyph-iso12099"
    references = ("iso12099_2010", "fearn2002sep", "virtanen2020scipy")
    fitted = False
    cost = "light"
    inputs = (port("results", "Results"),)
    outputs = (port("table", "Table"), port("results", "Results"))
    params_type = ISO12099Params

    def apply(
        self,
        results: Results,
        params: ISO12099Params,
        *,
        units: Mapping[str, str] | None = None,
    ) -> dict[str, Any]:
        """``units`` (engine only: a ``Results`` names no replicates) gives the replicate of
        each sample ID. The tests then use one mean reference and prediction per replicate; a
        sample without a name counts for itself. ``rmsep`` and ``sep`` stay those of all
        samples."""
        from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        # Step 1: Extract paired (y_true, y_pred) per unique sample_id
        col, y_true_rows, y_pred_rows = _extract_pairs(results, params.y_column)
        preds = cast(dict[str, Any], results.predictions)
        ids = [str(s) for s in np.asarray(preds["sample_id"], dtype=np.str_).ravel().tolist()]
        order: list[str] = []
        true_by: dict[str, float] = {}
        pred_sum: dict[str, float] = {}
        pred_count: dict[str, int] = {}
        for sid, yt_val, yp_val in zip(
            ids, y_true_rows.tolist(), y_pred_rows.tolist(), strict=True
        ):
            yt = float(yt_val)
            yp = float(yp_val)
            if sid not in true_by:
                order.append(sid)
                true_by[sid] = yt
                pred_sum[sid] = 0.0
                pred_count[sid] = 0
            elif not math.isclose(yt, true_by[sid], rel_tol=1e-9, abs_tol=1e-9):
                raise BlockInputError(
                    BLOCK_INPUT_ROWS_MISMATCH,
                    {
                        "port_id": "results",
                        "other_port_id": "results",
                        "n_common": 0,
                        "n_required": 3,
                    },
                )
            pred_sum[sid] += yp
            pred_count[sid] += 1
        y_true = np.array([true_by[sid] for sid in order], dtype=np.float64)
        y_pred = np.array([pred_sum[sid] / pred_count[sid] for sid in order], dtype=np.float64)
        n_samples = len(order)
        e = y_pred - y_true
        rmsep = float(math.sqrt(float(np.mean(e**2))))

        # Step 2: One mean reference and prediction per replicate; warn below the ISO minimum
        names = [(units or {}).get(sid) or None for sid in order]
        averaged = any(name is not None for name in names)
        n, repeats = n_samples, max(pred_count.values())
        if averaged:
            unit_of: dict[str | int, int] = {}
            codes = [unit_of.setdefault(name or i, len(unit_of)) for i, name in enumerate(names)]
            size = np.bincount(codes)
            n, repeats = int(size.size), repeats * int(size.max())
            y_true = np.bincount(codes, weights=y_true) / size
            y_pred = np.bincount(codes, weights=y_pred) / size
        if n < 3:
            raise BlockInputError(
                BLOCK_STATS_INSUFFICIENT_SAMPLES,
                {
                    "test": "iso12099",
                    "reason": "too_few_samples",
                    "minimum": 3,
                    "found": n,
                },
            )

        for metric, minimum in _MINIMUM.items():
            if n < minimum:
                few = {"metric": metric, "n": n, "minimum": minimum}
                warnings.warn(VibeChemWarning(METRIC_FEW_SAMPLES, few), stacklevel=2)

        # Step 3: ISO 12099:2010 §5.4.2 bias t-test (bias = mean(y_pred - y_true)); equal errors
        # differ by the rounding of the subtraction and of the means (``noise``)
        t_dist = cast(Any, sp_stats).t
        largest = max(float(np.max(np.abs(y))) for y in (y_true_rows, y_pred_rows))
        noise = 4.0 * float(np.finfo(np.float64).eps) * largest * repeats
        sep = _sd(e, noise)
        e = y_pred - y_true
        bias = float(np.mean(e))
        sd = _sd(e, noise)
        df_bias = n - 1
        se_bias = sd / math.sqrt(n)
        t_crit_bias = float(t_dist.ppf(1.0 - params.alpha / 2.0, df_bias))
        bias_ucl = t_crit_bias * se_bias
        if sd == 0.0:
            if abs(bias) <= noise:
                t_bias, p_bias = 0.0, 1.0
            else:
                raise BlockInputError(
                    BLOCK_STATS_INSUFFICIENT_SAMPLES,
                    {"test": "iso12099_bias", "reason": "zero_variance"},
                )
        else:
            t_bias = bias / se_bias
            p_bias = float(2.0 * t_dist.sf(abs(t_bias), df_bias))
        bias_significant = bool(p_bias < params.alpha)

        # Step 4: ISO 12099:2010 §5.4.1 slope t-test (y_true = a + b * y_pred)
        y_mean = float(np.mean(y_true))
        yp_mean = float(np.mean(y_pred))
        s_pp = float(np.sum((y_pred - yp_mean) ** 2))
        if float(np.ptp(y_pred)) <= noise:
            raise BlockInputError(
                BLOCK_STATS_INSUFFICIENT_SAMPLES,
                {"test": "iso12099_slope", "reason": "zero_variance"},
            )
        s_py = float(np.sum((y_pred - yp_mean) * (y_true - y_mean)))
        slope = s_py / s_pp
        intercept = y_mean - slope * yp_mean
        residuals = y_true - (intercept + slope * y_pred)
        df_slope = n - 2
        line_noise = noise * (1.0 + abs(slope))
        on_line = float(np.max(np.abs(residuals))) <= line_noise
        s_res = 0.0 if on_line else math.sqrt(float(np.sum(residuals**2)) / df_slope)
        se_slope = s_res / math.sqrt(s_pp)
        t_crit_slope = float(t_dist.ppf(1.0 - params.alpha / 2.0, df_slope))
        slope_ci_low = slope - t_crit_slope * se_slope
        slope_ci_high = slope + t_crit_slope * se_slope
        if se_slope == 0.0:
            if abs(slope - 1.0) * float(np.ptp(y_pred)) <= line_noise:
                t_slope, p_slope = 0.0, 1.0
            else:
                raise BlockInputError(
                    BLOCK_STATS_INSUFFICIENT_SAMPLES,
                    {"test": "iso12099_slope", "reason": "zero_variance"},
                )
        else:
            t_slope = (slope - 1.0) / se_slope
            p_slope = float(2.0 * t_dist.sf(abs(t_slope), df_slope))
        slope_significant = bool(p_slope < params.alpha)

        # Step 5: Build the bias/slope table and statistics Results
        table: dict[str, NDArray[Any]] = {
            "test": np.array(["bias", "slope"], dtype=np.str_),
            "estimate": np.array([bias, slope], dtype=np.float64),
            "null_value": np.array([0.0, 1.0], dtype=np.float64),
            "se": np.array([se_bias, se_slope], dtype=np.float64),
            "t_statistic": np.array([t_bias, t_slope], dtype=np.float64),
            "df": np.array([df_bias, df_slope], dtype=np.int64),
            "p_value": np.array([p_bias, p_slope], dtype=np.float64),
            "ci_low": np.array([bias - bias_ucl, slope_ci_low], dtype=np.float64),
            "ci_high": np.array([bias + bias_ucl, slope_ci_high], dtype=np.float64),
            "reject_h0": np.array([bias_significant, slope_significant], dtype=np.bool_),
        }
        bias_details: dict[str, Any] = {
            "estimate": bias,
            "null_value": 0.0,
            "se": se_bias,
            "t_statistic": t_bias,
            "df": df_bias,
            "p_value": p_bias,
            "ci_low": bias - bias_ucl,
            "ci_high": bias + bias_ucl,
            "reject_h0": bias_significant,
        }
        slope_details: dict[str, Any] = {
            "estimate": slope,
            "null_value": 1.0,
            "se": se_slope,
            "t_statistic": t_slope,
            "df": df_slope,
            "p_value": p_slope,
            "ci_low": slope_ci_low,
            "ci_high": slope_ci_high,
            "reject_h0": slope_significant,
            "intercept": intercept,
        }
        results_out = Results(
            kind="statistics",
            metrics={
                "n_samples": float(n_samples),
                "rmsep": rmsep,
                "sep": sep,
                "bias": bias,
                "bias_t": t_bias,
                "bias_p": p_bias,
                "bias_ucl": bias_ucl,
                "slope": slope,
                "intercept": intercept,
                "slope_t": t_slope,
                "slope_p": p_slope,
            },
            y_unit=results.y_unit,
            predictions=None,
            details={
                "test": "iso12099",
                "y_column": col,
                "alpha": float(params.alpha),
                "n_samples": n_samples,
                "replicates": "averaged" if averaged else "none",
                "n_replicates": n if averaged else None,
                "bias": bias_details,
                "slope": slope_details,
            },
        )
        return {"table": table, "results": results_out}
