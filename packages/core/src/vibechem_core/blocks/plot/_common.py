# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/plot/_common.py
"""What the plot blocks share: the ``Figure`` payload, style parameters, inputs, selection.

A row is named by its ``row_index`` value when the input has one, else by its 0-based
position. ``selected_rows``, ``FigureSpec.selected_indices`` and the ``rows`` of every
series all use these numbers, so points brushed in a plot can be written back as they are.
"""

from __future__ import annotations

import dataclasses
import math
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    JSONValue,
    Param,
    Port,
    State,
    port,
)
from vibechem_core.blocks.model.pls import vip
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Results, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError

type Table = Mapping[str, NDArray[Any]]
type Floats = NDArray[np.float64]
type Positions = NDArray[np.intp]
type Item = dict[str, Any]
"""One series, axis label or warning of a figure."""

TABLE_INPUTS: tuple[Port, ...] = (
    port("spectra", "Spectra", required=False),
    port("table", "Table", required=False),
    port("results", "Results", required=False),
)
"""One of these is connected. Three ports, not one ``Table`` port: the engine refuses the
implicit ``Spectra``/``Results`` -> ``Table`` views of DATA_MODEL.md §4.4 until it runs them.
``table`` also takes the ``Spectra`` another plot's ``selected`` hands on."""
OUTPUTS: tuple[Port, ...] = (port("figure", "Figure"), port("selected", "Spectra"))
"""``selected`` holds the input's rows in the input's own form (Quan's option B): whole spectra
of a ``Spectra`` input, a ``Table`` of any other. It declares ``Spectra`` so that it may be wired
to either; the graph rules give it the type it has in a pipeline (``vibechem_engine.graph``)."""

# Columns that name rows or positions: never picked as the values to plot by default.
_NOT_VALUES = frozenset({"row_index", "sample_id", "group_id", "fold", "repeat", "axis", "lv"})
# shortcut: integer columns with more values than this are a scale, not groups; a parameter
# when users ask for it
_MAX_INTEGER_GROUPS = 12


# ---- Parameters ---------------------------------------------------------------------


@dataclass(frozen=True)
class StyleParams:
    """The folded Style section of every plot block; empty titles keep the automatic ones."""

    title: str = Param("", advanced=True)
    font: str = Param("sans-serif", choices=("sans-serif", "serif", "monospace"), advanced=True)
    font_size: float = Param(8.0, min=4.0, max=24.0, unit="pt", advanced=True)
    palette: str = Param(
        "okabe_ito", choices=("okabe_ito", "tableau10", "viridis", "greys"), advanced=True
    )
    legend_position: str = Param(
        "right", choices=("right", "bottom", "top", "inside", "none"), advanced=True
    )
    legend_size: float = Param(8.0, min=4.0, max=24.0, unit="pt", advanced=True)
    x_title: str = Param("", advanced=True)
    y_title: str = Param("", advanced=True)
    title_distance: float = Param(6.0, min=0.0, max=50.0, unit="pt", advanced=True)
    # shortcut: comma-separated, so no title with a comma, until the ``list`` type (R134)
    subplot_titles: str = Param("", advanced=True)


@dataclass(frozen=True)
class PlotParams(StyleParams):
    """Style plus the brushed rows (comma-separated row numbers; empty = no selection)."""

    selected_rows: str = Param("")


def invalid(param_id: str, constraint: str, value: str | None = None) -> ParamError:
    """``BLOCK_PARAM_INVALID`` for a value that does not fit the data."""
    details = {"param_id": param_id, "reason": "constraint", "constraint": constraint}
    return ParamError(BLOCK_PARAM_INVALID, details if value is None else details | {"value": value})


def split_names(text: str) -> list[str]:
    """The non-empty items of a comma-separated parameter."""
    return [item.strip() for item in text.split(",") if item.strip()]


# ---- Figure payload -----------------------------------------------------------------


