# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/preview.py
"""Plot-ready previews of results (DATA_MODEL.md §2.8 ``…/preview``, T4.04).

``view=spectra`` sends at most ``max_lines`` spectra as min/max-decimated lines, or else a
density raster of all of them (ARCHITECTURE.md §1.2: preview < 300 ms for 2,000 x 2,000);
``view=table`` sends the first rows of a table (a ``Results`` gives its metrics).
"""

from __future__ import annotations

import json
import math
from itertools import pairwise
from typing import Any

import numpy as np
from numpy.typing import NDArray

from vibechem_core.data import SpectralDataset
from vibechem_engine.api.arrow import columns_to_arrow, density_to_arrow, spectra_to_arrow
from vibechem_engine.api.projects import invalid

__all__ = [
    "DENSITY_BINS",
    "MAX_LINES",
    "MAX_TABLE_ROWS",
    "decimate_minmax",
    "density",
    "pick_rows",
    "spectra",
    "table",
]

DENSITY_BINS = 256
"""y bins of the density raster."""
MAX_LINES = 2000
"""Largest ``max_lines`` a request may ask for."""
MAX_TABLE_ROWS = 1000
"""Rows a ``view=table`` preview sends at most."""

type _Columns = list[tuple[str, NDArray[Any]]]


def decimate_minmax(
    x: NDArray[np.float64], y: NDArray[np.float64], width: int
) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """Reduce ``n_points`` to about ``width`` while keeping each spectrum's peaks.

    Points are split into ``width // 2`` buckets; each bucket becomes two points at
    its first and last ``x``, holding the spectrum's minimum and maximum in the order
    they occur. All spectra share one ``x`` column, so an extremum is drawn at its
    bucket's edge: it moves by less than one bucket (about two pixels at ``width``).
    No change when ``n_points <= width``.
    """
    n_points = x.size
    if n_points <= width:
        return x, y
    # Step 1: bucket edges; every bucket has at least two points since n_points > width.
    edges: list[int] = np.linspace(0, n_points, width // 2 + 1).astype(np.intp).tolist()
    x_out = np.empty(2 * (len(edges) - 1))
    y_out = np.empty((y.shape[0], x_out.size))
    rows = np.arange(y.shape[0], dtype=np.intp)
    for k, (a, b) in enumerate(pairwise(edges)):
        # Step 2: per spectrum, min and max of the bucket, in order of occurrence.
        segment = y[:, a:b]
        i_min = segment.argmin(axis=1)
        i_max = segment.argmax(axis=1)
        x_out[2 * k : 2 * k + 2] = x[a], x[b - 1]
        y_out[:, 2 * k] = segment[rows, np.minimum(i_min, i_max)]
        y_out[:, 2 * k + 1] = segment[rows, np.maximum(i_min, i_max)]
    return x_out, y_out


def pick_rows(spec: str | None, n: int) -> NDArray[np.intp]:
    """The sorted 0-based rows named by ``rows`` (``"0,3,10-19"``, ranges inclusive),
    or all ``n``; ``REQUEST_INVALID`` (``query.rows``) if malformed or out of range."""
    if spec is None:
        return np.arange(n, dtype=np.intp)
    picked: list[int] = []
    for part in spec.split(","):
        first, dash, last = part.strip().partition("-")
        try:
            lo = int(first)
            hi = int(last) if dash else lo
        except ValueError:
            raise invalid(("query", "rows"), f"Not a row or range: {part!r}") from None
        if not 0 <= lo <= hi < n:
            raise invalid(("query", "rows"), f"Rows must be within 0-{n - 1}: {part!r}")
        picked.extend(range(lo, hi + 1))
    return np.unique(np.array(picked, dtype=np.intp))


def _x_window(axis: NDArray[np.float64], spec: str | None) -> NDArray[np.intp] | None:
    """Axis points inside ``x_range`` (``"min,max"`` in axis units), or ``None`` for all."""
    if spec is None:
        return None
    try:
        lo, hi = (float(v) for v in spec.split(","))
    except ValueError:
        raise invalid(("query", "x_range"), "Expected 'min,max'") from None
    keep = np.flatnonzero((axis >= lo) & (axis <= hi))
    if keep.size == 0:
        raise invalid(("query", "x_range"), "No axis point in this range")
    return keep


def _colors(value: SpectralDataset, name: str, rows: NDArray[np.intp]) -> list[Any]:
    """The ``color_by`` value of each row: a Y, class or metadata column."""
    if value.y is not None and name in value.y_columns:
        column: NDArray[Any] = value.y[:, list(value.y_columns).index(name)]
    elif value.classes is not None and name == (value.class_column or "class"):
        column = np.array(value.classes, dtype=np.str_)
    elif value.metadata is not None and name in value.metadata:
        column = np.asarray(value.metadata[name])
    else:
        raise invalid(("query", "color_by"), f"No Y, class or metadata column {name!r}")
    found: list[Any] = column[rows].tolist()
    return [None if isinstance(v, float) and not math.isfinite(v) else v for v in found]


def spectra(
    value: SpectralDataset,
    *,
    width: int,
    rows: str | None,
    max_lines: int,
    color_by: str | None,
    x_range: str | None,
) -> tuple[bytes, str]:
    """The ``view=spectra`` preview and its mode (``lines`` or ``density``)."""
    # Step 1: the picked rows and axis window (no copy when everything is kept).
    picked = pick_rows(rows, value.X.shape[0])
    keep = _x_window(value.axis.values, x_range)
    x = value.axis.values if keep is None else value.axis.values[keep]
    y = value.X if rows is None else value.X[picked]
    y = y if keep is None else y[:, keep]
    # Step 2: lines when they fit, else the density raster (color_by does not apply).
    if picked.size > max_lines:
        return density(x, y, width), "density"
    x_out, y_out = decimate_minmax(x, y, width)
    metadata = None
    if color_by is not None:
        metadata = {"color_by": color_by, "color": json.dumps(_colors(value, color_by, picked))}
    return spectra_to_arrow(x_out, y_out, picked.tolist(), metadata), "lines"


def density(x: NDArray[np.float64], y: NDArray[np.float64], width: int) -> bytes:
    """Density preview: one row per pixel column (``min(width, points)`` rows) with the
    mean ``x``, ``mean``, ``sd_lo``/``sd_hi`` (mean ∓ 1 SD) and ``DENSITY_BINS`` counts
    over the finite y range; schema metadata ``y_min``, ``y_max``, ``n_spectra``."""
    n, points = y.shape
    width = min(width, points)
    # Step 1: pixel column of each point index (same for every spectrum).
    col: NDArray[np.intp] = (np.arange(points, dtype=np.intp) * width) // points
    per_col = np.bincount(col, minlength=width)
    # Step 2: y bin of every value over the finite range; the maximum goes into the top
    # bin. In place on one copy: this is most of the preview time.
    bad = ~np.isfinite(y)
    any_bad = bool(bad.any())
    finite = y[~bad] if any_bad else y
    y_min, y_max = (float(finite.min()), float(finite.max())) if finite.size else (0.0, 0.0)
    scale = DENSITY_BINS / (y_max - y_min) if y_max > y_min else 0.0
    scaled = y - y_min
    if any_bad:
        scaled[bad] = 0.0
    scaled *= scale
    np.minimum(scaled, DENSITY_BINS - 1, out=scaled)
    # Step 3: count (column, bin) pairs over all spectra, non-finite values in an extra
    # bin that is dropped; uint16 saturates.
    flat = scaled.astype(np.intp)
    flat += col * DENSITY_BINS
    if any_bad:
        flat[bad] = width * DENSITY_BINS
    counts = np.bincount(flat.ravel(), minlength=width * DENSITY_BINS + 1)[:-1]
    counts = np.minimum(counts, np.iinfo(np.uint16).max).astype(np.uint16)
    # Step 4: x, mean and ±1 SD averaged per pixel column, like the raster.
    mean = y.mean(axis=0)
    sd = y.std(axis=0, ddof=1)
    curves = {"x": x, "mean": mean, "sd_lo": mean - sd, "sd_hi": mean + sd}
    curves = {k: np.bincount(col, weights=c, minlength=width) / per_col for k, c in curves.items()}
    metadata = {"y_min": repr(y_min), "y_max": repr(y_max), "n_spectra": str(n)}
    return density_to_arrow(curves, counts.reshape(width, DENSITY_BINS), metadata)


def table(columns: _Columns, rows: str | None) -> bytes:
    """``view=table``: the picked rows of ``columns``, the first ``MAX_TABLE_ROWS`` of them;
    schema metadata ``n_rows`` = rows picked before the cut."""
    n = len(columns[0][1]) if columns else 0
    picked = pick_rows(rows, n)
    sent = picked[:MAX_TABLE_ROWS]
    return columns_to_arrow([(name, c[sent]) for name, c in columns], {"n_rows": str(picked.size)})
