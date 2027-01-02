# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/test_stage8_plot_blocks.py
"""The ten plot blocks and ``plot.combine`` (Stage 8.0): payloads, selection, statistics."""

from __future__ import annotations

import json
import math
import pickle
import statistics
from typing import Any, cast

import numpy as np
import pytest
from sklearn.decomposition import PCA as SklearnPCA  # pyright: ignore[reportMissingTypeStubs]

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    Block,
    State,
    parse_params,
)
from vibechem_core.blocks.explore.pca import PCA, PCAParams
from vibechem_core.blocks.model.pls import PLS, PLSParams, vip
from vibechem_core.blocks.plot._common import FigureSpec
from vibechem_core.blocks.plot.bar import BarPlot
from vibechem_core.blocks.plot.box import BoxPlot
from vibechem_core.blocks.plot.combine import CombinePlots, letter
from vibechem_core.blocks.plot.distribution import DistributionPlot
from vibechem_core.blocks.plot.heatmap import HeatmapPlot
from vibechem_core.blocks.plot.line import LinePlot
from vibechem_core.blocks.plot.linear_projection import LinearProjectionPlot
from vibechem_core.blocks.plot.scatter import ScatterPlot
from vibechem_core.blocks.plot.spectra import SpectraPlot
from vibechem_core.blocks.plot.spectral_map import SpectralMapPlot
from vibechem_core.blocks.plot.violin import ViolinPlot
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.stats import BLOCK_STATS_INSUFFICIENT_SAMPLES
from vibechem_core.data import Axis, Results, Spatial, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.registry import Registry
from vibechem_core.testing import assert_close
from vibechem_engine.api.schemas import BlockDetail

TABLE_BLOCKS: list[type[Block]] = [
    *(ScatterPlot, BoxPlot, ViolinPlot, DistributionPlot, BarPlot, LinePlot, HeatmapPlot),
    LinearProjectionPlot,
]
SPECTRA_BLOCKS: list[type[Block]] = [SpectraPlot, SpectralMapPlot]
PLOTS = [*SPECTRA_BLOCKS, *TABLE_BLOCKS]
STYLE = {
    "font", "font_size", "palette", "legend_position", "legend_size", "x_title", "y_title",
    "title_distance", "subplot_titles",
}  # fmt: skip
N, P = 12, 6
ROWS = np.arange(100, 100 + N)  # row_index values, so that a row number is never a position


def make_spectra(**changes: Any) -> SpectralDataset:
    """12 spectra on 6 wavelengths: 3 x 4 pixels, 2 classes, 3 groups, 2 y columns."""
    rng = np.random.default_rng(8)
    y = rng.normal(size=(N, 2)) + np.array([5.0, 50.0])
    fields: dict[str, Any] = {
        "X": rng.normal(size=(N, P)) + np.outer(y[:, 0], np.linspace(0, 1, P)),
        "axis": Axis(np.linspace(1000, 1500, P), "nm"),
        "signal_unit": "absorbance",
        "sample_ids": [f"s{i}" for i in range(N)],
        "row_index": ROWS,
        "source_id": "ds_1",
        "group_ids": [f"g{i % 3}" for i in range(N)],
        "y": y,
        "y_columns": ["protein", "water"],
        "y_units": ["%", "g/kg"],
        "classes": ["b" if i < 5 else "a" for i in range(N)],
        "class_column": "variety",
        "metadata": {
            "farm": np.array(["north", "south"] * 6),
            "stage_x": np.arange(N) % 4 * 0.5,
            "stage_y": np.arange(N) // 4 * 2.0,
        },
        "spatial": Spatial(3, 4, np.arange(N)[::-1], "cube_1"),
    }
    fields |= changes
    return SpectralDataset(fields.pop("X"), fields.pop("axis"), **fields)


def make_table() -> dict[str, Any]:
    rng = np.random.default_rng(9)
    return {
        "row_index": ROWS,
        "sample_id": np.array([f"s{i}" for i in range(N)]),
        "pc_1": rng.normal(size=N),
        "pc_2": rng.normal(size=N),
        "kind": np.array(["x", "y", "y"] * 4),
    }


def make_results() -> Results:
    truth = np.linspace(1, 5, N)
    return Results(
        kind="cv",
        metrics={"rmsecv": 0.3, "n_lv": 2.0},
        y_unit="%",
        predictions={
            "row_index": ROWS,
            "sample_id": np.array([f"s{i}" for i in range(N)]),
            "fold": np.arange(N) % 3,
            "repeat": np.zeros(N, dtype=np.int64),
            "y_true_protein": truth,
            "y_pred_protein": truth + 0.1 * np.cos(np.arange(N)),
        },
        details={
            "lv": [0, 1, 2, 3],
            "rmsecv": [1.0, 0.5, 0.3, 0.35],
            "rmsecv_fold_sd": [0.1, 0.2, 0.3, 0.4],
            "rmsecv_fold_se": [0.01, 0.02, 0.03, 0.04],
        },
    )


