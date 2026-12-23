# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/preview.py
"""Plot-ready previews of results (DATA_MODEL.md §2.8 ``…/preview``, T4.04).

``view=spectra`` sends at most ``max_lines`` spectra as min/max-decimated lines, or else a
density raster of all of them (ARCHITECTURE.md §1.2: preview < 300 ms for 2,000 x 2,000);
``view=table`` sends the first rows of a table (a ``Results`` gives its metrics);
``view=scatter`` sends measured, predicted and residual values of a regression ``Results``.

:func:`live_preview` (``POST …/nodes/{node_id}/preview``, Stage 6.1) is the other kind: it
runs one light block in this process on candidate parameters and stores nothing.
"""

from __future__ import annotations

import json
import math
import time
from collections.abc import Callable, Mapping, Sequence
from itertools import pairwise
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, parse_params
from vibechem_core.blocks.stats._common import (
    extract_group_labels,
    extract_numeric_series,
    group_indices,
)
from vibechem_core.data import FoldSet, Results, SpectralDataset
from vibechem_core.errors import VibeChemWarning
from vibechem_core.metrics import roc_curves
from vibechem_core.registry import Registry
from vibechem_engine.api.arrow import columns_to_arrow, density_to_arrow, spectra_to_arrow
from vibechem_engine.api.models import (
    CodedWarning,
    LivePreviewResponse,
    SplitPreview,
    StatsGroupBox,
    StatsPreview,
    TablePreview,
)
from vibechem_engine.api.projects import invalid
from vibechem_engine.api.records import cut
from vibechem_engine.api.runs import RUN_PIPELINE_INVALID
from vibechem_engine.compiler import STATE
from vibechem_engine.errors import WARNINGS_LOCK, ApiError
from vibechem_engine.executor import task_seeds
from vibechem_engine.formats import PIPELINE_FILE_INVALID
from vibechem_engine.graph import GraphIssue, validate_graph
from vibechem_engine.pipeline import DATASET_BLOCK
from vibechem_engine.runners import (
    TaskOutput,
    _apply_n1_missing_guard,  # pyright: ignore[reportPrivateUsage]
    _named_seed,  # pyright: ignore[reportPrivateUsage]
    _Spec,  # pyright: ignore[reportPrivateUsage]
    execute_task,
)

