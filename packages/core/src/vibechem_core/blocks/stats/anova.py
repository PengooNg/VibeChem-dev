# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/stats/anova.py
"""
Block:          Analysis of variance (one-way and two-way ANOVA)
Class:          stats
Ports:          in  -> spectra : Spectra
                out -> table   : Table
                out -> results : Results
Reference:      Tukey (1949); Virtanen et al. (2020), Nat. Methods 17, 261-272
METHODS:        docs/METHODS.md#stats-group-tests
Implementation: runs the ANOVA of ``stats.group_tests`` (``scipy.stats`` and NumPy OLS)
Fitted:         No (hypothesis tests on the selected input series)
Reviewer:       Quan
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any

from vibechem_core.block import Block, Param, port
from vibechem_core.blocks.stats.group_tests import (
    GROUPINGS,
    TARGETS,
    GroupTests,
    GroupTestsParams,
)
from vibechem_core.data import SpectralDataset

TESTS = ("anova_oneway", "anova_twoway")


@dataclass(frozen=True)
class AnovaParams:
    test: str = Param(
        "anova_oneway", choices=TESTS, essential=True, control="segmented", preview=True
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
    factor_b_by: str = Param(
        "metadata",
        choices=GROUPINGS,
        visible_if=("test", ("anova_twoway",)),
        essential=True,
        control="segmented",
        preview=True,
    )
    factor_b_column: str = Param(
        "",
        visible_if=("test", ("anova_twoway",)),
        essential=True,
        control="column_picker",
        preview=True,
    )
    ss_type: int = Param(
        2,
        choices=(1, 2, 3),
        visible_if=("test", ("anova_twoway",)),
        control="segmented",
        preview=True,
    )
    tukey_hsd: bool = Param(True, preview=True)
    alpha: float = Param(0.05, min=0.0001, max=0.5, control="slider", preview=True)


class Anova(Block):
    block_id = "stats.anova"
    version = "1.0.0"
    icon = "glyph-stats-group-tests"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("table", "Table"), port("results", "Results"))
    params_type = AnovaParams

    def apply(self, spectra: SpectralDataset, params: AnovaParams) -> dict[str, Any]:
        # Step 1: Run the chosen ANOVA of stats.group_tests (same parameter names there)
        return GroupTests().compute(spectra, GroupTestsParams(**asdict(params)))