INPUTS: dict[str, Any] = {
    "spectra": make_spectra(),
    "table": make_table(),
    "results": make_results(),
}


def run(block: type[Block], params: dict[str, Any] | None = None, **inputs: Any) -> Any:
    """``apply`` with parameters parsed as in a pipeline file."""
    parsed: Any = parse_params(cast(type[Any], block.params_type), params or {})
    return block().apply(**inputs, params=parsed)


def close(actual: Any, expected: Any, rtol: float = 1e-10) -> None:
    assert_close(actual, expected, rtol=rtol, atol=1e-10)


def figure_of(block: type[Block], params: dict[str, Any] | None = None, **inputs: Any) -> Any:
    return run(block, params, **inputs)["figure"]


def cases() -> list[Any]:
    return [
        pytest.param(block, port, id=f"{block.block_id}-{port}")
        for block in PLOTS
        for port in (["spectra"] if block in SPECTRA_BLOCKS else INPUTS)
    ]


def rejected(code: str, param_id: str | None = None) -> Any:
    def check(error: Any) -> bool:
        return error.code == code and (param_id is None or error.params["param_id"] == param_id)

    return pytest.raises((BlockInputError, ParamError), check=check)


# ---- Every block --------------------------------------------------------------------


@pytest.mark.parametrize(("block", "port"), cases())
def test_defaults_work_on_every_input_that_fits(block: type[Block], port: str) -> None:
    out = run(block, **{port: INPUTS[port]})
    figure = out["figure"]
    assert isinstance(figure, FigureSpec)
    assert figure.kind == block.block_id.removeprefix("plot.")
    assert figure.series
    assert figure.selected_indices == ()
    # Without a selection every row goes on
    if port == "spectra":
        assert out["selected"] is INPUTS["spectra"]
    else:
        assert out["selected"]["row_index"].tolist() == ROWS.tolist()


@pytest.mark.parametrize(("block", "port"), cases())
def test_selected_rows_pass_through(block: type[Block], port: str) -> None:
    out = run(block, {"selected_rows": "107, 102"}, **{port: INPUTS[port]})
    assert out["figure"].to_dict()["selected_indices"] == [107, 102]
    selected: Any = out["selected"]
    if port == "spectra":  # whole spectra: every wavelength, target, class and column
        data = INPUTS["spectra"]
        assert isinstance(selected, SpectralDataset)
        assert selected.row_index.tolist() == [102, 107]
        assert selected.sample_ids == ("s2", "s7")
        close(selected.X, data.X[[2, 7]])
        close(selected.axis.values, data.axis.values)
        close(selected.y, data.y[[2, 7]])
        assert (selected.y_columns, selected.y_units) == (data.y_columns, data.y_units)
        assert selected.classes == (data.classes[2], data.classes[7])
        assert selected.group_ids == (data.group_ids[2], data.group_ids[7])
        assert selected.metadata is not None
        assert {k: v.tolist() for k, v in selected.metadata.items()} == {
            k: v[[2, 7]].tolist() for k, v in data.metadata.items()
        }
    else:
        assert selected["row_index"].tolist() == [102, 107]
        assert selected["sample_id"].tolist() == ["s2", "s7"]
        assert {len(c) for c in selected.values()} == {2}


@pytest.mark.parametrize("block", TABLE_BLOCKS)
def test_spectra_wired_into_the_table_input_are_still_spectra(block: type[Block]) -> None:
    params = {"selected_rows": "102"}
    by_table = run(block, params, table=INPUTS["spectra"])
    by_spectra = run(block, params, spectra=INPUTS["spectra"])
    assert isinstance(by_table["selected"], SpectralDataset)
    assert by_table["selected"].row_index.tolist() == [102]
    assert by_table["figure"].to_dict() == by_spectra["figure"].to_dict()


@pytest.mark.parametrize("block", PLOTS)
@pytest.mark.parametrize("rows", ["5", "101,x"])
def test_unknown_selected_row_is_an_error(block: type[Block], rows: str) -> None:
    with rejected(BLOCK_PARAM_INVALID, "selected_rows"):
        run(block, {"selected_rows": rows}, spectra=INPUTS["spectra"])