@dataclass(frozen=True, eq=False)
class FigureSpec:
    """The object behind the ``Figure`` port type: what to draw, as plain data.

    ``series`` holds mappings of JSON values and numeric or text arrays; each has a ``type``
    and the ``panel`` it is drawn in. Labels the block cannot take from the data are
    translation keys (``axis_labels[...]["key"]``), never text. :meth:`to_dict` is the JSON
    form, and ``FigureSpec(**doc)`` reads it back.
    """

    kind: str
    title: str
    series: Sequence[Mapping[str, Any]]
    encodings: Mapping[str, Any]
    style: Mapping[str, Any]
    subplots: Mapping[str, Any]
    selected_indices: Sequence[int]
    axis_labels: Mapping[str, Any]
    warnings: Sequence[Mapping[str, Any]] = ()

    def to_dict(self) -> dict[str, JSONValue]:
        """JSON form: arrays become lists, non-finite numbers ``null``."""
        return {f.name: _json(getattr(self, f.name)) for f in dataclasses.fields(self)}


def _json(value: object) -> JSONValue:
    if isinstance(value, FigureSpec):
        return cast(JSONValue, value.to_dict())
    if isinstance(value, np.ndarray):
        array = cast(NDArray[Any], value)
        if array.dtype.kind not in "biufU":
            raise TypeError(f"a figure cannot hold an array of dtype {array.dtype}")
        if array.dtype.kind == "f" and not np.isfinite(array).all():
            array = np.where(np.isfinite(array), array, cast(Any, None))
        return cast(JSONValue, array.tolist())
    if isinstance(value, np.generic):
        value = cast(object, value.item())
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if value is None or isinstance(value, str | int):
        return value
    if isinstance(value, Mapping):
        return {str(k): _json(v) for k, v in cast(Mapping[object, object], value).items()}
    if isinstance(value, list | tuple):
        return [_json(v) for v in cast(Sequence[object], value)]
    raise TypeError(f"a figure cannot hold a {type(value).__name__}")


def axis_label(text: str | None = None, *, key: str | None = None, unit: str | None = None) -> Item:
    """An axis label: ``text`` (a column name) or ``key`` (a translation key), and a unit."""
    return {"text": text, "key": key, "unit": unit or None}


def style_of(params: StyleParams) -> Item:
    """The style parameters without the title (a field of its own)."""
    names = [f.name for f in dataclasses.fields(StyleParams) if f.name != "title"]
    return {name: getattr(params, name) for name in names}


def grid(n: int, rows: int = 0, cols: int = 0) -> tuple[int, int]:
    """``(rows, cols)`` of ``n`` panels; 0 = automatic (as square as possible)."""
    if cols == 0:
        cols = math.ceil(n / rows) if rows else math.ceil(math.sqrt(n))
    return rows or math.ceil(n / cols), cols


def make_figure(
    kind: str,
    params: PlotParams,
    series: Sequence[Item],
    *,
    selection: Selection,
    x: Item,
    y: Item,
    encodings: Item | None = None,
    panels: Sequence[str] = ("",),
    warnings: Iterable[Item] = (),
) -> FigureSpec:
    """Assemble a payload; the style's own titles replace the automatic ones."""
    titles = split_names(params.subplot_titles)[: len(panels)]
    rows, cols = grid(len(panels))
    return FigureSpec(
        kind=kind,
        title=params.title,
        series=tuple(series),
        encodings=encodings or {},
        style=style_of(params),
        subplots={"rows": rows, "cols": cols, "titles": [*titles, *panels[len(titles) :]]},
        selected_indices=selection.rows,
        axis_labels={
            "x": x | {"text": params.x_title or x["text"]},
            "y": y | {"text": params.y_title or y["text"]},
        },
        warnings=tuple(warnings),
    )


# ---- Inputs and selection -----------------------------------------------------------


@dataclass(frozen=True)
class Selection:
    """The brushed rows: a mask over the input rows and their row numbers."""

    mask: NDArray[np.bool_]
    rows: tuple[int, ...]


