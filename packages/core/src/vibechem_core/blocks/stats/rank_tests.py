# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/stats/rank_tests.py
"""
Block:          Non-parametric rank tests
Class:          stats
Ports:          in  -> spectra : Spectra
                out -> table   : Table
                out -> results : Results
Reference:      Mann & Whitney (1947); Wilcoxon (1945); Kruskal & Wallis (1952);
                Virtanen et al. (2020), Nat. Methods 17, 261-272
METHODS:        docs/METHODS.md#stats-rank-tests
Implementation: wraps ``scipy.stats.mannwhitneyu``, ``wilcoxon`` and ``kruskal``
Fitted:         No (rank-based hypothesis tests on the selected input series)
Reviewer:       Quan

Mann-Whitney U, Wilcoxon signed-rank and Kruskal-Wallis H tests. Exactly two
groups are required for Mann-Whitney and Wilcoxon; paired Wilcoxon requires equal
group sizes and at least one non-zero difference; Kruskal-Wallis requires at least
two groups and non-constant pooled values. All insufficient or degenerate cases
raise ``BLOCK_STATS_INSUFFICIENT_SAMPLES``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, port
from vibechem_core.blocks.stats._common import (
    extract_group_labels,
    extract_numeric_series,
    finite_or_raise,
    group_indices,
    insufficient,
    pair_rows,
)
from vibechem_core.data import Results, SpectralDataset

TESTS = ("mann_whitney", "wilcoxon", "kruskal")
TARGETS = ("y", "metadata", "wavelength")
GROUPINGS = ("classes", "group_ids", "metadata")
ALTERNATIVES = ("two-sided", "less", "greater")


@dataclass(frozen=True)
class RankTestsParams:
    test: str = Param(
        "mann_whitney", choices=TESTS, essential=True, control="segmented", preview=True
    )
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
        "classes", choices=GROUPINGS, essential=True, control="segmented", preview=True
    )
    group_column: str = Param(
        "",
        visible_if=("group_by", ("metadata",)),
        essential=True,
        control="column_picker",
        preview=True,
    )
    alternative: str = Param(
        "two-sided",
        choices=ALTERNATIVES,
        visible_if=("test", ("mann_whitney", "wilcoxon")),
        control="segmented",
        preview=True,
    )
    alpha: float = Param(0.05, min=0.0001, max=0.5, control="slider", preview=True)


class RankTests(Block):
    block_id = "stats.rank_tests"
    version = "1.1.0"
    icon = "glyph-stats-rank-tests"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("table", "Table"), port("results", "Results"))
    params_type = RankTestsParams

    def apply(self, spectra: SpectralDataset, params: RankTestsParams) -> dict[str, Any]:
        # Step 1: Resolve the numeric series and groups
        from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        values, col_name, unit = extract_numeric_series(
            spectra, params.target, params.column, params.wavelength
        )
        labels = extract_group_labels(spectra, params.group_by, params.group_column)
        groups = group_indices(labels)
        test = params.test

        if test in ("mann_whitney", "wilcoxon"):
            # Step 2: Two-group rank test validation
            if len(groups) != 2:
                raise insufficient(test, "wrong_group_count", expected=2, found=len(groups))
            (label_a, idx_a), (label_b, idx_b) = groups
            group_a = values[idx_a]
            group_b = values[idx_b]
            n_a, n_b = int(group_a.size), int(group_b.size)
            paired_by = ""
            if test == "mann_whitney":
                if n_a < 2:
                    raise insufficient(test, "too_few_samples", minimum=2, found=n_a, group=label_a)
                if n_b < 2:
                    raise insufficient(test, "too_few_samples", minimum=2, found=n_b, group=label_b)
                result = cast(Any, sp_stats).mannwhitneyu(
                    group_a, group_b, alternative=params.alternative
                )
            else:
                if n_a != n_b:
                    raise insufficient(test, "unequal_pair_lengths", n_a=n_a, n_b=n_b)
                if n_a < 2:
                    raise insufficient(test, "too_few_samples", minimum=2, found=n_a)
                idx_a, idx_b, paired_by = pair_rows(spectra, idx_a, idx_b)
                group_a, group_b = values[idx_a], values[idx_b]
                if not bool(np.any((group_a - group_b) != 0.0)):
                    raise insufficient(test, "zero_variance")
                result = cast(Any, sp_stats).wilcoxon(
                    group_a, group_b, alternative=params.alternative
                )
            statistic = float(result.statistic)
            p_value = float(result.pvalue)
            statistic, p_value = finite_or_raise(test, statistic, p_value)
            n_total = n_a + n_b
            reject = bool(p_value < params.alpha)
            table: dict[str, NDArray[Any]] = {
                "test": np.array([test], dtype=np.str_),
                "n_groups": np.array([2], dtype=np.int64),
                "n_total": np.array([n_total], dtype=np.int64),
                "statistic": np.array([statistic], dtype=np.float64),
                "p_value": np.array([p_value], dtype=np.float64),
                "reject_h0": np.array([reject], dtype=np.bool_),
            }
            details: dict[str, Any] = {
                "test": test,
                "alternative": params.alternative,
                "alpha": float(params.alpha),
                "target": col_name,
                "groups": [label_a, label_b],
                "n_a": n_a,
                "n_b": n_b,
            }
            if test == "wilcoxon":
                details["paired_by"] = paired_by
            results = Results(
                kind="statistics",
                metrics={
                    "statistic": statistic,
                    "p_value": p_value,
                    "n_groups": 2.0,
                    "n_total": float(n_total),
                },
                y_unit=unit,
                details=details,
            )
            return {"table": table, "results": results}

        # Step 3: Kruskal-Wallis across two or more groups
        if len(groups) < 2:
            raise insufficient(test, "too_few_groups", minimum=2, found=len(groups))
        names: list[str] = []
        arrays: list[NDArray[np.float64]] = []
        for label, idx in groups:
            vals = values[idx]
            if int(vals.size) < 2:
                raise insufficient(
                    test,
                    "too_few_samples",
                    minimum=2,
                    found=int(vals.size),
                    group=label,
                )
            names.append(label)
            arrays.append(vals)
        if float(np.ptp(np.concatenate(arrays))) == 0.0:
            raise insufficient(test, "zero_variance")
        result = cast(Any, sp_stats).kruskal(*arrays)
        statistic = float(result.statistic)
        p_value = float(result.pvalue)
        statistic, p_value = finite_or_raise(test, statistic, p_value)
        n_groups = len(groups)
        n_total = int(values.size)
        reject = bool(p_value < params.alpha)
        table = {
            "test": np.array([test], dtype=np.str_),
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
                "n_total": float(n_total),
            },
            y_unit=unit,
            details={
                "test": test,
                "alpha": float(params.alpha),
                "target": col_name,
                "groups": names,
                "n_total": n_total,
                "reject_h0": reject,
            },
        )
        return {"table": table, "results": results}