@pytest.mark.parametrize(("block", "port"), cases())
def test_figure_is_json_with_the_settings_and_deterministic(block: type[Block], port: str) -> None:
    params = {
        "title": "T", "font": "serif", "font_size": 11, "palette": "viridis",
        "legend_position": "bottom", "legend_size": 7.5, "x_title": "X!", "y_title": "Y!",
        "title_distance": 12, "subplot_titles": "one",
    }  # fmt: skip
    figure = figure_of(block, params, **{port: INPUTS[port]})
    doc = json.loads(json.dumps(figure.to_dict(), allow_nan=False))
    assert set(doc) == {
        "kind", "title", "series", "encodings", "style", "subplots", "selected_indices",
        "axis_labels", "warnings",
    }  # fmt: skip
    assert doc["title"] == "T"
    assert doc["style"] == {k: params[k] for k in STYLE}
    assert (doc["axis_labels"]["x"]["text"], doc["axis_labels"]["y"]["text"]) == ("X!", "Y!")
    assert doc["subplots"]["titles"][0] == "one"
    assert FigureSpec(**doc).to_dict() == doc
    assert figure_of(block, params, **{port: INPUTS[port]}).to_dict() == doc
    assert pickle.loads(pickle.dumps(figure)).to_dict() == doc  # sent back by a worker process


@pytest.mark.parametrize("block", [*PLOTS, CombinePlots])
def test_metadata(block: type[Block]) -> None:
    meta = block.metadata()
    assert (meta.block_class, meta.cost, meta.fitted) == ("plot", "light", False)
    assert ("figure", "Figure") in [(p.port_id, p.port_type) for p in meta.outputs]
    detail = cast(dict[str, Any], json.loads(json.dumps(meta.to_detail_dict())))
    assert BlockDetail.model_validate(detail).model_dump(mode="json", exclude_unset=True) == detail
    params = {p["param_id"]: p for p in detail["params"]}
    assert {k for k, p in params.items() if p["advanced"]} == STYLE | {"title"}
    # Data choices come before the folded Style section
    order = list(params)
    essential = [order.index(k) for k, p in params.items() if p.get("essential")]
    assert essential
    assert max(essential) < min(order.index(k) for k in STYLE)
    for p in params.values():
        if p.get("essential") and "visible_if" in p:
            assert params[p["visible_if"]["param_id"]].get("essential")


def test_blocks_register_together() -> None:
    registry = Registry()
    for block in [*PLOTS, CombinePlots]:
        registry.register(block)
    assert len(registry) == 11


@pytest.mark.parametrize("block", TABLE_BLOCKS)
def test_exactly_one_input(block: type[Block]) -> None:
    with rejected(BLOCK_INPUT_REQUIREMENT_MISSING):
        run(block)
    with rejected(BLOCK_INPUT_REQUIREMENT_MISSING):
        run(block, spectra=INPUTS["spectra"], table=INPUTS["table"])


@pytest.mark.parametrize("block", TABLE_BLOCKS)
def test_results_without_predictions_are_refused(block: type[Block]) -> None:
    with rejected(BLOCK_INPUT_REQUIREMENT_MISSING):
        run(block, results=Results(kind="statistics", metrics={}))


def test_table_without_row_index_selects_by_position() -> None:
    table = {"axis": np.array([1.0, 2.0, 3.0]), "score": np.array([0.5, 1.5, 2.5])}
    out = run(BarPlot, {"preset": "vip", "selected_rows": "2"}, table=table)
    assert out["selected"]["axis"].tolist() == [3.0]


# ---- plot.spectra -------------------------------------------------------------------


def test_spectra_groups_mean_sd_range_and_unit() -> None:
    data = INPUTS["spectra"]
    params = {
        "color_by": "variety",
        "show": "both",
        "show_sd": True,
        "x_unit": "cm-1",
        "x_range": [[1000, 1100], [1300, 1500]],
    }
    figure = figure_of(SpectraPlot, params, spectra=data)
    assert [(s["type"], s["name"]) for s in figure.series] == [
        ("lines", "b"), ("mean", "b"), ("lines", "a"), ("mean", "a"),
    ]  # fmt: skip
    lines, mean = figure.series[:2]
    keep = [0, 1, 3, 4, 5]
    close(lines["x"], 1e7 / data.axis.values[keep])
    assert lines["rows"].tolist() == ROWS[:5].tolist()
    values = data.X[:5][:, keep]
    close(mean["y"], [statistics.fmean(c) for c in values.T.tolist()])
    close(mean["sd"], [statistics.stdev(c) for c in values.T.tolist()])
    assert figure.encodings["breaks"].tolist() == [2]  # 1100 -> 1300 nm is a gap
    assert figure.encodings["x_reversed"] is True  # nm ascending = wavenumber descending
    assert figure.axis_labels["x"]["unit"] == "cm-1"


def test_spectra_coloured_by_a_number_and_missing_values() -> None:
    X = INPUTS["spectra"].X.copy()
    X[0, 0] = np.nan
    data = make_spectra(X=X)
    figure = figure_of(SpectraPlot, {"color_by": "protein"}, spectra=data)
    (lines,) = figure.series
    close(lines["color"], cast(Any, data.y)[:, 0])
    assert figure.to_dict()["series"][0]["y"][0][0] is None


