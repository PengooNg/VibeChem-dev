# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/preview.py
"""Plot-ready previews of results (DATA_MODEL.md §2.8 ``…/preview``, T4.04).

``view=spectra`` sends at most ``max_lines`` spectra as min/max-decimated lines, or else a
density raster of all of them (ARCHITECTURE.md §1.2: preview < 300 ms for 2,000 x 2,000);
``view=table`` sends the first rows of a table (a ``Results`` gives its metrics);
``view=scatter`` sends measured, predicted and residual values of a regression ``Results``.
"""

from __future__ import annotations

import json
import math
from itertools import pairwise
from typing import Any

import numpy as np
from numpy.typing import NDArray

from vibechem_core.data import Results, SpectralDataset
from vibechem_core.metrics import roc_curves
from vibechem_engine.api.arrow import columns_to_arrow, density_to_arrow, spectra_to_arrow
from vibechem_engine.api.projects import invalid

__all__ = [
    "DENSITY_BINS",
    "MAX_LINES",
    "MAX_TABLE_ROWS",
    "decimate_minmax",
    "density",
    "pick_rows",
    "roc",
    "scatter",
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
    # NaN is a missing value: it must not win argmin/argmax over the bucket's real values.
    nan = np.isnan(y)
    low, high = (np.where(nan, np.inf, y), np.where(nan, -np.inf, y)) if nan.any() else (y, y)
    for k, (a, b) in enumerate(pairwise(edges)):
        # Step 2: per spectrum, min and max of the bucket, in order of occurrence.
        segment = y[:, a:b]
        i_min = low[:, a:b].argmin(axis=1)
        i_max = high[:, a:b].argmax(axis=1)
        x_out[2 * k : 2 * k + 2] = x[a], x[b - 1]
        y_out[:, 2 * k] = segment[rows, np.minimum(i_min, i_max)]
        y_out[:, 2 * k + 1] = segment[rows, np.maximum(i_min, i_max)]
    return x_out, y_out


def pick_rows(spec: str | None, n: int) -> NDArray[np.intp]:
    """The sorted 0-based rows named by ``rows`` (``"0,3,10-19"``, ranges inclusive),
    or all ``n``; ``REQUEST_INVALID`` (``query.rows``) if malformed or out of range."""
    if spec is None:
        return np.arange(n, dtype=np.intp)
    picked = np.zeros(n, dtype=bool)
    for part in spec.split(","):
        first, dash, last = part.strip().partition("-")
        try:
            lo = int(first)
            hi = int(last) if dash else lo
        except ValueError:
            raise invalid(("query", "rows"), f"Not a row or range: {part!r}") from None
        if not 0 <= lo <= hi < n:
            raise invalid(("query", "rows"), f"Rows must be within 0-{n - 1}: {part!r}")
        picked[lo : hi + 1] = True
    return np.flatnonzero(picked)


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
    colors = None if color_by is None else _colors(value, color_by, picked)  # checked in both modes
    # Step 2: lines when they fit, else the density raster (colors do not apply).
    if picked.size > max_lines:
        return density(x, y, width), "density"
    x_out, y_out = decimate_minmax(x, y, width)
    metadata = None if colors is None else {"color_by": str(color_by), "color": json.dumps(colors)}
    return spectra_to_arrow(x_out, y_out, picked.tolist(), metadata), "lines"


def density(x: NDArray[np.float64], y: NDArray[np.float64], width: int) -> bytes:
    """Density preview: one row per pixel column (``min(width, points)`` rows) with the
    mean ``x``, ``mean``, ``sd_lo``/``sd_hi`` (mean ∓ 1 SD) and ``DENSITY_BINS`` counts
    over the finite y range; schema metadata ``y_min``, ``y_max`` (``nan`` when no value is
    finite), ``n_spectra``. Non-finite values are left out of counts, mean and SD."""
    n, points = y.shape
    width = min(width, points)
    # Step 1: pixel column of each point index (same for every spectrum).
    col: NDArray[np.intp] = (np.arange(points, dtype=np.intp) * width) // points
    # Step 2: y bin of every value over the finite range; the maximum goes into the top
    # bin. In place on one copy: this is most of the preview time.
    bad = ~np.isfinite(y)
    any_bad = bool(bad.any())
    finite = y[~bad] if any_bad else y
    y_min, y_max = (float(finite.min()), float(finite.max())) if finite.size else (math.nan,) * 2
    span = y_max - y_min
    if span > 0 and math.isfinite(DENSITY_BINS / span):  # else all in bin 0 (no overflow)
        scaled = y - y_min
        if any_bad:
            scaled[bad] = 0.0
        scaled *= DENSITY_BINS / span
        np.minimum(scaled, DENSITY_BINS - 1, out=scaled)
    else:
        scaled = np.zeros_like(y)
    # Step 3: count (column, bin) pairs over all spectra, non-finite values in an extra
    # bin that is dropped; uint16 saturates.
    flat = scaled.astype(np.intp)
    flat += col * DENSITY_BINS
    if any_bad:
        flat[bad] = width * DENSITY_BINS
    counts = np.bincount(flat.ravel(), minlength=width * DENSITY_BINS + 1)[:-1]
    counts = np.minimum(counts, np.iinfo(np.uint16).max).astype(np.uint16)
    # Step 4: mean and SD (ddof=1) of the finite values per point, then x, mean and ±1 SD
    # averaged per pixel column over finite points, like the raster (NaN where none).
    with np.errstate(invalid="ignore", divide="ignore"):
        if any_bad:
            n_ok = (~bad).sum(axis=0)
            mean = np.where(bad, 0.0, y).sum(axis=0) / n_ok
            sd = np.sqrt((np.where(bad, 0.0, y - mean) ** 2).sum(axis=0) / (n_ok - 1))
        else:
            mean, sd = y.mean(axis=0), y.std(axis=0, ddof=1)
        curves: dict[str, NDArray[np.float64]] = {}
        for name, c in {"x": x, "mean": mean, "sd_lo": mean - sd, "sd_hi": mean + sd}.items():
            ok = np.isfinite(c)
            total = np.bincount(col, weights=np.where(ok, c, 0.0), minlength=width)
            curves[name] = total / np.bincount(col, weights=ok, minlength=width)
    metadata = {"y_min": repr(y_min), "y_max": repr(y_max), "n_spectra": str(n)}
    return density_to_arrow(curves, counts.reshape(width, DENSITY_BINS), metadata)


def table(columns: _Columns, rows: str | None) -> bytes:
    """``view=table``: the picked rows of ``columns``, the first ``MAX_TABLE_ROWS`` of them;
    schema metadata ``n_rows`` = rows picked before the cut."""
    n = len(columns[0][1]) if columns else 0
    picked = pick_rows(rows, n)
    sent = picked[:MAX_TABLE_ROWS]
    return columns_to_arrow([(name, c[sent]) for name, c in columns], {"n_rows": str(picked.size)})


def roc(value: Results) -> bytes:
    """``view=curve``: one-vs-rest ROC curves of a classification result as columns
    ``class`` (str), ``fpr`` and ``tpr`` (float64), in class order; schema metadata
    ``auc`` = JSON ``{class: auc or null}``. ``REQUEST_INVALID`` (``query.view``) for
    any other result."""
    found = value.predictions or {}
    classes = [c.removeprefix("score_") for c in found if c.startswith("score_")]
    if not classes or "class_true" not in found:
        raise invalid(("query", "view"), "Only classification results have a curve preview")
    scores = np.column_stack([found[f"score_{c}"] for c in classes])
    curves = roc_curves(found["class_true"], scores, classes)
    class_parts: list[NDArray[Any]] = []
    fpr_parts: list[NDArray[np.float64]] = []
    tpr_parts: list[NDArray[np.float64]] = []
    aucs: dict[str, float | None] = {}
    for c in classes:
        fpr, tpr, auc = curves[c]
        class_parts.append(np.full(fpr.size, c, dtype=np.str_))
        fpr_parts.append(fpr)
        tpr_parts.append(tpr)
        aucs[c] = None if math.isnan(auc) else auc
    columns: _Columns = [
        ("class", np.concatenate(class_parts)),
        ("fpr", np.concatenate(fpr_parts)),
        ("tpr", np.concatenate(tpr_parts)),
    ]
    return columns_to_arrow(columns, {"auc": json.dumps(aucs)})


def scatter(value: Results) -> bytes:
    """``view=scatter``: every cross-validated prediction of a regression result, with
    its residual (predicted - measured, METHODS.md §8) per Y column and, when present,
    the PLS diagnostic columns ``t2``, ``q``, ``leverage`` and ``dmodx``; schema metadata
    ``y_columns``. ``REQUEST_INVALID`` (``query.view``) for any other result."""
    found = value.predictions or {}
    names = [c.removeprefix("y_true_") for c in found if c.startswith("y_true_")]
    if not names:
        raise invalid(("query", "view"), "Only regression results have a scatter preview")
    columns: _Columns = [(c, found[c]) for c in ("row_index", "sample_id", "fold", "repeat")]
    for name in names:
        measured, predicted = found[f"y_true_{name}"], found[f"y_pred_{name}"]
        columns += [(f"y_true_{name}", measured), (f"y_pred_{name}", predicted),
                    (f"residual_{name}", predicted - measured)]  # fmt: skip
    diagnostics = ("t2", "q", "leverage", "dmodx")
    if all(name in found for name in diagnostics):
        columns += [(name, np.asarray(found[name], dtype=np.float64)) for name in diagnostics]
    # shortcut: sends every row (a cut would distort the plot); decimate if large sets are slow
    return columns_to_arrow(columns, {"y_columns": json.dumps(names)})
