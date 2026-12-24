# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/plot/box.py
"""
Block:          Box plot
Class:          plot
Ports:          in  -> spectra | table | results : Spectra | Table | Results (one of them)
                out -> figure   : Figure
                out -> selected : Spectra (from a Spectra input), else Table
Reference:      Tukey (1977), Exploratory Data Analysis (whiskers at 1.5 IQR);
                McGill, Tukey & Larsen (1978), Am. Stat. 32(1), 12-16 (notches)
METHODS:        — (display; the statistics are defined below)
Implementation: own NumPy code (``numpy.percentile``, linear interpolation)
Fitted:         No
Reviewer:       Quan

Box = quartiles, whiskers = the furthest values within 1.5 IQR of the box, notch =
median ± 1.57 IQR / √n. Missing values are left out and counted in the warnings.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

import numpy as np

from vibechem_core.block import Block, Param
from vibechem_core.blocks.plot._common import (
    OUTPUTS,
    TABLE_INPUTS,
    Floats,
    Item,
    PlotParams,
    Table,
    axis_label,
    load,
    make_figure,
)
from vibechem_core.data import Results, SpectralDataset


@dataclass(frozen=True)
class _Data:
    value: str = Param("", essential=True, control="column_picker")
    group_by: str = Param("", essential=True, control="column_picker")
    show_points: bool = Param(False, essential=True)
    show_mean: bool = Param(False)
    notch: bool = Param(False)
    subplot_by: str = Param("", control="column_picker")


@dataclass(frozen=True)
class BoxParams(PlotParams, _Data):
    pass


def box_stats(values: Floats) -> Item:
    """Tukey box of at least one finite value."""
    # Step 2: Quartiles
    q1, median, q3 = (float(q) for q in np.percentile(values, (25, 50, 75)))
    iqr = q3 - q1
    # Step 3: Whiskers end at the furthest value inside the fences, never inside the box
    above, below = values[values <= q3 + 1.5 * iqr], values[values >= q1 - 1.5 * iqr]
    high, low = max(float(above.max()), q3), min(float(below.min()), q1)
    # Step 4: Notch (approximate 95 % interval of the median)
    notch = 1.57 * iqr / math.sqrt(values.size)
    return {
        "q1": q1, "median": median, "q3": q3, "whisker_low": low, "whisker_high": high,
        "mean": float(values.mean()), "notch_low": median - notch, "notch_high": median + notch,
        "n": int(values.size),
    }  # fmt: skip


class BoxPlot(Block):
    block_id = "plot.box"
    version = "1.0.0"
    icon = "glyph-plot-box"
    fitted = False
    cost = "light"
    inputs = TABLE_INPUTS
    outputs = OUTPUTS
    params_type = BoxParams

    def apply(
        self,
        params: BoxParams,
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

        # Step 5: One box per group; its outliers are always listed, all points on request
        series: list[Item] = []
        for cell in cells:
            at = cell.at[finite[cell.at]]
            if at.size == 0:
                continue
            v = values[at]
            stats = box_stats(v)
            out = (v < stats["whisker_low"]) | (v > stats["whisker_high"])
            shown = at if params.show_points else at[out]
            series.append(
                {"type": "box", "panel": cell.panel, "name": cell.name, **stats,
                 "outliers": v[out], "points": values[shown], "rows": data.rows[shown]}
            )  # fmt: skip
        encodings = {
            "value": name, "group_by": params.group_by or None, "notch": params.notch,
            "show_mean": params.show_mean, "show_points": params.show_points,
        }  # fmt: skip
        figure = make_figure(
            "box", params, series, selection=selection, encodings=encodings, panels=panels,
            x=axis_label(params.group_by or None), y=data.label(name),
            warnings=data.missing(finite),
        )  # fmt: skip
        return {"figure": figure, "selected": selected}