def test_spectra_axis_that_cannot_be_converted() -> None:
    data = make_spectra(axis=Axis(np.arange(P), "index"))
    with rejected(BLOCK_PARAM_INVALID, "x_unit"):
        run(SpectraPlot, {"x_unit": "nm"}, spectra=data)
    with rejected(BLOCK_PARAM_INVALID, "x_range"):
        run(SpectraPlot, {"x_range": [[50, 60]]}, spectra=data)


def test_spectra_cm_minus_1_defaults_to_reversed_axis() -> None:
    data = make_spectra(axis=Axis(np.linspace(400.0, 4000.0, P), "cm-1"))
    assert figure_of(SpectraPlot, {}, spectra=data).encodings["x_reversed"] is True
    assert figure_of(SpectraPlot, {"invert_x": True}, spectra=data).encodings["x_reversed"] is False


@pytest.mark.parametrize("block", [SpectraPlot, LinePlot])
@pytest.mark.parametrize(
    ("unit", "descending"),
    [("cm-1", True), ("ppm", True), ("raman_cm-1", False), ("nm", False), ("mz", False)],
)
def test_the_unit_decides_the_direction_of_the_axis(
    block: type[Block], unit: Any, descending: bool
) -> None:
    for values in (np.linspace(1.0, 10.0, P), np.linspace(10.0, 1.0, P)):
        data = make_spectra(axis=Axis(values, unit))
        assert figure_of(block, {}, spectra=data).encodings["x_reversed"] is descending


def test_a_raman_shift_is_not_converted_to_a_wavelength() -> None:
    data = make_spectra(axis=Axis(np.linspace(200.0, 3200.0, P), "raman_cm-1"))
    with rejected(BLOCK_PARAM_INVALID, "x_unit"):
        run(SpectraPlot, {"x_unit": "nm"}, spectra=data)


# ---- plot.scatter -------------------------------------------------------------------


def test_scatter_presets_choose_the_axes() -> None:
    scores = figure_of(ScatterPlot, {"preset": "pca_scores"}, table=INPUTS["table"])
    assert (scores.encodings["x"], scores.encodings["y"]) == ("pc_1", "pc_2")
    fit = figure_of(ScatterPlot, {"preset": "predicted_vs_measured"}, results=INPUTS["results"])
    assert (fit.encodings["x"], fit.encodings["y"]) == ("y_true_protein", "y_pred_protein")
    assert fit.encodings["identity_line"] is True
    assert fit.axis_labels["x"]["unit"] == "%"
    with rejected(BLOCK_PARAM_INVALID, "preset"):
        run(ScatterPlot, {"preset": "predicted_vs_measured"}, table=INPUTS["table"])


def test_scatter_colour_size_label_and_subplots() -> None:
    data = INPUTS["spectra"]
    params = {
        "x": "protein",
        "y": "1100",
        "color_by": "variety",
        "size_by": "water",
        "label_by": "sample_id",
        "subplot_by": "farm",
    }
    figure = figure_of(ScatterPlot, params, spectra=data)
    assert figure.subplots == {"rows": 1, "cols": 2, "titles": ["north", "south"]}
    assert [(s["panel"], s["name"]) for s in figure.series] == [
        (0, "b"), (0, "a"), (1, "b"), (1, "a"),
    ]  # fmt: skip
    first = figure.series[0]
    assert first["rows"].tolist() == [100, 102, 104]
    assert first["labels"].tolist() == ["s0", "s2", "s4"]
    close(first["y"], data.X[[0, 2, 4], 1])
    close(first["size"], data.y[[0, 2, 4], 1])
    assert sorted(r for s in figure.series for r in s["rows"]) == ROWS.tolist()


def test_scatter_drops_and_counts_missing_points_but_passes_them_on() -> None:
    table = INPUTS["table"] | {"pc_1": np.r_[np.nan, INPUTS["table"]["pc_1"][1:]]}
    out = run(ScatterPlot, table=table)
    assert 100 not in out["figure"].series[0]["rows"]
    assert out["figure"].warnings == (
        {"code": BLOCK_MISSING_VALUES, "params": {"port_id": "table", "count": 1}},
    )
    assert out["selected"]["row_index"].tolist() == ROWS.tolist()


@pytest.mark.parametrize("param", ["x", "y", "color_by", "size_by", "label_by", "subplot_by"])
def test_scatter_unknown_column(param: str) -> None:
    with rejected(BLOCK_PARAM_INVALID, param):
        run(ScatterPlot, {param: "nope"}, table=INPUTS["table"])


