# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/plot/spectral_map.py
"""
Block:          Spectral map
Class:          plot
Ports:          in  -> spectra  : Spectra (an ``ImageCube`` connects through implicit_unfold)
                out -> figure   : Figure
                out -> selected : Spectra
Reference:      — (display of a band feature on pixel positions)
METHODS:        docs/METHODS.md#integrate (the pixel values)
Implementation: reuses ``explore.integrate``
Fitted:         No
Reviewer:       Quan

One image per range: the signal at the middle of the range, or an integral over it. Pixel
positions come from ``spatial`` (rows of an unfolded image), or from two numeric metadata
columns that form a grid. The mean spectrum and SD of the selected area are added.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    Block,
    Param,
    WavelengthRanges,
    port,
)
from vibechem_core.blocks.explore.integrate import BandIntegration, IntegrateParams
from vibechem_core.blocks.plot._common import (
    OUTPUTS,
    Floats,
    Item,
    PlotData,
    PlotParams,
    axis_label,
    invalid,
    load,
    make_figure,
    mean_sd,
    selected_spectra,
)
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError

# Positions that do not form a grid would ask for up to n² pixels.
MAX_PIXELS = 4_000_000


@dataclass(frozen=True)
class _Data:
    measure: str = Param(
        "value_at",
        choices=("value_at", "area_baseline", "area_zero", "peak_height_baseline"),
        essential=True,
        control="segmented",
    )
    ranges: WavelengthRanges = Param(  # noqa: RUF009
        ((-1e9, 1e9),), essential=True, control="range_on_spectrum"
    )
    x_column: str = Param("", control="column_picker")
    y_column: str = Param("", control="column_picker")


@dataclass(frozen=True)
class SpectralMapParams(PlotParams, _Data):
    pass


def _pixels(
    data: PlotData, spectra: SpectralDataset, params: SpectralMapParams
) -> tuple[Floats, Floats, NDArray[np.intp], NDArray[np.intp]]:
    """Positions of the image columns and rows, and the column and row of every spectrum."""
    if params.x_column or params.y_column:
        x, y = (data.number(p, getattr(params, p)) for p in ("x_column", "y_column"))
        if not (np.isfinite(x).all() and np.isfinite(y).all()):
            raise invalid("x_column", "every row must have a position")
        xs, col = np.unique(x, return_inverse=True)
        ys, row = np.unique(y, return_inverse=True)
        if xs.size * ys.size > MAX_PIXELS:
            raise invalid("x_column", "the positions must form a grid")
        if np.unique(row * xs.size + col).size != row.size:
            raise invalid("x_column", "every position must be used once")
        return xs, ys, col, row
    spatial = spectra.spatial
    if spatial is None:
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "spatial"}
        )
    row, col = np.divmod(spatial.pixel, spatial.width)
    xs, ys = (np.arange(size, dtype=np.float64) for size in (spatial.width, spatial.height))
    return xs, ys, col.astype(np.intp), row.astype(np.intp)


class SpectralMapPlot(Block):
    block_id = "plot.spectral_map"
    version = "1.0.1"  # areas leave out the gap of a cut
    icon = "glyph-plot-spectral-map"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = (port("spectra", "Spectra"),)
    outputs = OUTPUTS
    params_type = SpectralMapParams

    def apply(self, spectra: SpectralDataset, params: SpectralMapParams) -> dict[str, Any]:
        data = load(spectra)
        selection, _ = data.select(params)

        # Step 1: Position of every spectrum in the image
        xs, ys, col, row = _pixels(data, spectra, params)

        # Step 2: Value of every spectrum, per range (cut to the axis, so that the middle of
        # an open range is the middle of the axis)
        axis = spectra.axis.values
        first, last = float(axis.min()), float(axis.max())
        ranges = tuple((max(lo, first), min(hi, last)) for lo, hi in params.ranges)
        if any(lo > hi for lo, hi in ranges):
            raise invalid("ranges", "every range must overlap the axis")
        found = BandIntegration().apply(
            spectra, IntegrateParams(method=params.measure, ranges=ranges)
        )
        bands = [v for k, v in found.items() if k not in ("row_index", "sample_id")]

        # Step 3: Put the values on the image; pixels without a spectrum stay empty (row -1)
        numbers = np.full((ys.size, xs.size), -1, dtype=np.int64)
        numbers[row, col] = data.rows
        series: list[Item] = []
        for i, values in enumerate(bands):
            z = np.full((ys.size, xs.size), np.nan)
            z[row, col] = values
            series.append(
                {"type": "image", "panel": i, "z": z, "x": xs, "y": ys, "rows": numbers,
                 "range": list(ranges[i])}
            )  # fmt: skip

        # Step 4: Mean spectrum and SD of the selected area
        chosen = selected_spectra(spectra, selection)
        if selection.rows:
            mean, sd, n = mean_sd(chosen.X)
            series.append(
                {"type": "area_spectrum", "panel": None, "x": axis, "y": mean, "sd": sd,
                 "n": int(n.max())}
            )  # fmt: skip
        encodings = {"measure": params.measure, "signal_unit": spectra.signal_unit,
                     "axis_unit": spectra.axis.unit}  # fmt: skip
        x_text, y_text = params.x_column or None, params.y_column or None
        figure = make_figure(
            "spectral_map", params, series, selection=selection, encodings=encodings,
            panels=[f"{lo:g} – {hi:g}" for lo, hi in ranges],
            x=axis_label(x_text, key=None if x_text else "plot.axis.pixel_x"),
            y=axis_label(y_text, key=None if y_text else "plot.axis.pixel_y"),
        )  # fmt: skip
        return {"figure": figure, "selected": chosen}
