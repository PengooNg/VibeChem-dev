# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/plot/distribution.py
"""
Block:          Distribution (histogram)
Class:          plot
Ports:          in  -> spectra | table | results : Spectra | Table | Results (one of them)
                out -> figure   : Figure
                out -> selected : Spectra (from a Spectra input), else Table
Reference:      Freedman & Diaconis (1981), Z. Wahrsch. verw. Geb. 57, 453-476;
                Sturges (1926), J. Am. Stat. Assoc. 21(153), 65-66
METHODS:        — (display; the statistics are defined below)
Implementation: ``numpy.histogram``; curves from ``scipy.stats``
Fitted:         No
Reviewer:       Quan

Every group and panel shares the same bin edges, so the bars can be compared. A curve
(normal with the group's mean and SD, or a kernel density) is scaled to the bars.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, cast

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
    density,
    load,
    make_figure,
)
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.stats import BLOCK_STATS_INSUFFICIENT_SAMPLES
from vibechem_core.data import Results, SpectralDataset
from vibechem_core.errors import BlockInputError

N_CURVE = 200
MAX_AUTO_BINS = 200


@dataclass(frozen=True)
class _Data:
    value: str = Param("", essential=True, control="column_picker")
    group_by: str = Param("", essential=True, control="column_picker")
    bin_rule: str = Param("auto", choices=("auto", "count"), essential=True, control="segmented")
    bins: int = Param(
        20,
        min=1,
        max=1000,
        visible_if=("bin_rule", ("count",)),
        essential=True,
        control="slider",
    )
    curve: str = Param(
        "none", choices=("none", "normal", "kde"), essential=True, control="segmented"
    )
    stat: str = Param("count", choices=("count", "density"), control="segmented")
    subplot_by: str = Param("", control="column_picker")


@dataclass(frozen=True)
class DistributionParams(PlotParams, _Data):
    pass


def auto_bins(values: Floats) -> int:
    """The larger of the Sturges and Freedman-Diaconis counts, at most ``MAX_AUTO_BINS``
    from the latter: one far outlier would otherwise ask for millions of bins."""
    sturges = math.ceil(math.log2(values.size) + 1)
    q1, q3 = np.percentile(values, (25, 75))
    width = 2 * float(q3 - q1) / values.size ** (1 / 3)
    span = float(np.ptp(values))
    if width == 0 or span == 0:
        return sturges
    return max(sturges, math.ceil(min(span / width, MAX_AUTO_BINS)))


class DistributionPlot(Block):
    block_id = "plot.distribution"
    version = "1.0.0"
    icon = "glyph-plot-distribution"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = TABLE_INPUTS
    outputs = OUTPUTS
    params_type = DistributionParams

    def apply(
        self,
        params: DistributionParams,
        spectra: SpectralDataset | None = None,
        table: Table | None = None,
        results: Results | None = None,
    ) -> dict[str, Any]:
        # Step 1: Read the value column and the groups
        from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        data = load(spectra, table, results)
        selection, selected = data.select(params)
        name = data.pick("value", params.value)
        values = data.number("value", name)
        finite = np.isfinite(values)
        if not finite.any():
            raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": data.port_id})
        panels, cells = data.cells(params.group_by, params.subplot_by)
        warnings = data.missing(finite)

        # Step 2: Bin edges from all the values, shared by every group
        known = values[finite]
        n_bins = params.bins if params.bin_rule == "count" else auto_bins(known)
        edges = np.histogram_bin_edges(known, bins=n_bins)
        width = float(edges[1] - edges[0])
        points = np.linspace(float(edges[0]), float(edges[-1]), N_CURVE)

        series: list[Item] = []
        for cell in cells:
            at = cell.at[finite[cell.at]]
            if at.size == 0:
                continue
            v = values[at]

            # Step 3: Count per bin; a density divides by n x bin width
            counts = np.histogram(v, bins=edges)[0].astype(np.float64)
            area = v.size * width
            to_height = 1.0 if params.stat == "density" else area
            heights = counts / area if params.stat == "density" else counts

            # Step 4: Curve on the same scale as the bars
            curve = None
            if params.curve == "kde":
                curve = density(v, "scott", points)
            elif params.curve == "normal" and v.size > 1 and float(np.ptp(v)) > 0:
                pdf: Any = cast(Any, sp_stats).norm.pdf(points, v.mean(), v.std(ddof=1))
                curve = np.asarray(pdf, dtype=np.float64)
            if params.curve != "none" and curve is None:
                details = {"test": params.curve, "reason": "zero_variance", "group": cell.name}
                warnings.append({"code": BLOCK_STATS_INSUFFICIENT_SAMPLES, "params": details})
            series.append(
                {"type": "histogram", "panel": cell.panel, "name": cell.name, "edges": edges,
                 "heights": heights, "n": int(v.size), "values": v, "rows": data.rows[at],
                 "curve_x": None if curve is None else points,
                 "curve_y": None if curve is None else curve * to_height}
            )  # fmt: skip
        encodings = {
            "value": name, "group_by": params.group_by or None, "stat": params.stat,
            "curve": params.curve,
        }  # fmt: skip
        figure = make_figure(
            "distribution", params, series, selection=selection, encodings=encodings,
            panels=panels, x=data.label(name), y=axis_label(key=f"plot.axis.{params.stat}"),
            warnings=warnings,
        )  # fmt: skip
        return {"figure": figure, "selected": selected}
