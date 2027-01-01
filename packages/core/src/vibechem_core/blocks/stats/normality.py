# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/stats/normality.py
"""
Block:          Normality and homogeneity of variance tests
Class:          stats
Ports:          in  -> spectra : Spectra
                out -> table   : Table
                out -> results : Results
Reference:      Shapiro & Wilk (1965); Levene (1960); Brown & Forsythe (1974);
                Virtanen et al. (2020), Nat. Methods 17, 261-272
METHODS:        docs/METHODS.md#stats-normality
Implementation: wraps ``scipy.stats.shapiro`` and ``scipy.stats.levene``
Fitted:         No (per-group test on the selected input series)
Reviewer:       Quan

``shapiro`` tests each group (or all rows) for normality; ``levene`` tests equality
of group variances with ``center`` median, mean or trimmed. Too few observations,
fewer than two groups or degenerate zero-variance data raise
``BLOCK_STATS_INSUFFICIENT_SAMPLES`` instead of returning NaN.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, port
from vibechem_core.blocks.stats._common import (
    extract_group_labels,
    extract_numeric_series,
    finite_or_raise,
    group_indices,
    insufficient,
)
from vibechem_core.data import Results, SpectralDataset
from vibechem_core.errors import ParamError

TESTS = ("shapiro", "levene")
TARGETS = ("y", "metadata", "wavelength")
GROUP_BY = ("all", "classes", "group_ids", "metadata")
CENTERS = ("median", "mean", "trimmed")


@dataclass(frozen=True)
class NormalityParams:
    test: str = Param("shapiro", choices=TESTS, essential=True, control="segmented", preview=True)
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
    center: str = Param(
        "median",
        choices=CENTERS,
        visible_if=("test", ("levene",)),
        essential=True,
        control="segmented",
        preview=True,
    )
    alpha: float = Param(0.05, min=0.0001, max=0.5, control="slider", preview=True)


class NormalityTest(Block):
    block_id = "stats.normality"
    version = "1.0.1"
    icon = "glyph-stats-normality"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("table", "Table"), port("results", "Results"))
    params_type = NormalityParams

    def apply(self, spectra: SpectralDataset, params: NormalityParams) -> dict[str, Any]:
        # Step 1: Resolve the numeric series
        values, col_name, unit = extract_numeric_series(
            spectra, params.target, params.column, params.wavelength
        )
        if params.test == "shapiro":
            return self._shapiro(spectra, values, col_name, unit, params)
        return self._levene(spectra, values, col_name, unit, params)

    def _shapiro(
        self,
        spectra: SpectralDataset,
        values: NDArray[np.float64],
        col_name: str,
        unit: str | None,
        params: NormalityParams,
    ) -> dict[str, Any]:
        # Step 2: Resolve groups and run Shapiro-Wilk per group
        from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        labels = extract_group_labels(spectra, params.group_by, params.group_column)
        groups = group_indices(labels)
        group_names: list[str] = []
        ns: list[int] = []
        statistics: list[float] = []
        p_values: list[float] = []
        rejects: list[bool] = []
        details_groups: list[dict[str, Any]] = []
        for label, idx in groups:
            vals = values[idx]
            n = int(vals.size)
            if n < 3:
                raise insufficient("shapiro", "too_few_samples", minimum=3, found=n, group=label)
            if float(np.ptp(vals)) == 0.0:
                raise insufficient("shapiro", "zero_variance", group=label)
            result = cast(Any, sp_stats).shapiro(vals)
            statistic = float(result.statistic)
            p_value = float(result.pvalue)
            statistic, p_value = finite_or_raise("shapiro", statistic, p_value, group=label)
            reject = bool(p_value < params.alpha)
            group_names.append(label)
            ns.append(n)
            statistics.append(statistic)
            p_values.append(p_value)
            rejects.append(reject)
            details_groups.append(
                {
                    "group": label,
                    "n": n,
                    "statistic": statistic,
                    "p_value": p_value,
                    "reject_h0": reject,
                }
            )

        table: dict[str, NDArray[Any]] = {
            "group": np.array(group_names, dtype=np.str_),
            "n": np.array(ns, dtype=np.int64),
            "statistic": np.array(statistics, dtype=np.float64),
            "p_value": np.array(p_values, dtype=np.float64),
            "reject_h0": np.array(rejects, dtype=np.bool_),
        }
        # Worst-case (minimum) W and p across groups summarise a multi-group screen.
        results = Results(
            kind="statistics",
            metrics={
                "statistic": float(min(statistics)),
                "p_value": float(min(p_values)),
                "n_groups": float(len(groups)),
            },
            y_unit=unit,
            details={
                "test": "shapiro",
                "alpha": float(params.alpha),
                "target": col_name,
                "groups": details_groups,
            },
        )
        return {"table": table, "results": results}

    def _levene(
        self,
        spectra: SpectralDataset,
        values: NDArray[np.float64],
        col_name: str,
        unit: str | None,
        params: NormalityParams,
    ) -> dict[str, Any]:
        # Step 3: Resolve groups and validate the Levene design
        from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        if params.group_by == "all":
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": "group_by",
                    "reason": "constraint",
                    "constraint": "group_by != all",
                },
            )
        labels = extract_group_labels(spectra, params.group_by, params.group_column)
        groups = group_indices(labels)
        if len(groups) < 2:
            raise insufficient("levene", "too_few_groups", minimum=2, found=len(groups))
        arrays: list[NDArray[np.float64]] = []
        for label, idx in groups:
            vals = values[idx]
            n = int(vals.size)
            if n < 2:
                raise insufficient("levene", "too_few_samples", minimum=2, found=n, group=label)
            arrays.append(vals)
        if all(float(np.ptp(arr)) == 0.0 for arr in arrays):
            raise insufficient("levene", "zero_variance")

        # Step 4: Run Levene's test on absolute deviations from the chosen center
        result = cast(Any, sp_stats).levene(*arrays, center=params.center)
        statistic = float(result.statistic)
        p_value = float(result.pvalue)
        statistic, p_value = finite_or_raise("levene", statistic, p_value)
        reject = bool(p_value < params.alpha)
        n_groups = len(groups)
        n_total = int(values.size)

        table: dict[str, NDArray[Any]] = {
            "test": np.array(["levene"], dtype=np.str_),
            "n_groups": np.array([n_groups], dtype=np.int64),
            "n_total": np.array([n_total], dtype=np.int64),
            "statistic": np.array([statistic], dtype=np.float64),
            "p_value": np.array([p_value], dtype=np.float64),
            "reject_h0": np.array([reject], dtype=np.bool_),
        }
        results = Results(
            kind="statistics",
            metrics={
                "statistic": statistic,
                "p_value": p_value,
                "n_groups": float(n_groups),
            },
            y_unit=unit,
            details={
                "test": "levene",
                "center": params.center,
                "alpha": float(params.alpha),
                "target": col_name,
            },
        )
        return {"table": table, "results": results}