def test_integer_colour_column_is_groups_or_a_scale() -> None:
    table = {k: np.concatenate([v, v]) for k, v in INPUTS["table"].items()}
    table |= {"batch": np.arange(2 * N) % 2, "order": np.arange(2 * N)}
    assert len(figure_of(ScatterPlot, {"color_by": "batch"}, table=table).series) == 2
    figure = figure_of(ScatterPlot, {"color_by": "order"}, table=table)
    assert figure.encodings["color_scale"] is True
    assert len(figure.series) == 1


# ---- plot.box, plot.violin, plot.distribution -----------------------------------------


def test_box_statistics_against_the_standard_library() -> None:
    values = [1.0, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 20.0]
    table = {"v": np.array(values)}
    (box,) = figure_of(BoxPlot, {"notch": True}, table=table).series
    q1, median, q3 = statistics.quantiles(values, n=4, method="inclusive")
    close([box["q1"], box["median"], box["q3"]], [q1, median, q3])
    assert (box["whisker_low"], box["whisker_high"]) == (1.0, 4.5)
    assert box["outliers"].tolist() == [20.0]
    assert box["rows"].tolist() == [7]
    close(box["notch_high"] - median, 1.57 * (q3 - q1) / math.sqrt(8))
    (every,) = figure_of(BoxPlot, {"show_points": True}, table=table).series
    assert every["points"].tolist() == values


def test_box_two_group_columns_are_combined() -> None:
    figure = figure_of(BoxPlot, {"group_by": "variety, farm"}, spectra=INPUTS["spectra"])
    assert [s["name"] for s in figure.series] == [
        "b \u00d7 north", "b \u00d7 south", "a \u00d7 south", "a \u00d7 north",
    ]  # fmt: skip
    assert sum(s["n"] for s in figure.series) == N


@pytest.mark.parametrize("bandwidth", ["scott", "silverman", "custom"])
def test_violin_density_is_the_sum_of_its_kernels(bandwidth: str) -> None:
    values = np.array([1.0, 2.0, 4.0, 7.0])
    params = {"bandwidth": bandwidth, "bandwidth_factor": 0.5}
    (violin,) = figure_of(ViolinPlot, params, table={"v": values}).series
    factor = {"scott": 4 ** (-1 / 5), "silverman": 3 ** (-1 / 5), "custom": 0.5}[bandwidth]
    h = factor * statistics.stdev(values.tolist())
    grid = violin["grid"]
    close([grid[0], grid[-1]], [1 - 2 * h, 7 + 2 * h])
    expected = [
        sum(math.exp(-((g - v) ** 2) / (2 * h * h)) for v in values)
        / (4 * h * math.sqrt(2 * math.pi))
        for g in grid
    ]
    close(violin["density"], expected)


def test_group_without_spread_has_no_curve_and_is_named() -> None:
    table = {"v": np.array([1.0, 2.0, 3.0, 5.0]), "g": np.array(["a", "a", "a", "lone"])}
    blocks: list[tuple[type[Block], dict[str, Any]]] = [
        (ViolinPlot, {}),
        (DistributionPlot, {"curve": "kde"}),
        (DistributionPlot, {"curve": "normal"}),
    ]
    for block, params in blocks:
        figure = figure_of(block, {"group_by": "g", **params}, table=table)
        assert [s["name"] for s in figure.series] == ["a", "lone"]
        (warning,) = figure.warnings
        assert warning["code"] == BLOCK_STATS_INSUFFICIENT_SAMPLES
        assert warning["params"]["group"] == "lone"


def test_distribution_bins_counts_and_curve() -> None:
    values = np.random.default_rng(3).normal(10, 2, size=400)
    table = {"v": values, "g": np.array(["a", "b"] * 200)}
    figure = figure_of(DistributionPlot, {"group_by": "g", "curve": "normal"}, table=table)
    first, second = figure.series
    edges = first["edges"]
    close(edges, np.histogram_bin_edges(values, bins="auto"))
    assert first["edges"] is second["edges"]
    assert first["heights"].sum() == second["heights"].sum() == 200
    normal = statistics.NormalDist.from_samples(values[::2].tolist())
    width = edges[1] - edges[0]
    close(first["curve_y"], [normal.pdf(x) * 200 * width for x in first["curve_x"]])
    params = {"stat": "density", "bin_rule": "count", "bins": 7}
    (bars,) = figure_of(DistributionPlot, params, table=table).series
    assert bars["heights"].size == 7
    close((bars["heights"] * np.diff(bars["edges"])).sum(), 1.0)


def test_distribution_far_outlier_keeps_the_bin_count_small() -> None:
    values = np.r_[np.random.default_rng(1).normal(size=200), 1e9]
    (bars,) = figure_of(DistributionPlot, table={"v": values}).series
    assert bars["heights"].size == 200


# ---- plot.bar -------------------------------------------------------------------------


