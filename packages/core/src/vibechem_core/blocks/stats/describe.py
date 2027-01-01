# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/stats/describe.py
"""
Block:          Descriptive statistics with confidence intervals
Class:          stats
Ports:          in  -> spectra : Spectra
                out -> summary : Table
Reference:      Virtanen et al. (2020), Nat. Methods 17, 261-272; Student (1908)
METHODS:        docs/METHODS.md#stats-describe
Implementation: NumPy summaries plus ``scipy.stats`` t quantile, skewness and kurtosis
Fitted:         No (descriptive summary of the selected input series)
Reviewer:       Quan

Computes mean, sample SD (ddof=1), standard error, t confidence interval, median,
quartiles, IQR, min, max and biased Fisher-Pearson skewness and excess kurtosis per
group (first-appearance order). Constant groups give CI bounds equal to the mean and
zero skewness/kurtosis; fewer than two samples raise ``BLOCK_STATS_INSUFFICIENT_SAMPLES``.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, port
from vibechem_core.blocks.stats._common import (
    extract_group_labels,
    extract_numeric_series,
    group_indices,
    insufficient,
)
from vibechem_core.data import SpectralDataset

TARGETS = ("y", "metadata", "wavelength")
GROUP_BY = ("all", "classes", "group_ids", "metadata")


@dataclass(frozen=True)
class DescribeParams:
    target: str = Param("y", choices=TARGETS, essential=True, control="segmented", preview=True)
    column: str = Param(
        "",
        visible_if=("target", ("y", "metadata")),
        essential=True,
        control="column_picker",
        preview=True,
    )
    wavelength: float = Param(
        0.0, visible_if=("target", ("wavelength",)), essential=True, preview=True
    )
    group_by: str = Param(
        "all", choices=GROUP_BY, essential=True, control="segmented", preview=True
    )
    group_column: str = Param(
        "",
        visible_if=("group_by", ("metadata",)),
        essential=True,
        control="column_picker",
        preview=True,
    )
    confidence: float = Param(0.95, min=0.5, max=0.9999, control="slider", preview=True)


class Describe(Block):
    block_id = "stats.describe"
    version = "1.0.2"  # a constant series has SD 0 whatever the rounding
    icon = "glyph-stats-describe"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("summary", "Table"),)
    params_type = DescribeParams

    def apply(self, spectra: SpectralDataset, params: DescribeParams) -> dict[str, NDArray[Any]]:
        # Step 1: Resolve the numeric series and the group labels
        from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        values, _, _ = extract_numeric_series(
            spectra, params.target, params.column, params.wavelength
        )
        labels = extract_group_labels(spectra, params.group_by, params.group_column)
        groups = group_indices(labels)

        groups_out: list[str] = []
        ns: list[int] = []
        means: list[float] = []
        stds: list[float] = []
        ses: list[float] = []
        ci_lows: list[float] = []
        ci_highs: list[float] = []
        medians: list[float] = []
        q25s: list[float] = []
        q75s: list[float] = []
        iqrs: list[float] = []
        mins: list[float] = []
        maxs: list[float] = []
        skewnesses: list[float] = []
        kurtoses: list[float] = []

        # Step 2: Per-group summaries in first-appearance order
        for label, idx in groups:
            vals = values[idx]
            n = int(vals.size)
            if n < 2:
                raise insufficient("describe", "too_few_samples", minimum=2, found=n, group=label)
            mean = float(np.mean(vals))
            # a rounded mean leaves an SD > 0
            std = float(np.std(vals, ddof=1)) if float(np.ptp(vals)) > 0.0 else 0.0
            se = std / math.sqrt(n)
            t_crit = float(cast(Any, sp_stats).t.ppf(0.5 + params.confidence / 2.0, df=n - 1))
            half = t_crit * se
            q25, median, q75 = (float(v) for v in np.percentile(vals, [25.0, 50.0, 75.0]))
            if std > 0.0:
                skewness = float(cast(Any, sp_stats).skew(vals, bias=True))
                kurtosis = float(cast(Any, sp_stats).kurtosis(vals, fisher=True, bias=True))
            else:
                skewness = 0.0
                kurtosis = 0.0

            # Step 3: Append one summary row per group
            groups_out.append(label)
            ns.append(n)
            means.append(mean)
            stds.append(std)
            ses.append(se)
            ci_lows.append(mean - half)
            ci_highs.append(mean + half)
            medians.append(median)
            q25s.append(q25)
            q75s.append(q75)
            iqrs.append(q75 - q25)
            mins.append(float(np.min(vals)))
            maxs.append(float(np.max(vals)))
            skewnesses.append(skewness)
            kurtoses.append(kurtosis)

        return {
            "group": np.array(groups_out, dtype=np.str_),
            "n": np.array(ns, dtype=np.int64),
            "mean": np.array(means, dtype=np.float64),
            "std": np.array(stds, dtype=np.float64),
            "se": np.array(ses, dtype=np.float64),
            "ci_low": np.array(ci_lows, dtype=np.float64),
            "ci_high": np.array(ci_highs, dtype=np.float64),
            "median": np.array(medians, dtype=np.float64),
            "q25": np.array(q25s, dtype=np.float64),
            "q75": np.array(q75s, dtype=np.float64),
            "iqr": np.array(iqrs, dtype=np.float64),
            "min": np.array(mins, dtype=np.float64),
            "max": np.array(maxs, dtype=np.float64),
            "skewness": np.array(skewnesses, dtype=np.float64),
            "kurtosis": np.array(kurtoses, dtype=np.float64),
        }
