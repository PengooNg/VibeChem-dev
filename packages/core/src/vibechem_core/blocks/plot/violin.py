# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/plot/violin.py
"""
Block:          Violin plot
Class:          plot
Ports:          in  -> spectra | table | results : Spectra | Table | Results (one of them)
                out -> figure   : Figure
                out -> selected : Spectra (from a Spectra input), else Table
Reference:      Hintze & Nelson (1998), Am. Stat. 52(2), 181-184;
                Virtanen et al. (2020), Nat. Methods 17, 261-272 (SciPy)
METHODS:        — (display; the statistics are defined below)
Implementation: wraps ``scipy.stats.gaussian_kde``
Fitted:         No
Reviewer:       Quan

Gaussian kernel density of each group on 128 points, two kernel widths past its smallest and
largest value. A group without spread has no density: it keeps its median and quartiles and
is named in the warnings.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from vibechem_core.block import Block, Param
from vibechem_core.blocks.plot._common import (
    OUTPUTS,
    TABLE_INPUTS,
    Item,
    PlotParams,
    Table,
    axis_label,
    density,
    load,
    make_figure,
)
from vibechem_core.blocks.plot.box import box_stats
from vibechem_core.blocks.stats import BLOCK_STATS_INSUFFICIENT_SAMPLES
from vibechem_core.data import Results, SpectralDataset

N_GRID = 128


@dataclass(frozen=True)
class _Data:
    value: str = Param("", essential=True, control="column_picker")
    group_by: str = Param("", essential=True, control="column_picker")
    show_points: bool = Param(False, essential=True)
    bandwidth: str = Param("scott", choices=("scott", "silverman", "custom"), control="segmented")
    bandwidth_factor: float = Param(
        0.3, min=0.01, max=10.0, visible_if=("bandwidth", ("custom",)), control="slider"
    )
    subplot_by: str = Param("", control="column_picker")


@dataclass(frozen=True)
class ViolinParams(PlotParams, _Data):
    pass


class ViolinPlot(Block):
    block_id = "plot.violin"
    version = "1.0.0"
    icon = "glyph-plot-violin"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = TABLE_INPUTS
    outputs = OUTPUTS
    params_type = ViolinParams
    implementation = ("scipy", "scipy.stats.gaussian_kde")

    def apply(
        self,
        params: ViolinParams,
        spectra: SpectralDataset | None = None,
        table: Table | None = None,
        results: Results | None = None,
    ) -> dict[str, Any]:
        # Step 1: Read the value column and the groups
        data = load(spectra, table, results)
        selection, selected = data.select(params)
        name = data.pick("value", params.value)
        values = data.number("value", name)
        finite = np.isfinite(values)
        panels, cells = data.cells(params.group_by, params.subplot_by)
        warnings = data.missing(finite)

        series: list[Item] = []
        for cell in cells:
            at = cell.at[finite[cell.at]]
            if at.size == 0:
                continue
            v = values[at]

            # Step 2: Kernel width h = factor x SD, with factor n^(-1/5) (Scott) or
            # (3n/4)^(-1/5) (Silverman); the grid runs from min - 2h to max + 2h
            n = v.size
            factor = {
                "scott": n**-0.2,
                "silverman": (0.75 * n) ** -0.2,
                "custom": params.bandwidth_factor,
            }[params.bandwidth]
            h = factor * float(v.std(ddof=1)) if n > 1 else 0.0
            points = np.linspace(v.min() - 2 * h, v.max() + 2 * h, N_GRID)

            # Step 3: Density on the grid
            shape = density(v, factor, points)
            if shape is None:
                details = {"test": "kde", "reason": "zero_variance", "group": cell.name}
                warnings.append({"code": BLOCK_STATS_INSUFFICIENT_SAMPLES, "params": details})
            shown = at if params.show_points else at[:0]
            series.append(
                {"type": "violin", "panel": cell.panel, "name": cell.name, **box_stats(v),
                 "grid": None if shape is None else points, "density": shape,
                 "points": values[shown], "rows": data.rows[shown]}
            )  # fmt: skip
        encodings = {
            "value": name, "group_by": params.group_by or None, "show_points": params.show_points,
        }  # fmt: skip
        figure = make_figure(
            "violin", params, series, selection=selection, encodings=encodings, panels=panels,
            x=axis_label(params.group_by or None), y=data.label(name), warnings=warnings,
        )  # fmt: skip
        return {"figure": figure, "selected": selected}
