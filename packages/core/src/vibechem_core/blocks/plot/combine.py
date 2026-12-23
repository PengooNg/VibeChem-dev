# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/plot/combine.py
"""
Block:          Combine plots
Class:          plot
Ports:          in  -> figures : Figure (multiple)
                out -> figure  : Figure
Reference:      — (layout only)
METHODS:        — (no method: nothing is estimated)
Implementation: own code
Fitted:         No
Reviewer:       Quan

Puts the connected figures into a grid, in edge order. Shared axes give every panel the same
limits, so they need numeric axes in one unit; a shared legend lists every group name once.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Literal

import numpy as np

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, Block, Param, port
from vibechem_core.blocks.plot._common import (
    FigureSpec,
    Item,
    StyleParams,
    axis_label,
    grid,
    invalid,
    split_names,
    style_of,
)
from vibechem_core.errors import BlockInputError

# Series whose x and y are positions on numeric axes (a box or histogram has other fields).
_XY = frozenset({"lines", "line", "mean", "points", "vectors", "bars", "image"})


@dataclass(frozen=True)
class _Data:
    rows: int = Param(0, min=0, max=10, essential=True)
    cols: int = Param(0, min=0, max=10, essential=True)
    panel_letters: str = Param(
        "upper", choices=("upper", "lower", "none"), essential=True, control="segmented"
    )
    shared_x: bool = Param(False, essential=True)
    shared_y: bool = Param(False, essential=True)
    shared_legend: bool = Param(False, essential=True)


@dataclass(frozen=True)
class CombineParams(StyleParams, _Data):
    pass


def letter(i: int) -> str:
    """``A`` ... ``Z``, ``AA``, ``AB`` ..."""
    return (letter(i // 26 - 1) if i >= 26 else "") + chr(ord("A") + i % 26)


def _spread(series: Mapping[str, Any]) -> Any:
    """Half width drawn around y (SD or error band), 0 without one."""
    band = series.get("error") if series.get("error") is not None else series.get("sd")
    return 0.0 if band is None else np.nan_to_num(np.asarray(band, dtype=np.float64))


def shared_limits(figures: Sequence[FigureSpec], axis: Literal["x", "y"]) -> list[float]:
    """``[min, max]`` over every panel; ``BLOCK_PARAM_INVALID`` if the axes do not compare."""
    param_id = f"shared_{axis}"
    if len({f.axis_labels[axis]["unit"] for f in figures}) > 1:
        raise invalid(param_id, "every plot must have the same unit on this axis")
    ends: list[float] = []
    for figure in figures:
        for s in figure.series:
            if s["type"] == "area_spectrum":  # drawn beside the map, on its own axes
                continue
            values = np.asarray(s[axis]) if s["type"] in _XY else None
            if values is None or values.dtype.kind == "U":
                raise invalid(param_id, "every plot must have a numeric axis", figure.kind)
            numbers = values.astype(np.float64)
            around = _spread(s) if axis == "y" else 0.0
            for edge in (numbers - around, numbers + around):
                known = edge[np.isfinite(edge)]
                if known.size:
                    ends += [float(known.min()), float(known.max())]
            if s["type"] == "bars" and axis == "y":
                ends.append(0.0)
    if not ends:
        raise invalid(param_id, "the plots must hold values")
    return [min(ends), max(ends)]


class CombinePlots(Block):
    block_id = "plot.combine"
    version = "1.0.0"
    icon = "glyph-plot-combine"
    fitted = False
    cost = "light"
    inputs = (port("figures", "Figure", multiple=True),)
    outputs = (port("figure", "Figure"),)
    params_type = CombineParams

    def apply(self, figures: Sequence[FigureSpec], params: CombineParams) -> FigureSpec:
        # Step 1: Size of the grid
        n = len(figures)
        if n == 0:
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "figures", "requirement": "data"}
            )
        rows, cols = grid(n, params.rows, params.cols)
        if rows * cols < n:
            raise invalid("rows", f"the grid must have at least {n} cells", f"{rows} x {cols}")

        # Step 2: One panel per figure, with its letter
        letters = [letter(i) for i in range(n)]
        if params.panel_letters != "upper":
            lower = params.panel_letters == "lower"
            letters = [c.lower() if lower else "" for c in letters]
        series: list[Item] = [
            {"type": "figure", "panel": i, "letter": letters[i], "figure": figure}
            for i, figure in enumerate(figures)
        ]

        # Step 3: Common limits and one legend
        legend = None
        if params.shared_legend:
            names = [str(s.get("name") or "") for f in figures for s in f.series]
            legend = [name for name in dict.fromkeys(names) if name]
        titles = split_names(params.subplot_titles)[:n]
        return FigureSpec(
            kind="combined",
            title=params.title,
            series=tuple(series),
            encodings={
                "x_limits": shared_limits(figures, "x") if params.shared_x else None,
                "y_limits": shared_limits(figures, "y") if params.shared_y else None,
                "legend": legend,
            },
            style=style_of(params),
            subplots={
                "rows": rows,
                "cols": cols,
                "titles": [*titles, *(f.title for f in figures[len(titles) :])],
            },
            selected_indices=(),  # the panels may show different data: each keeps its own
            axis_labels={
                "x": axis_label(params.x_title or None),
                "y": axis_label(params.y_title or None),
            },
        )