def select_rows(rows: NDArray[np.int64], text: str) -> Selection:
    """Resolve ``selected_rows``; a row that is not in the input is an error, not skipped."""
    wanted: list[int] = []
    for item in split_names(text):
        try:
            wanted.append(int(item))
        except ValueError:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": "selected_rows", "reason": "type", "value": item},
            ) from None
    missing = set(wanted) - set(cast("list[int]", rows.tolist()))
    if missing:
        raise invalid("selected_rows", "every row must be in the input", str(min(missing)))
    return Selection(np.isin(rows, wanted), tuple(dict.fromkeys(wanted)))


def selected_spectra(spectra: SpectralDataset, selection: Selection) -> SpectralDataset:
    """The brushed spectra, or all of them without a selection."""
    return spectra.subset(np.flatnonzero(selection.mask)) if selection.rows else spectra


@dataclass(frozen=True)
class PlotData:
    """The connected input as named columns, all of one length."""

    port_id: str
    columns: Table
    rows: NDArray[np.int64]
    spectra: SpectralDataset | None = None
    units: Mapping[str, str | None] = field(default_factory=dict[str, str | None])

    def select(self, params: PlotParams) -> tuple[Selection, Table | SpectralDataset]:
        """The selection and the ``selected`` output (every row without a selection)."""
        found = select_rows(self.rows, params.selected_rows)
        if self.spectra is not None:
            return found, selected_spectra(self.spectra, found)
        columns = self.columns
        return found, {k: v[found.mask] for k, v in columns.items()} if found.rows else columns

    def column(self, param_id: str, name: str) -> NDArray[Any]:
        """Column ``name``; a wavelength may be written ``1100`` for ``1100.0``."""
        if name in self.columns:
            return self.columns[name]
        try:
            return self.columns[str(float(name))]
        except (KeyError, ValueError):
            raise invalid(param_id, "must name a column of the input", name) from None

    def number(self, param_id: str, name: str) -> Floats:
        """Numeric column ``name`` as float64."""
        values = self.column(param_id, name)
        if values.dtype.kind not in "biuf":
            raise invalid(param_id, "must name a numeric column", name)
        return values.astype(np.float64)

    def numeric_names(self) -> list[str]:
        """Numeric columns that hold values (no row numbers, folds or axes), in order."""
        return [
            k for k, v in self.columns.items() if v.dtype.kind in "iuf" and k not in _NOT_VALUES
        ]

    def pick(self, param_id: str, name: str, *, skip: str | None = None) -> str:
        """``name``, or the first numeric column other than ``skip`` when it is empty."""
        if name:
            return name
        found = next((k for k in self.numeric_names() if k != skip), None)
        if found is None:
            raise invalid(param_id, "the input must have enough numeric columns")
        return found

    def is_scale(self, param_id: str, name: str) -> bool:
        """True when a colour column is a continuous scale, False when it names groups."""
        values = self.column(param_id, name)
        if values.dtype.kind == "f":
            return True
        return values.dtype.kind in "iu" and np.unique(values).size > _MAX_INTEGER_GROUPS

    def labels(self, param_id: str, text: str) -> NDArray[np.str_]:
        """Text label of each row; several columns are joined as in ``split``."""
        names = [text] if text in self.columns else split_names(text)
        parts = [[_text(v) for v in self.column(param_id, n).tolist()] for n in names]
        return np.array([" \u00d7 ".join(p) for p in zip(*parts, strict=True)], dtype=np.str_)

    def groups(self, param_id: str, text: str) -> list[tuple[str, Positions]]:
        """``(label, positions)`` in first-appearance order; one group ``""`` without columns."""
        if not text:
            return [("", np.arange(self.rows.size))]
        found, first, codes = np.unique(
            self.labels(param_id, text), return_index=True, return_inverse=True
        )
        return [(str(found[g]), np.flatnonzero(codes == g)) for g in np.argsort(first)]

    def cells(self, group_by: str, subplot_by: str) -> tuple[list[str], list[Cell]]:
        """The panel titles, and the rows of every group in every panel (never empty)."""
        panels = self.groups("subplot_by", subplot_by)
        groups = self.groups("group_by", group_by)
        found = [
            Cell(i, name, at)
            for i, (_, in_panel) in enumerate(panels)
            for name, members in groups
            if (at := np.intersect1d(in_panel, members, assume_unique=True)).size
        ]
        return [title for title, _ in panels], found

    def missing(self, finite: NDArray[np.bool_]) -> list[Item]:
        """The figure warning for rows left out because a plotted value is missing."""
        count = int((~finite).sum())
        if count == 0:
            return []
        params = {"port_id": self.port_id, "count": count}
        return [{"code": BLOCK_MISSING_VALUES, "params": params}]

    def label(self, name: str) -> Item:
        return axis_label(name, unit=self.units.get(name))


