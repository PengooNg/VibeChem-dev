# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/plot/bar.py
"""
Block:          Bar plot
Class:          plot
Ports:          in  -> spectra | table | results | model :
                       Spectra | Table | Results | Model (one of them)
                out -> figure   : Figure
                out -> selected : Spectra (from a Spectra input), else Table
Reference:      — (display; t interval of the mean for ``ci``)
METHODS:        docs/METHODS.md#vip (the ``vip`` preset reads VIP from a PLS model)
Implementation: own NumPy code; t quantile from ``scipy.stats``
Fitted:         No
Reviewer:       Quan

Without ``group_by`` one bar per row; with it one bar per group at the mean, with SD, SE or
CI bars. The presets fill in an empty ``value``: ``vip`` with the VIP score of a PLS model or
of a selection block and a line at 1, ``coefficients`` with the regression coefficients.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from vibechem_core.block import Block, Param, State, port
from vibechem_core.blocks.plot._common import (
    OUTPUTS,
    TABLE_INPUTS,
    Item,
    PlotData,
    PlotParams,
    Table,
    axis_label,
    half_width,
    invalid,
    load,
    make_figure,
    mean_sd,
)
from vibechem_core.data import Results, SpectralDataset


@dataclass(frozen=True)
class _Data:
    preset: str = Param(
        "custom", choices=("custom", "vip", "coefficients"), essential=True, control="segmented"
    )
    value: str = Param("", essential=True, control="column_picker")
    category: str = Param("", essential=True, control="column_picker")
    group_by: str = Param("", essential=True, control="column_picker")
    error: str = Param(
        "none", choices=("none", "sd", "se", "ci"), essential=True, control="segmented"
    )
    confidence: float = Param(0.95, min=0.5, max=0.9999, visible_if=("error", ("ci",)))
    subplot_by: str = Param("", control="column_picker")


@dataclass(frozen=True)
class BarParams(PlotParams, _Data):
    pass


def _value(data: PlotData, params: BarParams) -> str:
    """The value column: the given one, else the preset's, else the first numeric one."""
    if params.value or params.preset == "custom":
        return data.pick("value", params.value)
    wanted = ("vip", "score") if params.preset == "vip" else ("coefficient",)
    found = next((k for k in wanted if k in data.columns), None)
    if found is None and params.preset == "coefficients":
        found = next((k for k in data.columns if k.startswith("coef_")), None)
    if found is None:
        raise invalid("preset", "the input must have the column of the preset", params.preset)
    return found


class BarPlot(Block):
    block_id = "plot.bar"
    version = "1.0.0"
    icon = "glyph-plot-bar"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = (*TABLE_INPUTS, port("model", "Model", required=False))
    outputs = OUTPUTS
    params_type = BarParams

    def apply(
        self,
        params: BarParams,
        spectra: SpectralDataset | None = None,
        table: Table | None = None,
        results: Results | None = None,
        model: State | None = None,
    ) -> dict[str, Any]:
        # Step 1: Read the value column
        data = load(spectra, table, results, model)
        selection, selected = data.select(params)
        name = _value(data, params)
        values = data.number("value", name)
        finite = np.isfinite(values)
        if params.error != "none" and not params.group_by:
            raise invalid("error", "error bars need group_by", params.error)
        panels, cells = data.cells(params.group_by, params.subplot_by)
        series: list[Item] = []

        if params.group_by:
            # Step 2a: One bar per group: mean of its values, and the error bar
            category = params.group_by
            for i in range(len(panels)):
                groups = [
                    (c.name, at) for c in cells if c.panel == i and (at := c.at[finite[c.at]]).size
                ]
                found = [mean_sd(values[at, np.newaxis]) for _, at in groups]
                mean = np.array([m[0] for m, _, _ in found], dtype=np.float64)
                sd = np.array([s[0] for _, s, _ in found], dtype=np.float64)
                n = np.array([k[0] for _, _, k in found], dtype=np.int64)
                error = None
                if params.error != "none":
                    error = half_width(params.error, sd, n, params.confidence)
                series.append(
                    {"type": "bars", "panel": i, "name": "",
                     "x": np.array([g for g, _ in groups], dtype=np.str_), "y": mean,
                     "error": error, "n": n, "rows": [data.rows[at] for _, at in groups]}
                )  # fmt: skip
        else:
            # Step 2b: One bar per row, named by the axis value, the sample or the row number
            category = params.category or next(
                (k for k in ("axis", "sample_id") if k in data.columns), ""
            )
            x = data.column("category", category) if category else data.rows
            for cell in cells:
                at = cell.at[finite[cell.at]]
                series.append(
                    {"type": "bars", "panel": cell.panel, "name": "", "x": x[at],
                     "y": values[at], "error": None, "n": None, "rows": data.rows[at]}
                )  # fmt: skip
        encodings = {
            "preset": params.preset, "value": name, "group_by": params.group_by or None,
            "error": params.error,
            "reference_lines": [{"axis": "y", "value": 1.0}] if params.preset == "vip" else [],
        }  # fmt: skip
        label = data.label(category) if category else axis_label(key="plot.axis.row")
        figure = make_figure(
            "bar", params, series, selection=selection, encodings=encodings, panels=panels,
            x=label, y=data.label(name), warnings=data.missing(finite),
        )  # fmt: skip
        return {"figure": figure, "selected": selected}
