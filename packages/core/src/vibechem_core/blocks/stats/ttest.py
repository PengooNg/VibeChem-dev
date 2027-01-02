# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/stats/ttest.py
"""
Block:          t-tests (one-sample, independent, paired)
Class:          stats
Ports:          in  -> spectra : Spectra
                out -> table   : Table
                out -> results : Results
Reference:      Student (1908); Welch (1947); Virtanen et al. (2020),
                Nat. Methods 17, 261-272
METHODS:        docs/METHODS.md#stats-group-tests
Implementation: runs the t-tests of ``stats.group_tests`` (``scipy.stats``)
Fitted:         No (hypothesis tests on the selected input series)
Reviewer:       Quan

The table also holds the confidence interval (``ci_low``, ``ci_high``) of the mean
(one-sample) or of the mean difference (two groups); the open end of a one-sided test is
blank (NaN).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from vibechem_core.block import Block, Param, port
from vibechem_core.blocks.stats.group_tests import (
    ALTERNATIVES,
    GROUPINGS,
    TARGETS,
    GroupTests,
    GroupTestsParams,
)
from vibechem_core.data import SpectralDataset

TESTS = ("ttest_1samp", "ttest_ind", "ttest_paired")


@dataclass(frozen=True)
class TTestParams:
    test: str = Param("ttest_ind", choices=TESTS, essential=True, control="segmented", preview=True)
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
        "classes",
        choices=GROUPINGS,
        visible_if=("test", ("ttest_ind", "ttest_paired")),
        essential=True,
        control="segmented",
        preview=True,
    )
    group_column: str = Param(
        "",
        visible_if=("group_by", ("metadata",)),
        essential=True,
        control="column_picker",
        preview=True,
    )
    mu: float = Param(0.0, visible_if=("test", ("ttest_1samp",)), essential=True, preview=True)
    alternative: str = Param("two-sided", choices=ALTERNATIVES, preview=True)
    equal_var: bool = Param(False, visible_if=("test", ("ttest_ind",)), preview=True)
    alpha: float = Param(0.05, min=0.0001, max=0.5, control="slider", preview=True)
    confidence: float = Param(0.95, min=0.5, max=0.9999, control="slider", preview=True)


class TTest(Block):
    block_id = "stats.ttest"
    version = "1.0.0"
    icon = "glyph-stats-group-tests"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("table", "Table"), port("results", "Results"))
    params_type = TTestParams

    def apply(self, spectra: SpectralDataset, params: TTestParams) -> dict[str, Any]:
        # Step 1: Run the chosen t-test of stats.group_tests, with its confidence interval
        shared = GroupTestsParams(
            test=params.test,
            target=params.target,
            column=params.column,
            wavelength=params.wavelength,
            group_by=params.group_by,
            group_column=params.group_column,
            popmean=params.mu,
            equal_var=params.equal_var,
            alternative=params.alternative,
            alpha=params.alpha,
        )
        return GroupTests().compute(spectra, shared, confidence=params.confidence)