@dataclass(frozen=True)
class Cell:
    """The rows of one group in one panel."""

    panel: int
    name: str
    at: Positions


def _text(value: object) -> str:
    """A cell as a label: whole floats without ``.0``, missing values empty."""
    if isinstance(value, float):
        if math.isnan(value):
            return ""
        return str(int(value)) if value.is_integer() and abs(value) < 2**53 else repr(value)
    return str(value)


def load(
    spectra: SpectralDataset | None = None,
    table: Table | SpectralDataset | None = None,
    results: Results | None = None,
    model: State | None = None,
    *,
    curve: bool = False,
) -> PlotData:
    """The one connected input as columns; ``curve`` reads the LV curve of ``results``."""
    given = {"spectra": spectra, "table": table, "results": results, "model": model}
    connected = [k for k, v in given.items() if v is not None]
    if len(connected) != 1:
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            {
                "port_id": connected[1] if connected else "spectra",
                "requirement": "single_input" if connected else "data",
            },
        )
    units: dict[str, str | None] = {}
    if isinstance(table, SpectralDataset):
        spectra, table = table, None
    if spectra is not None:
        table, units = _spectra_table(spectra)
    elif results is not None:
        table = _curve_table(results) if curve else results.predictions
        if table is None:
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING,
                {"port_id": "results", "requirement": "predictions"},
            )
        units = {k: results.y_unit for k in table if k.startswith(("y_true_", "y_pred_", "rmse"))}
    elif model is not None:
        table, units = _model_table(model)
    columns = {k: np.asarray(v) for k, v in cast(Table, table).items()}
    n = len(next(iter(columns.values()), ()))
    if n == 0:
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": connected[0], "requirement": "data"}
        )
    rows = np.asarray(columns.get("row_index", np.arange(n)), dtype=np.int64)
    return PlotData(connected[0], columns, rows, spectra, units)


def _spectra_table(spectra: SpectralDataset) -> tuple[Table, dict[str, str | None]]:
    """The ``Spectra`` -> ``Table`` view of DATA_MODEL.md §4.4, and the units it has."""
    out: dict[str, NDArray[Any]] = {"sample_id": np.array(spectra.sample_ids, dtype=np.str_)}
    units: dict[str, str | None] = {}
    if spectra.group_ids is not None:
        out["group_id"] = np.array(spectra.group_ids, dtype=np.str_)
    if spectra.y is not None:
        out |= {name: spectra.y[:, i] for i, name in enumerate(spectra.y_columns)}
        units |= dict(zip(spectra.y_columns, spectra.y_units, strict=True))
    if spectra.classes is not None and spectra.class_column is not None:
        out[spectra.class_column] = np.array(spectra.classes, dtype=np.str_)
    out |= dict(spectra.metadata or {})
    bands = [str(float(v)) for v in spectra.axis.values]
    out |= {name: spectra.X[:, j] for j, name in enumerate(bands)}
    units |= dict.fromkeys(bands, spectra.signal_unit)
    return {**out, "row_index": spectra.row_index}, units