# 4.302652730 = two-sided 95 % t quantile for 2 degrees of freedom (Student's t table)
@pytest.mark.parametrize(
    ("error", "width"), [("sd", 1.0), ("se", 1 / math.sqrt(3)), ("ci", 4.302652730 / math.sqrt(3))]
)
def test_bar_group_means_and_errors(error: str, width: float) -> None:
    table = {"v": np.array([1.0, 2.0, 3.0, 9.0]), "g": np.array(["a", "a", "a", "b"])}
    (bars,) = figure_of(BarPlot, {"group_by": "g", "error": error}, table=table).series
    assert bars["x"].tolist() == ["a", "b"]
    close(bars["y"], [2.0, 9.0])
    close(bars["error"][0], width, rtol=1e-8)
    assert np.isnan(bars["error"][1])  # one value has no SD
    assert [r.tolist() for r in bars["rows"]] == [[0, 1, 2], [3]]


def test_bar_error_needs_groups() -> None:
    with rejected(BLOCK_PARAM_INVALID, "error"):
        run(BarPlot, {"error": "sd"}, table=INPUTS["table"])


def test_model_presets_read_vip_coefficients_and_loadings() -> None:
    y = INPUTS["spectra"].y[:, :1]
    data = make_spectra(y=y, y_columns=["protein"], y_units=["%"])
    model = PLS().fit(data, PLSParams(n_components=2))
    (bars,) = figure_of(BarPlot, {"preset": "vip"}, model=model).series
    close(bars["y"], vip(model))
    close(bars["x"], data.axis.values)
    figure = figure_of(BarPlot, {"preset": "coefficients"}, model=model)
    assert figure.encodings["value"] == "coef_protein"
    close(figure.series[0]["y"], model.arrays["coefficients"][:, 0])
    pca = PCA().fit(data, PCAParams(n_components=2))
    lines = figure_of(LinePlot, {"preset": "loadings"}, model=pca).series
    assert [s["column"] for s in lines] == ["loading_1", "loading_2"]
    close(lines[1]["y"], pca.arrays["loadings"][:, 1])
    with rejected(BLOCK_PARAM_INVALID, "preset"):
        run(BarPlot, {"preset": "vip"}, model=pca)
    with rejected(BLOCK_INPUT_REQUIREMENT_MISSING):
        run(BarPlot, model=State({"kind": "other"}))


# ---- plot.line ------------------------------------------------------------------------


def test_line_rmsecv_curve() -> None:
    params = {"preset": "rmsecv_vs_lv", "error": "se"}
    figure = figure_of(LinePlot, params, results=INPUTS["results"])
    (line,) = figure.series
    assert line["x"].tolist() == [0, 1, 2, 3]
    assert line["y"].tolist() == [1.0, 0.5, 0.3, 0.35]
    assert line["error"].tolist() == [0.01, 0.02, 0.03, 0.04]
    assert figure.encodings["reference_lines"] == [{"axis": "x", "value": 2.0}]
    assert figure.axis_labels["y"]["unit"] == "%"
    with rejected(BLOCK_PARAM_INVALID, "preset"):
        run(LinePlot, params, results=Results(kind="search", metrics={}))


def test_line_of_a_table_is_sorted_and_averaged_per_x() -> None:
    table = {"t": np.array([2.0, 1.0, 2.0, 1.0]), "v": np.array([4.0, 1.0, 6.0, 3.0])}
    (line,) = figure_of(LinePlot, {"x": "t", "y": "v"}, table=table).series
    assert line["rows"].tolist() == [1, 3, 0, 2]
    params = {"x": "t", "y": "v", "show": "mean", "error": "sd"}
    (mean,) = figure_of(LinePlot, params, table=table).series
    assert mean["x"].tolist() == [1.0, 2.0]
    close(mean["y"], [2.0, 5.0])
    close(mean["error"], [math.sqrt(2), math.sqrt(2)])


def test_line_mean_profiles_of_spectra() -> None:
    data = INPUTS["spectra"]
    params = {"group_by": "variety", "show": "mean", "error": "se"}
    b, a = figure_of(LinePlot, params, spectra=data).series
    assert (b["name"], a["name"]) == ("b", "a")
    close(b["y"], data.X[:5].mean(axis=0))
    close(b["error"], data.X[:5].std(axis=0, ddof=1) / math.sqrt(5))


# ---- plot.heatmap ---------------------------------------------------------------------


def test_heatmap_correlation_matrix() -> None:
    X = INPUTS["spectra"].X.copy()
    X[:, 2] = 1.0
    data = make_spectra(X=X)
    (heat,) = figure_of(HeatmapPlot, {"content": "correlation"}, spectra=data).series
    others = [0, 1, 3, 4, 5]
    close(heat["z"][np.ix_(others, others)], np.corrcoef(X[:, others].T))
    assert np.isnan(heat["z"][2]).all()  # a constant variable
    with rejected(BLOCK_PARAM_INVALID, "content"):
        run(HeatmapPlot, {"content": "correlation", "cluster_cols": True}, spectra=data)


