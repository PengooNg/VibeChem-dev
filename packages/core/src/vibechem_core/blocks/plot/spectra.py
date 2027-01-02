# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/plot/spectra.py
"""
Block:          Spectra plot
Class:          plot
Ports:          in  -> spectra  : Spectra
                out -> figure   : Figure
                out -> selected : Spectra
Reference:      — (display; mean and SD with n - 1)
METHODS:        — (no method: nothing is estimated)
Implementation: own NumPy code
Fitted:         No
Reviewer:       Quan

Every spectrum, or the mean of each group with an SD band. ``color_by`` names a column of
the table view (class, group, y, metadata): text columns make groups, numeric ones a colour
scale. ``x_range`` is in the unit of the input axis; ``x_unit`` only changes the drawn axis.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from vibechem_core.block import Block, Param, WavelengthRanges, port
from vibechem_core.blocks.plot._common import (
    OUTPUTS,
    Floats,
    Item,
    PlotParams,
    axis_label,
    invalid,
    load,
    make_figure,
    mean_sd,
    selected_spectra,
)
from vibechem_core.data import SpectralDataset, draws_descending


@dataclass(frozen=True)
class _Data:
    color_by: str = Param("", essential=True, control="column_picker")
    show: str = Param(
        "spectra", choices=("spectra", "mean", "both"), essential=True, control="segmented"
    )
    show_sd: bool = Param(False, visible_if=("show", ("mean", "both")), essential=True)
    x_range: WavelengthRanges = Param(  # noqa: RUF009
        ((-1e9, 1e9),), essential=True, control="range_on_spectrum"
    )
    x_unit: str = Param("input", choices=("input", "nm", "cm-1", "um"))
    invert_x: bool = Param(False)


@dataclass(frozen=True)
class SpectraPlotParams(PlotParams, _Data):
    pass


def _convert(x: Floats, unit: str, to: str) -> Floats:
    """Axis values in unit ``to``: wavenumber (cm-1) = 1e7 / wavelength (nm)."""
    if to in ("input", unit):
        return x
    if unit not in ("nm", "um", "cm-1") or (x <= 0).any():
        raise invalid("x_unit", "the axis must hold positive wavelengths or wavenumbers", to)
    nm = {"nm": x, "um": x * 1000.0, "cm-1": 1e7 / x}[unit]
    return {"nm": nm, "um": nm / 1000.0, "cm-1": 1e7 / nm}[to]


class SpectraPlot(Block):
    block_id = "plot.spectra"
    version = "1.0.1"  # the axis unit decides the direction of the x axis
    icon = "glyph-plot-spectra"
    fitted = False
    cost = "light"
    inputs = (port("spectra", "Spectra"),)
    outputs = OUTPUTS
    params_type = SpectraPlotParams

    def apply(self, spectra: SpectralDataset, params: SpectraPlotParams) -> dict[str, Any]:
        data = load(spectra)
        selection, _ = data.select(params)

        # Step 1: Keep the axis points inside a range, then convert the axis unit
        lam = spectra.axis.values
        keep = np.logical_or.reduce([(lam >= lo) & (lam <= hi) for lo, hi in params.x_range])
        if not keep.any():
            raise invalid("x_range", "a range must contain at least one axis point")
        x = _convert(lam[keep], spectra.axis.unit, params.x_unit)
        X = spectra.X[:, keep]

        # Step 2: Group the rows by a text column, or colour them by a numeric one
        scale = bool(params.color_by) and data.is_scale("color_by", params.color_by)
        color = data.number("color_by", params.color_by) if scale else None
        groups = data.groups("color_by", "" if scale else params.color_by)

        # Step 3: One series of spectra and one of mean and SD per group
        ids = data.columns["sample_id"]
        series: list[Item] = []
        for name, at in groups:
            base = {"panel": 0, "name": name, "x": x}
            if params.show != "mean":
                series.append(
                    {"type": "lines", **base, "y": X[at], "rows": data.rows[at], "labels": ids[at],
                     "color": None if color is None else color[at]}
                )  # fmt: skip
            if params.show != "spectra":
                mean, sd, _ = mean_sd(X[at])
                series.append({"type": "mean", **base, "y": mean, "sd": sd if params.show_sd else None})  # fmt: skip

        # Step 4: Assemble the figure; a line must not cross the gap between two ranges
        unit = spectra.axis.unit if params.x_unit == "input" else params.x_unit
        encodings = {
            "color_by": params.color_by or None,
            "color_scale": scale,
            "x_reversed": draws_descending(unit, x) != params.invert_x,
            "breaks": np.flatnonzero(np.diff(np.flatnonzero(keep)) > 1) + 1,
        }
        figure = make_figure(
            "spectra", params, series, selection=selection, encodings=encodings,
            x=axis_label(key="plot.axis.spectral", unit=unit),
            y=axis_label(key="plot.axis.signal", unit=spectra.signal_unit),
        )  # fmt: skip
        return {"figure": figure, "selected": selected_spectra(spectra, selection)}
