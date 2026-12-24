# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/plot/scatter.py
"""
Block:          Scatter plot
Class:          plot
Ports:          in  -> spectra | table | results : Spectra | Table | Results (one of them)
                out -> figure   : Figure
                out -> selected : Spectra (from a Spectra input), else Table
Reference:      — (display)
METHODS:        — (no method: nothing is estimated)
Implementation: own NumPy code
Fitted:         No
Reviewer:       Quan

One point per row. A preset only fills in empty ``x`` and ``y``: ``pca_scores`` with
``pc_1`` and ``pc_2``, ``predicted_vs_measured`` with ``y_true_<col>`` and ``y_pred_<col>``
plus the y = x line. Rows with a missing x or y are left out and counted in the warnings.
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
    PlotData,
    PlotParams,
    Table,
    invalid,
    load,
    make_figure,
)
from vibechem_core.data import Results, SpectralDataset


@dataclass(frozen=True)
class _Data:
    preset: str = Param(
        "custom",
        choices=("custom", "pca_scores", "predicted_vs_measured"),
        essential=True,
        control="segmented",
    )
    x: str = Param("", essential=True, control="column_picker")
    y: str = Param("", essential=True, control="column_picker")
    color_by: str = Param("", essential=True, control="column_picker")
    size_by: str = Param("", control="column_picker")
    label_by: str = Param("", control="column_picker")
    subplot_by: str = Param("", control="column_picker")


@dataclass(frozen=True)
class ScatterParams(PlotParams, _Data):
    pass


def _axes(data: PlotData, params: ScatterParams) -> tuple[str, str]:
    """The x and y columns: the given ones, else the preset's, else the first numeric ones."""
    x, y = params.x, params.y
    if params.preset == "pca_scores":
        x, y = x or "pc_1", y or "pc_2"
    elif params.preset == "predicted_vs_measured":
        x = x or next((k for k in data.columns if k.startswith("y_true_")), "")
        y = y or x.replace("y_true_", "y_pred_", 1)
        if not x:
            raise invalid("preset", "the input must have y_true and y_pred columns")
    x = data.pick("x", x, skip=y)
    return x, data.pick("y", y, skip=x)


class ScatterPlot(Block):
    block_id = "plot.scatter"
    version = "1.0.0"
    icon = "glyph-plot-scatter"
    fitted = False
    cost = "light"
    inputs = TABLE_INPUTS
    outputs = OUTPUTS
    params_type = ScatterParams

    def apply(
        self,
        params: ScatterParams,
        spectra: SpectralDataset | None = None,
        table: Table | None = None,
        results: Results | None = None,
    ) -> dict[str, Any]:
        # Step 1: Read the columns; rows without x or y cannot be drawn
        data = load(spectra, table, results)
        selection, selected = data.select(params)
        x_name, y_name = _axes(data, params)
        x, y = data.number("x", x_name), data.number("y", y_name)
        finite = np.isfinite(x) & np.isfinite(y)
        size = data.number("size_by", params.size_by) if params.size_by else None
        labels = data.labels("label_by", params.label_by) if params.label_by else None

        # Step 2: Colour by a scale (one series) or by groups (one series each)
        scale = bool(params.color_by) and data.is_scale("color_by", params.color_by)
        color = data.number("color_by", params.color_by) if scale else None
        panels, cells = data.cells("" if scale else params.color_by, params.subplot_by)

        # Step 3: One series of points per group and panel
        series: list[Item] = []
        for cell in cells:
            at = cell.at[finite[cell.at]]
            series.append(
                {"type": "points", "panel": cell.panel, "name": cell.name,
                 "x": x[at], "y": y[at], "rows": data.rows[at],
                 "color": None if color is None else color[at],
                 "size": None if size is None else size[at],
                 "labels": None if labels is None else labels[at]}
            )  # fmt: skip
        encodings = {
            "preset": params.preset, "x": x_name, "y": y_name,
            "color_by": params.color_by or None, "color_scale": scale,
            "size_by": params.size_by or None, "label_by": params.label_by or None,
            "identity_line": params.preset == "predicted_vs_measured",
        }  # fmt: skip
        figure = make_figure(
            "scatter", params, series, selection=selection, encodings=encodings, panels=panels,
            x=data.label(x_name), y=data.label(y_name), warnings=data.missing(finite),
        )  # fmt: skip
        return {"figure": figure, "selected": selected}