def _curve_table(results: Results) -> Table:
    """The LV curve of a cross-validation (``Results.details``, METHODS.md#cv)."""
    names = ("lv", "rmsecv", "rmsecv_fold_sd", "rmsecv_fold_se")
    found = {k: np.asarray(results.details[k]) for k in names if k in results.details}
    if not {"lv", "rmsecv"} <= found.keys():
        raise invalid("preset", "the results must hold an LV curve")
    return found


def _model_table(model: State) -> tuple[Table, dict[str, str | None]]:
    """One row per variable: ``axis``, ``loading_<a>``, ``coef_<y>`` and ``vip``, as the
    ``model_spectra`` table of DATA_MODEL.md §2.8."""
    arrays = model.arrays
    if "axis" not in arrays or not ("loadings" in arrays or "coefficients" in arrays):
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "model", "requirement": "spectral_model"}
        )
    axis = np.asarray(arrays["axis"], dtype=np.float64)
    out: dict[str, NDArray[Any]] = {"axis": axis}
    if "loadings" in arrays:
        loadings = arrays["loadings"].reshape(axis.size, -1)
        out |= {f"loading_{a + 1}": loadings[:, a] for a in range(loadings.shape[1])}
    if "coefficients" in arrays:
        coefficients = arrays["coefficients"].reshape(axis.size, -1)
        named = model.values.get("y_columns") or model.values.get("classes") or []
        names = [str(n) for n in cast("list[Any]", named)]
        if len(names) != coefficients.shape[1]:
            names = [f"y_{i}" for i in range(coefficients.shape[1])]
        out |= {f"coef_{name}": coefficients[:, i] for i, name in enumerate(names)}
    if {"weights", "scores", "y_loadings"} <= arrays.keys():
        out["vip"] = vip(model)
    return out, {"axis": cast("str | None", model.values.get("axis_unit"))}


# ---- Statistics ---------------------------------------------------------------------


def mean_sd(Y: Floats) -> tuple[Floats, Floats, NDArray[np.int64]]:
    """Mean, SD (n - 1) and count of each column, without missing values; NaN if undefined."""
    known = np.isfinite(Y)
    n = known.sum(axis=0)
    mean = np.divide(
        np.where(known, Y, 0.0).sum(axis=0), n, out=np.full(n.shape, np.nan), where=n > 0
    )
    squares = (np.where(known, Y - mean, 0.0) ** 2).sum(axis=0)
    variance = np.divide(squares, n - 1, out=np.full(n.shape, np.nan), where=n > 1)
    return mean, np.sqrt(variance), n


def half_width(kind: str, sd: Floats, n: NDArray[np.int64], confidence: float = 0.95) -> Floats:
    """Half length of an error bar: SD, SE = SD / √n, or the t interval of the mean."""
    from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

    if kind == "sd":
        return sd
    se = sd / np.sqrt(np.maximum(n, 1))
    if kind == "se":
        return se
    t: Any = cast(Any, sp_stats).t.ppf(0.5 + confidence / 2, np.maximum(n - 1, 1))
    return np.asarray(t, dtype=np.float64) * se  # n = 1: the SD is NaN, so this is too


def density(values: Floats, bandwidth: str | float, points: Floats) -> Floats | None:
    """Gaussian kernel density at ``points``; ``None`` without spread (fewer than 2 values)."""
    from scipy import stats as sp_stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

    if values.size < 2 or float(np.ptp(values)) == 0.0:
        return None
    kernel: Any = cast(Any, sp_stats).gaussian_kde(values, bw_method=bandwidth)
    return np.asarray(kernel(points), dtype=np.float64)


def matrix(data: PlotData, columns: str) -> tuple[NDArray[Any], Floats]:
    """``(names, rows x variables)`` of the listed columns; empty = every variable of the
    spectra (named by their axis values), or every numeric column of a table."""
    if not columns and data.spectra is not None:
        return data.spectra.axis.values, data.spectra.X
    names = split_names(columns) or data.numeric_names()
    if not names:
        raise invalid("columns", "the input must have a numeric column")
    values = [data.number("columns", name) for name in names]
    return np.array(names, dtype=np.str_), np.column_stack(values)
