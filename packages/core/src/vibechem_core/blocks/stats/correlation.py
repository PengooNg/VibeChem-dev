# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/stats/correlation.py
"""
Block:          Pearson and Spearman correlation tests
Class:          stats
Ports:          in  -> spectra : Spectra
                out -> table   : Table
                out -> results : Results
Reference:      Pearson (1895); Spearman (1904); Virtanen et al. (2020),
                Nat. Methods 17, 261-272
METHODS:        docs/METHODS.md#stats-correlation
Implementation: wraps ``scipy.stats.pearsonr`` and ``scipy.stats.spearmanr``
Fitted:         No (association test between two selected series)
Reviewer:       Quan

Tests the association between two series chosen from Y columns, metadata columns
or wavelength columns. Correlation is dimensionless; the p-value needs at least
three paired samples (df = n - 2 >= 1). Constant x or y raises
``BLOCK_STATS_INSUFFICIENT_SAMPLES`` with reason ``zero_variance``. For Pearson,
the confidence interval of r is stored in ``results.details`` (``ci_low``,
``ci_high``); every table cell is finite.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, port
from vibechem_core.blocks.stats._common import (
    extract_numeric_series,
    finite_or_raise,
    insufficient,
)
from vibechem_core.data import Results, SpectralDataset

METHODS = ("pearson", "spearman")
TARGETS = ("y", "metadata", "wavelength")
ALTERNATIVES = ("two-sided", "less", "greater")


@dataclass(frozen=True)
class CorrelationTestParams:
    method: str = Param(
        "pearson", choices=METHODS, essential=True, control="segmented", preview=True
    )
    x_target: str = Param("y", choices=TARGETS, essential=True, control="segmented", preview=True)
    x_column: str = Param(
        "",
        visible_if=("x_target", ("y", "metadata")),
        essential=True,
        control="column_picker",
        preview=True,
    )
    x_wavelength: float = Param(
        0.0, visible_if=("x_target", ("wavelength",)), essential=True, preview=True
    )
    y_target: str = Param(
        "metadata", choices=TARGETS, essential=True, control="segmented", preview=True
    )
    y_column: str = Param(
        "",
        visible_if=("y_target", ("y", "metadata")),
        essential=True,
        control="column_picker",
        preview=True,
    )
    y_wavelength: float = Param(
        0.0, visible_if=("y_target", ("wavelength",)), essential=True, preview=True
    )
    alternative: str = Param("two-sided", choices=ALTERNATIVES, control="segmented", preview=True)
    confidence: float = Param(0.95, min=0.5, max=0.9999, control="slider", preview=True)
    alpha: float = Param(0.05, min=0.0001, max=0.5, control="slider", preview=True)


class CorrelationTest(Block):
    block_id = "stats.correlation"
    version = "1.0.2"  # no confidence interval for three samples
    icon = "glyph-stats-correlation"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("table", "Table"), port("results", "Results"))
    params_type = CorrelationTestParams

    def apply(self, spectra: SpectralDataset, params: CorrelationTestParams) -> dict[str, Any]:
        # Step 1: Resolve the paired x and y series
        from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        x, x_name, _ = extract_numeric_series(
            spectra,
            params.x_target,
            params.x_column,
            params.x_wavelength,
            param_prefix="x_",
        )
        y, y_name, y_unit = extract_numeric_series(
            spectra,
            params.y_target,
            params.y_column,
            params.y_wavelength,
            param_prefix="y_",
        )
        n = int(x.size)
        if n < 3:
            raise insufficient(params.method, "too_few_samples", minimum=3, found=n)
        if float(np.ptp(x)) == 0.0 or float(np.ptp(y)) == 0.0:
            raise insufficient(
                params.method,
                "zero_variance",
                variable="both"
                if float(np.ptp(x)) == 0.0 and float(np.ptp(y)) == 0.0
                else ("x" if float(np.ptp(x)) == 0.0 else "y"),
            )

        # Step 2: Run Pearson or Spearman correlation
        ci_low: float | None = None
        ci_high: float | None = None
        if params.method == "pearson":
            result = cast(Any, sp_stats).pearsonr(x, y, alternative=params.alternative)
            statistic = float(result.statistic)
            p_value = float(result.pvalue)
            statistic, p_value = finite_or_raise(params.method, statistic, p_value)
            if n >= 4 and abs(statistic) < 1.0:  # Fisher's z has SE 1 / sqrt(n - 3)
                interval = result.confidence_interval(confidence_level=params.confidence)
                ci_low = float(interval.low)
                ci_high = float(interval.high)
                if not (math.isfinite(ci_low) and math.isfinite(ci_high)):
                    ci_low = statistic
                    ci_high = statistic
            elif n >= 4:
                ci_low = statistic
                ci_high = statistic
        else:
            result = cast(Any, sp_stats).spearmanr(x, y, alternative=params.alternative)
            statistic = float(result.statistic)
            p_value = float(result.pvalue)
            statistic, p_value = finite_or_raise(params.method, statistic, p_value)

        # Step 3: Return the summary table and Results
        reject = bool(p_value < params.alpha)
        table: dict[str, NDArray[Any]] = {
            "method": np.array([params.method], dtype=np.str_),
            "x_name": np.array([x_name], dtype=np.str_),
            "y_name": np.array([y_name], dtype=np.str_),
            "n": np.array([n], dtype=np.int64),
            "statistic": np.array([statistic], dtype=np.float64),
            "p_value": np.array([p_value], dtype=np.float64),
            "reject_h0": np.array([reject], dtype=np.bool_),
        }
        details: dict[str, Any] = {
            "method": params.method,
            "alternative": params.alternative,
            "alpha": float(params.alpha),
            "confidence": float(params.confidence),
            "x_target": x_name,
            "y_target": y_name,
        }
        if params.method == "pearson":
            details["ci_low"] = ci_low
            details["ci_high"] = ci_high
        results = Results(
            kind="statistics",
            metrics={
                "statistic": statistic,
                "p_value": p_value,
                "n": float(n),
            },
            y_unit=y_unit if params.y_target == "y" else None,
            details=details,
        )
        return {"table": table, "results": results}