__all__ = [
    "DENSITY_BINS",
    "MAX_LINES",
    "MAX_TABLE_ROWS",
    "decimate_minmax",
    "density",
    "live_preview",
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

_LIVE_CLASSES = frozenset({"preprocess", "split", "stats"})
_LIVE_DATA = frozenset(
    {"data.average", "data.select", "data.impute", "data.interpolate", "data.transform_columns"}
)
_ALL_PAIRS = frozenset({"split.kennard_stone", "split.duplex", "split.spxy"})
"""Splits that compare every pair of rows: sampled above ``_PAIR_ROWS`` during a drag."""
_PAIR_ROWS = 500
_FULL_LINES = 200
"""Spectra drawn when every row is computed (2,000 x 2,000 values would be 30 MB of JSON)."""
_SPLIT_IDS = 50
_BOX_VALUES = 100
_LIVE_TABLE_ROWS = 20
_TRANSFORM = "data.transform_columns"
_SCALINGS = frozenset(
    {"preprocess.scale", "preprocess.mean_centre", "preprocess.autoscale", "preprocess.pareto",
     "preprocess.range_scale"}
)  # fmt: skip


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


# ---- Live preview (Stage 6.1) -------------------------------------------------------


def _is_live(block_id: str, registry: Registry) -> bool:
    """Whether a live preview may run the block: no model, selection or validation block."""
    if block_id not in registry:
        return False
    return registry.meta(block_id).block_class in _LIVE_CLASSES or block_id in _LIVE_DATA


def _row_wise(block_id: str) -> bool:
    """Whether a block may see a sample of the rows. The others give wrong numbers (split,
    stats, average), refuse a sample ID that was not drawn (select) or need more rows than
    components (PCA denoising)."""
    if block_id == "preprocess.pca_denoise":
        return False
    return block_id.startswith("preprocess.") or block_id == "data.interpolate"


def _sample(data: SpectralDataset, limit: int | None) -> SpectralDataset:
    """At most ``limit`` rows of ``data``, evenly spread (``None``: all)."""
    n = data.n_samples
    if limit is None or n <= limit:
        return data
    return data.subset(np.linspace(0, n - 1, limit, dtype=int))


def _lines(y: NDArray[np.float64]) -> list[list[float | None]]:
    """``y`` as JSON rows, a non-finite value as ``None``."""
    rows = cast(list[list[float | None]], y.tolist())
    for i, j in np.argwhere(~np.isfinite(y)).tolist():
        rows[i][j] = None
    return rows


def _text(value: object) -> str:
    if isinstance(value, float):
        return f"{value:.6g}" if math.isfinite(value) else ""
    return str(value)


def _table_preview(table: Mapping[str, Any]) -> TablePreview:
    columns = [np.asarray(column)[:_LIVE_TABLE_ROWS].tolist() for column in table.values()]
    rows = [[_text(v) for v in row] for row in zip(*columns, strict=True)]
    return TablePreview(columns=list(table), rows=rows)


def _columns_preview(before: SpectralDataset, after: SpectralDataset, params: Any) -> TablePreview:
    """Each Y or metadata column a transform or a Y scaling changed, before and after it."""

    def values(data: SpectralDataset) -> Mapping[str, NDArray[Any]]:
        if params.target == "metadata":
            return data.metadata or {}
        return {} if data.y is None else dict(zip(data.y_columns, data.y.T, strict=True))

    def cells(column: NDArray[Any]) -> list[str]:
        return [f"{v:.4g}" if math.isfinite(v) else "" for v in column.tolist()]

    old, new = values(before), values(after)
    listed = [name.strip() for name in getattr(params, "columns", "").split(",") if name.strip()]
    suffix = "" if getattr(params, "overwrite", True) else f"_{params.method}"
    shown: dict[str, list[str]] = {"Sample": list(before.sample_ids)}
    for name in listed or old:  # none listed: every Y column
        shown[f"Before ({name})"] = cells(old[name])
        shown[f"After ({name}{suffix})"] = cells(new[f"{name}{suffix}"])
    rows = [list(row) for row in zip(*shown.values(), strict=True)]
    return TablePreview(columns=list(shown), rows=rows)


def _stats_preview(
    block_id: str, data: SpectralDataset, params: Any, results: Results | None
) -> StatsPreview:
    """The box of each group of the tested series, and the test's metrics."""
    details: Mapping[str, Any] = {} if results is None else results.details
    metrics: Mapping[str, float] = {} if results is None else results.metrics
    test = str(details.get("test") or details.get("method") or block_id.partition(".")[2])
    boxes: list[StatsGroupBox] = []
    if hasattr(params, "target"):
        series = extract_numeric_series(data, params.target, params.column, params.wavelength)
        values, name = series[0], series[1]
        one_sample = getattr(params, "test", None) == "ttest_1samp"  # ignores group_by
        group_by = "all" if one_sample else params.group_by
        for label, rows in group_indices(extract_group_labels(data, group_by, params.group_column)):
            v = values[rows]
            low, q1, median, q3, high = np.percentile(v, [0, 25, 50, 75, 100]).tolist()
            drawn = np.linspace(0, v.size - 1, min(v.size, _BOX_VALUES), dtype=int)
            boxes.append(
                StatsGroupBox(label=label, n=v.size, min=low, q1=q1, median=median, q3=q3,
                              max=high, mean=float(v.mean()), values=v[drawn].tolist())
            )  # fmt: skip
    else:  # stats.correlation compares two series, it has no groups
        name = f"{details.get('x_target')}, {details.get('y_target')}"
    summary = f"{test}({name})"
    if "p_value" in metrics:
        summary += f": p = {metrics['p_value']:.4g}"
    shown = {k: float(v) if math.isfinite(v) else None for k, v in metrics.items()}
    return StatsPreview(summary=summary, groups=boxes, metrics=shown)


def live_preview(
    doc: dict[str, Any],
    node_id: str,
    params: Mapping[str, Any],
    *,
    max_rows: int | None,
    width: int,
    registry: Registry,
    seed: int,
    port_issues: Sequence[GraphIssue],
    load: Callable[[Mapping[str, Any]], Mapping[str, object]],
    cached: Callable[[str, str], object | None],
) -> LivePreviewResponse:
    """Run node ``node_id`` of ``doc`` with ``params`` over its stored ones, in this process.

    ``load(node)`` gives the outputs of a data node, ``cached(node_id, port_id)`` a current
    stored output or ``None``; an upstream node without one is run too, if it is light.
    A transform of Y or metadata columns and a scaling of Y give a table of those columns.
    Row-wise blocks see at most ``max_rows`` evenly spread rows (``None``: all) and fitted
    ones are fitted on those; the other blocks see every row (``_row_wise``), and only the
    lines sent are sampled (at most ``_FULL_LINES`` for ``None``). ``seed`` is the run's root
    seed, so a split picks the same rows as the run. Nothing is stored.
    """
    started = time.perf_counter()
    nodes = {n["node_id"]: n for n in doc["nodes"]}
    block_id = str(nodes[node_id]["block_id"])

    # Step 1: refuse the block, its parameters or its upstream graph before reading data
    if not _is_live(block_id, registry):
        raise invalid(("path", "node_id"), f"No live preview for {block_id}")
    candidate = {**nodes[node_id].get("params", {}), **params}
    parsed: object = parse_params(registry.get(block_id).params_type, candidate)  # pyright: ignore[reportUnknownVariableType]
    part = cut(doc, [node_id])
    try:
        issues = [*validate_graph(part, registry), *port_issues]
    except ValueError as exc:  # e.g. an edge to a node that does not exist
        raise ApiError(422, PIPELINE_FILE_INVALID, "Malformed pipeline",
                       {"pipeline_id": doc["pipeline_id"], "reason": str(exc)}) from exc  # fmt: skip
    kept = {n["node_id"] for n in part["nodes"]}
    issues = [i for i in issues if i.severity == "error" and i.node_id in kept]
    if issues:
        raise ApiError(422, RUN_PIPELINE_INVALID, "The pipeline has errors",
                       {"pipeline_id": doc["pipeline_id"]},
                       extra={"issues": [i.to_dict() for i in issues]})  # fmt: skip

    # Step 2: the inputs, from the datasets, the cache or the light blocks upstream
    root = task_seeds(seed, 1)[0]  # the first stage of a run
    sources: dict[str, Mapping[str, object]] = {}

    def run(source: str, values: Mapping[str, Any], inputs: Mapping[str, object]) -> TaskOutput:
        block: type[Block] = registry.get(nodes[source]["block_id"])

        def task(kind: str, given: Mapping[str, object]) -> TaskOutput:
            spec = _Spec(block, kind, values, (), given, None, None)
            with WARNINGS_LOCK:
                return execute_task(_named_seed(root, f"{source}:{kind}"), spec)

        if not block.fitted:
            return task("run", inputs)
        fit = task("fit", inputs)
        out = task("apply", {**inputs, STATE: fit.values[STATE]})
        return TaskOutput(out.values, (*fit.warnings, *out.warnings))

    def inputs_of(target: str, limit: int | None) -> tuple[dict[str, SpectralDataset], int]:
        """The inputs by port and the rows the main (first) one has before sampling."""
        main, total = registry.meta(nodes[target]["block_id"]).inputs[0].port_id, 0
        found: dict[str, SpectralDataset] = {}
        for e in part["edges"]:
            if e["to_node"] != target:
                continue
            port = e["to_port"]  # a reference or target axis input is never sampled
            value, n = output(e["from_node"], e["from_port"], limit if port == main else None)
            found[port] = value
            total = n if port == main else total
        return found, total

    def output(source: str, port: str, limit: int | None) -> tuple[SpectralDataset, int]:
        node = nodes[source]
        if node["block_id"] == DATASET_BLOCK:
            if source not in sources:
                ports, _, _, errors = _apply_n1_missing_guard(doc, {source: load(node)}, None)
                if errors:
                    raise next(iter(errors.values()))
                sources[source] = ports[source]
            value: object | None = sources[source][port]
        else:
            value = cached(source, port)
        if value is not None:
            data = cast(SpectralDataset, value)  # every live block takes Spectra only
            return _sample(data, limit), data.n_samples
        if not _is_live(node["block_id"], registry):
            raise invalid(("path", "node_id"), f"Run node {source} ({node['block_id']}) first")
        row_wise = _row_wise(node["block_id"])
        inputs, total = inputs_of(source, limit if row_wise else None)
        data = cast(SpectralDataset, run(source, node.get("params", {}), inputs).values[port])
        return _sample(data, limit), total if row_wise else data.n_samples

    # a block that leaves X alone shows its columns, computed on every row as in a run
    columns_only = block_id == _TRANSFORM or (
        block_id in _SCALINGS and getattr(cast(object, parsed), "target", None) == "y"
    )
    limit = max_rows if _row_wise(block_id) and not columns_only else None
    if block_id in _ALL_PAIRS and max_rows is not None:
        limit = _PAIR_ROWS
    inputs, total = inputs_of(node_id, limit)
    before = inputs[registry.meta(block_id).inputs[0].port_id]

    # Step 3: run the block and shape what it returned
    out = run(node_id, candidate, inputs)
    values = list(out.values.values())
    after = next((v for v in values if isinstance(v, SpectralDataset)), None)
    tables = [cast(Mapping[str, Any], v) for v in values if isinstance(v, Mapping)]
    results = next((v for v in values if isinstance(v, Results)), None)
    shown: dict[str, Any] = {
        "kind": "table",
        "n_shown_rows": before.n_samples,
        "table": _table_preview(tables[0]) if tables else None,
    }
    folds = out.values.get("folds")
    if isinstance(folds, FoldSet):
        train, test = (cast(SpectralDataset, out.values[p]) for p in ("train", "test"))
        shown |= {"kind": "split", "split_counts": SplitPreview(
            n_train=train.n_samples, n_test=test.n_samples, n_total=before.n_samples,
            groups_respected=folds.groups_respected,
            train_ids=list(train.sample_ids[:_SPLIT_IDS]),
            test_ids=list(test.sample_ids[:_SPLIT_IDS]),
        )}  # fmt: skip
    elif registry.meta(block_id).block_class == "stats":
        shown |= {"kind": "stats", "stats": _stats_preview(block_id, before, parsed, results)}
    elif after is not None and columns_only:
        drawn = min(_LIVE_TABLE_ROWS, max_rows or _LIVE_TABLE_ROWS)
        first, second = _sample(before, drawn), _sample(after, drawn)
        shown |= {
            "n_shown_rows": first.n_samples,
            "table": _columns_preview(first, second, parsed),
        }
    elif after is not None:
        lines = _FULL_LINES if max_rows is None else max_rows
        first, second = _sample(before, lines), _sample(after, lines)
        x, y = decimate_minmax(first.axis.values, first.X, width)
        x_after, y_after = decimate_minmax(second.axis.values, second.X, width)
        shown |= {
            "kind": "spectra_before_after",
            "n_shown_rows": second.n_samples,
            "axis": x.tolist(),
            "axis_unit": first.axis.unit,
            "after_axis": None if second.axis == first.axis else x_after.tolist(),
            "before": _lines(y),
            "after": _lines(y_after),
            "sample_ids": list(first.sample_ids),
        }
    coded = {(w.code, repr(w.params)): w for w in out.warnings if isinstance(w, VibeChemWarning)}
    noted = [CodedWarning(code=w.code, params=cast(Any, dict(w.params))) for w in coded.values()]
    elapsed_ms = round((time.perf_counter() - started) * 1000, 3)
    return LivePreviewResponse(**shown, n_total_rows=total, warnings=noted, elapsed_ms=elapsed_ms)