def test_heatmap_clustered_correlation_keeps_both_sides_in_one_order() -> None:
    data = INPUTS["spectra"]
    params = {"content": "correlation", "cluster_rows": True}
    (heat,) = figure_of(HeatmapPlot, params, spectra=data).series
    assert heat["x"].tolist() == heat["y"].tolist()
    order = [data.axis.values.tolist().index(v) for v in heat["x"]]
    assert sorted(order) == list(range(P))
    close(heat["z"], np.corrcoef(data.X.T)[np.ix_(order, order)])


def test_heatmap_clustering_puts_similar_rows_together() -> None:
    table = {"a": np.array([0.0, 10.0, 0.1, 10.1]), "b": np.array([0.0, 10.0, 0.0, 10.0])}
    (heat,) = figure_of(HeatmapPlot, {"cluster_rows": True}, table=table).series
    halves = {frozenset(heat["rows"][:2].tolist()), frozenset(heat["rows"][2:].tolist())}
    assert halves == {frozenset({0, 2}), frozenset({1, 3})}
    close(heat["z"][:, 0], table["a"][heat["rows"]])
    assert heat["row_linkage"].shape == (3, 4)
    assert heat["col_linkage"] is None
    assert heat["x"].tolist() == ["a", "b"]


def test_heatmap_missing_values() -> None:
    table = {"a": np.array([0.0, np.nan]), "b": np.array([1.0, 2.0])}
    assert figure_of(HeatmapPlot, table=table).to_dict()["series"][0]["z"] == [[0, 1], [None, 2]]
    with rejected(BLOCK_MISSING_VALUES):
        figure_of(HeatmapPlot, {"cluster_rows": True}, table=table)


# ---- plot.spectral_map ----------------------------------------------------------------


def test_map_places_every_pixel_and_adds_the_selected_area() -> None:
    data = INPUTS["spectra"]  # row i sits on pixel 11 - i
    params = {"ranges": [[1090, 1110], [1400, 1400]], "selected_rows": "100,101"}
    figure = figure_of(SpectralMapPlot, params, spectra=data)
    first, second, area = figure.series
    assert first["z"].shape == (3, 4)
    close(first["z"].ravel()[::-1], data.X[:, 1])
    close(second["z"].ravel()[::-1], data.X[:, 4])
    assert first["rows"].ravel()[::-1].tolist() == ROWS.tolist()
    assert figure.subplots["titles"] == ["1090 – 1110", "1400 – 1400"]
    close(area["y"], data.X[:2].mean(axis=0))
    assert area["n"] == 2


def test_map_integral_and_empty_pixels() -> None:
    data = INPUTS["spectra"].subset([0, 1, 2])
    figure = figure_of(SpectralMapPlot, {"measure": "area_zero"}, spectra=data)
    z = figure.series[0]["z"].ravel()
    steps = np.diff(data.axis.values)
    area = ((data.X[:, 1:] + data.X[:, :-1]) / 2 * steps).sum(axis=1)
    close(z[[11, 10, 9]], area)
    assert np.isnan(z[:9]).all()
    assert figure.series[0]["rows"].ravel()[:9].tolist() == [-1] * 9


def test_map_from_position_columns() -> None:
    data = make_spectra(spatial=None)
    with rejected(BLOCK_INPUT_REQUIREMENT_MISSING):
        run(SpectralMapPlot, spectra=data)
    params: dict[str, Any] = {"x_column": "stage_x", "y_column": "stage_y"}
    image = figure_of(SpectralMapPlot, params, spectra=data).series[0]
    assert image["x"].tolist() == [0.0, 0.5, 1.0, 1.5]
    assert image["y"].tolist() == [0.0, 2.0, 4.0]
    assert image["rows"].ravel().tolist() == ROWS.tolist()
    with rejected(BLOCK_PARAM_INVALID, "x_column"):
        run(SpectralMapPlot, {"x_column": "stage_x", "y_column": "stage_x"}, spectra=data)
    with rejected(BLOCK_PARAM_INVALID, "ranges"):
        run(SpectralMapPlot, params | {"ranges": [[1, 2]]}, spectra=data)


# ---- plot.linear_projection -----------------------------------------------------------


