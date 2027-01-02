# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/plot/line.py
"""
Block:          Line plot
Class:          plot
Ports:          in  -> spectra | table | results | model :
                       Spectra | Table | Results | Model (one of them)
                out -> figure   : Figure
                out -> selected : Spectra (from a Spectra input), else Table
Reference:      — (display; SD with n - 1, SE = SD / √n)
METHODS:        docs/METHODS.md#cv (the ``rmsecv_vs_lv`` preset shows its LV curve)
Implementation: own NumPy code
Fitted:         No
Reviewer:       Quan

A table gives one line per y column (and group), sorted by x; spectra without ``x`` and
``y`` give one line per row over the spectral axis. ``mean`` averages the rows of a group at
each x. Presets: ``loadings`` of a model (or a table with ``axis`` and ``loading_<a>`` or
``pc_<a>`` columns); ``rmsecv_vs_lv`` of cross-validation ``Results``, where the band is the
SD or SE over the folds and a line marks the chosen number of LVs.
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
    split_names,
)
from vibechem_core.data import Results, SpectralDataset, draws_descending


@dataclass(frozen=True)
class _Data:
    preset: str = Param(
        "custom",
        choices=("custom", "loadings", "rmsecv_vs_lv"),
        essential=True,
        control="segmented",
    )
    x: str = Param("", essential=True, control="column_picker")
    y: str = Param("", essential=True, control="column_picker")
    group_by: str = Param("", essential=True, control="column_picker")
    show: str = Param("lines", choices=("lines", "mean"), essential=True, control="segmented")
    error: str = Param("none", choices=("none", "sd", "se"), control="segmented")


@dataclass(frozen=True)
class LineParams(PlotParams, _Data):
    pass


def _columns(data: PlotData, params: LineParams) -> tuple[str, list[str]]:
    """The x column and the y columns: the given ones, else the preset's, else numeric ones."""
    x, y = params.x, [params.y] if params.y in data.columns else split_names(params.y)
    if params.preset == "loadings":
        x = x or "axis"
        y = y or [k for k in data.columns if k.startswith(("loading_", "pc_"))]
    elif params.preset == "rmsecv_vs_lv":
        x, y = x or "lv", y or [k for k in ("rmsecv",) if k in data.columns]
    if params.preset != "custom" and (x not in data.columns or not y):
        raise invalid("preset", "the input must have the columns of the preset", params.preset)
    x = x or next((k for k in ("axis", "lv") if k in data.columns), "")
    x = data.pick("x", x, skip=y[0] if y else None)
    return x, y or [data.pick("y", "", skip=x)]


class LinePlot(Block):
    block_id = "plot.line"
    version = "1.0.1"  # the axis unit decides the direction of the x axis
    icon = "glyph-plot-line"
    fitted = False
    cost = "light"
    inputs = (*TABLE_INPUTS, port("model", "Model", required=False))
    outputs = OUTPUTS
    params_type = LineParams

    def apply(
        self,
        params: LineParams,
        spectra: SpectralDataset | None = None,
        table: Table | None = None,
        results: Results | None = None,
        model: State | None = None,
    ) -> dict[str, Any]:
        rmsecv = params.preset == "rmsecv_vs_lv"
        data = load(spectra, table, results, model, curve=rmsecv)
        selection, selected = data.select(params)
        groups = data.groups("group_by", params.group_by)
        encodings: Item = {
            "preset": params.preset, "group_by": params.group_by or None, "show": params.show,
            "error": params.error, "reference_lines": [],
        }  # fmt: skip
        series: list[Item] = []
        warnings: list[Item] = []

        profiles = data.spectra is not None and not (params.x or params.y)
        if data.spectra is not None and profiles and params.preset == "custom":
            # Step 1a: Spectra: each row is a profile over the axis; average them per group
            axis = data.spectra.axis
            for name, at in groups:
                base = {"panel": 0, "name": name, "x": axis.values}
                if params.show == "lines":
                    series.append(
                        {"type": "lines", **base, "y": data.spectra.X[at], "rows": data.rows[at]}
                    )
                    continue
                mean, sd, n = mean_sd(data.spectra.X[at])
                error = None if params.error == "none" else half_width(params.error, sd, n)
                series.append({"type": "mean", **base, "y": mean, "error": error})
            encodings["x_reversed"] = draws_descending(axis.unit, axis.values)
            x_label = axis_label(key="plot.axis.spectral", unit=axis.unit)
            y_label = axis_label(key="plot.axis.signal", unit=data.spectra.signal_unit)
        else:
            # Step 1b: Table: the x column against each y column
            x_name, y_names = _columns(data, params)
            x = data.number("x", x_name)
            drawn = np.isfinite(x)
            for y_name in y_names:
                y = data.number("y", y_name)
                band = None
                if rmsecv and params.error != "none":  # the curve has its own SD and SE
                    band = data.number("error", f"{y_name}_fold_{params.error}")
                for name, members in groups:
                    at = members[drawn[members]]
                    base = {"panel": 0, "name": name, "column": y_name}
                    if params.show == "lines":
                        # Step 2: Sort by x; a missing y stays as a gap in the line
                        at = at[np.argsort(x[at], kind="stable")]
                        series.append(
                            {"type": "line", **base, "x": x[at], "y": y[at], "rows": data.rows[at],
                             "error": None if band is None else band[at]}
                        )  # fmt: skip
                        continue
                    # Step 3: Mean and error of the rows that share an x value
                    levels, code = np.unique(x[at], return_inverse=True)
                    found = [mean_sd(y[at[code == k], np.newaxis]) for k in range(levels.size)]
                    mean, sd, n = (np.array([f[i][0] for f in found]) for i in range(3))
                    error = None if params.error == "none" else half_width(params.error, sd, n)
                    series.append({"type": "mean", **base, "x": levels, "y": mean, "error": error})
            if rmsecv and results is not None and "n_lv" in results.metrics:
                encodings["reference_lines"] = [{"axis": "x", "value": results.metrics["n_lv"]}]
            encodings |= {"x": x_name, "y": y_names}
            warnings = data.missing(drawn)
            x_label = data.label(x_name)
            y_label = data.label(y_names[0]) if len(y_names) == 1 else axis_label()
        figure = make_figure(
            "line", params, series, selection=selection, encodings=encodings,
            x=x_label, y=y_label, warnings=warnings,
        )  # fmt: skip
        return {"figure": figure, "selected": selected}