@pytest.mark.parametrize("rows", [N, 5])  # more rows than variables, and fewer
def test_projection_matches_scikit_learn(rows: int) -> None:
    data = INPUTS["spectra"].subset(np.arange(rows))
    X = data.X
    figure = figure_of(LinearProjectionPlot, {"scaling": "centre"}, spectra=data)
    points, vectors = figure.series
    reference: Any = cast(Any, SklearnPCA)(n_components=2).fit(X)
    scores = reference.transform(X)
    close(np.abs(points["x"]), np.abs(scores[:, 0]), rtol=1e-9)
    close(np.abs(points["y"]), np.abs(scores[:, 1]), rtol=1e-9)
    ratio = figure.encodings["explained_variance_ratio"]
    close(ratio, reference.explained_variance_ratio_, rtol=1e-9)
    # Vectors: the loadings, stretched by one factor and still pointing with the scores
    order = [vectors["names"].tolist().index(v) for v in INPUTS["spectra"].axis.values]
    loadings = vectors["loadings"][order]
    close(np.abs(loadings), np.abs(reference.components_.T), rtol=1e-9)
    close((X - X.mean(axis=0)) @ loadings[:, 0], points["x"], rtol=1e-9)
    close(vectors["x"][order], loadings[:, 0] * figure.encodings["vector_factor"])


def test_projection_limits() -> None:
    table = {"a": np.array([1.0, 2.0, 4.0]), "b": np.array([2.0, 4.0, 8.0]), "c": np.ones(3)}
    with rejected(BLOCK_PARAM_INVALID, "y_component"):  # a and b are proportional, c constant
        run(LinearProjectionPlot, table=table)
    figure = figure_of(LinearProjectionPlot, {"n_vectors": 2}, spectra=INPUTS["spectra"])
    assert len(figure.series[-1]["names"]) == 2
    assert figure.encodings["n_variables"] == P


# ---- plot.combine ---------------------------------------------------------------------


def scatter_and_line() -> list[FigureSpec]:
    table = INPUTS["table"]
    return [
        figure_of(ScatterPlot, {"color_by": "kind", "title": "S"}, table=table),
        figure_of(ScatterPlot, {"color_by": "kind", "y": "pc_1", "x": "pc_2"}, table=table),
        figure_of(LinePlot, {"x": "pc_1", "y": "pc_2"}, table=table),
    ]


def test_combine_grid_letters_axes_and_legend() -> None:
    figures = scatter_and_line()
    params = {"shared_x": True, "shared_y": True, "shared_legend": True}
    combined = run(CombinePlots, params, figures=figures)
    assert isinstance(combined, FigureSpec)
    assert combined.kind == "combined"
    assert combined.subplots == {"rows": 2, "cols": 2, "titles": ["S", "", ""]}
    assert [(s["panel"], s["letter"]) for s in combined.series] == [(0, "A"), (1, "B"), (2, "C")]
    both = np.r_[INPUTS["table"]["pc_1"], INPUTS["table"]["pc_2"]]
    close(combined.encodings["x_limits"], [both.min(), both.max()])
    close(combined.encodings["y_limits"], [both.min(), both.max()])
    assert combined.encodings["legend"] == ["x", "y"]
    doc = cast(Any, combined.to_dict())
    assert json.loads(json.dumps(doc, allow_nan=False)) == doc
    assert doc["series"][0]["figure"] == figures[0].to_dict()


def test_combine_from_saved_figures_and_error_bands() -> None:
    params = {"preset": "rmsecv_vs_lv", "error": "sd"}
    curve = figure_of(LinePlot, params, results=INPUTS["results"])
    saved = FigureSpec(**json.loads(json.dumps(curve.to_dict())))
    combined = run(CombinePlots, {"shared_y": True, "panel_letters": "lower"}, figures=[saved])
    close(combined.encodings["y_limits"], [0.35 - 0.4, 1.1])
    assert combined.series[0]["letter"] == "a"


def test_combine_layout_errors() -> None:
    figures = scatter_and_line()
    assert run(CombinePlots, {"rows": 1}, figures=figures).subplots["cols"] == 3
    with rejected(BLOCK_PARAM_INVALID, "rows"):
        run(CombinePlots, {"rows": 1, "cols": 2}, figures=figures)
    with rejected(BLOCK_INPUT_REQUIREMENT_MISSING):
        run(CombinePlots, figures=[])


def test_combine_refuses_axes_that_do_not_compare() -> None:
    nm = figure_of(SpectraPlot, spectra=INPUTS["spectra"])
    cm = figure_of(SpectraPlot, {"x_unit": "cm-1"}, spectra=INPUTS["spectra"])
    box = figure_of(BoxPlot, table=INPUTS["table"])
    with rejected(BLOCK_PARAM_INVALID, "shared_x"):
        run(CombinePlots, {"shared_x": True}, figures=[nm, cm])
    with rejected(BLOCK_PARAM_INVALID, "shared_x"):
        run(CombinePlots, {"shared_x": True}, figures=[box, box])


def test_letters_go_past_z() -> None:
    assert [letter(i) for i in (0, 25, 26, 27, 52)] == ["A", "Z", "AA", "AB", "BA"]
