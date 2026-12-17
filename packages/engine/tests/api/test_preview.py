# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_preview.py
"""Preview builders (DATA_MODEL.md §2.8 ``…/preview``, T4.04): decimation, density raster,
row picking and table cut."""
# pyarrow has no type information (see vibechem_engine/api/arrow.py).
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, cast

import numpy as np
import pyarrow as pa
import pytest
from fastapi.exceptions import RequestValidationError
from hypothesis import given
from hypothesis import strategies as st

from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.testing import assert_close
from vibechem_engine.api.arrow import ARROW_STREAM
from vibechem_engine.api.preview import (
    DENSITY_BINS,
    MAX_TABLE_ROWS,
    decimate_minmax,
    density,
    pick_rows,
    roc,
    scatter,
    spectra,
    table,
)
from vibechem_engine.runners import PipelineRun

from . import test_results, test_runs
from .test_datasets import CSV, Project, check_error
from .test_pipelines import Pipelines, _set, edges, node  # pyright: ignore[reportPrivateUsage]
from .test_results import get, key_of, ran, read_summary


def read(content: bytes) -> Any:
    return pa.ipc.open_stream(content).read_all()


def dataset(n: int, p: int, seed: int = 0) -> SpectralDataset:
    rng = np.random.default_rng(seed)
    return SpectralDataset(
        rng.normal(size=(n, p)),
        Axis(np.linspace(1000.0, 2000.0, p), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        y=np.arange(n, dtype=np.float64)[:, None],
        y_columns=["octane"],
        y_units=["octane number"],
        classes=["a" if i % 2 else "b" for i in range(n)],
        class_column="grade",
    )


# --- decimation ------------------------------------------------------------------------


def test_decimate_is_a_no_op_when_points_fit() -> None:
    x = np.arange(10.0)
    y = np.arange(20.0).reshape(2, 10)
    x_out, y_out = decimate_minmax(x, y, width=10)
    assert x_out is x
    assert y_out is y


def test_decimate_keeps_extrema_in_order_of_occurrence() -> None:
    x = np.arange(8.0)
    y = np.array([[0.0, 5.0, 1.0, 2.0, 9.0, -3.0, 4.0, 4.0]])
    x_out, y_out = decimate_minmax(x, y, width=4)  # 2 buckets of 4 points
    assert x_out.tolist() == [0.0, 3.0, 4.0, 7.0]
    assert y_out.tolist() == [[0.0, 5.0, 9.0, -3.0]]


@given(st.integers(2, 600), st.integers(64, 300), st.integers(0, 2**32 - 1))
def test_decimation_keeps_every_min_and_max_per_bin(n_points: int, width: int, seed: int) -> None:
    """Property (TASKS.md T4.04): the bins tile the axis and each bin's output pair is
    exactly the bin's minimum and maximum. With ``x`` = point index the bin of a pair is
    read back from its two ``x`` values, independently of how the code picks bin edges."""
    y = np.random.default_rng(seed).normal(size=(3, n_points))
    x = np.arange(float(n_points))
    x_out, y_out = decimate_minmax(x, y, width)
    if n_points <= width:
        assert_close(y_out, y, rtol=0, atol=0)
        return
    assert x_out.size == 2 * (width // 2)
    first, last = x_out[0::2].astype(int), x_out[1::2].astype(int)
    assert first[0] == 0
    assert last[-1] == n_points - 1
    assert np.all(first[1:] == last[:-1] + 1)  # contiguous, no point left out
    for k, (a, b) in enumerate(zip(first, last, strict=True)):
        pair = y_out[:, 2 * k : 2 * k + 2]
        assert_close(pair.min(axis=1), y[:, a : b + 1].min(axis=1), rtol=0, atol=0)
        assert_close(pair.max(axis=1), y[:, a : b + 1].max(axis=1), rtol=0, atol=0)


# --- density ---------------------------------------------------------------------------


def test_density_counts_match_numpy_histogram2d() -> None:
    """Independent reference: numpy.histogram2d over (pixel column, value)."""
    rng = np.random.default_rng(7)
    n, points, width = 40, 300, 120
    y = rng.normal(size=(n, points))
    x = np.linspace(4000.0, 10000.0, points)
    got = read(density(x, y, width))
    counts = np.stack(got.column("density").to_numpy(zero_copy_only=False)).astype(int)
    col = np.broadcast_to((np.arange(points) * width) // points, (n, points)).ravel()
    expected, _, _ = np.histogram2d(
        col, y.ravel(), bins=[width, DENSITY_BINS], range=[[0, width], [y.min(), y.max()]]
    )
    assert counts.shape == (width, DENSITY_BINS)
    assert (counts == expected).all()
    meta = {k.decode(): v.decode() for k, v in got.schema.metadata.items()}
    assert meta == {
        "y_min": repr(float(y.min())),
        "y_max": repr(float(y.max())),
        "n_spectra": str(n),
    }
    # Curves: per-column averages of x, mean and mean ± SD (float32 transport).
    per = np.bincount(col[:points], minlength=width)
    mean = np.bincount(col[:points], weights=y.mean(axis=0)) / per
    assert_close(got.column("mean").to_numpy(), mean, rtol=1e-5, atol=1e-6)
    assert got.column_names == ["x", "mean", "sd_lo", "sd_hi", "density"]


def test_density_skips_non_finite_values_and_has_at_most_points_columns() -> None:
    y = np.ones((3, 10))
    y[0, 0] = np.nan
    got = read(density(np.arange(10.0), y, width=64))
    counts = np.stack(got.column("density").to_numpy(zero_copy_only=False)).astype(int)
    assert counts.shape == (10, DENSITY_BINS)  # one row per point when points < width
    assert counts.sum() == 29
    # The NaN is left out of mean and SD instead of blanking its column (regression).
    assert got.column("mean").to_pylist()[0] == 1.0
    assert got.column("sd_hi").to_pylist()[0] == 1.0


def test_density_without_finite_values_or_with_a_tiny_range() -> None:
    nothing = read(density(np.arange(200.0), np.full((3, 200), np.nan), width=64))
    assert nothing.schema.metadata[b"y_min"] == b"nan"
    assert np.stack(nothing.column("density").to_numpy(zero_copy_only=False)).sum() == 0
    tiny = np.array([[0.0] * 200, [5e-324] * 200])  # 256 / range overflows (regression)
    counts = read(density(np.arange(200.0), tiny, width=64)).column("density")
    assert np.stack(counts.to_numpy(zero_copy_only=False)).sum() == 400


def test_decimation_ignores_nan_next_to_a_peak() -> None:
    y = np.zeros((1, 200))
    y[0, 1], y[0, 2] = np.nan, 99.0
    _, y_out = decimate_minmax(np.arange(200.0), y, width=64)
    assert y_out[0, :2].tolist() == [0.0, 99.0]


# --- spectra view ----------------------------------------------------------------------


def test_lines_name_spectra_by_row_and_carry_colors() -> None:
    value = dataset(6, 50)
    content, mode = spectra(value, width=1200, rows="1,4-5,4", max_lines=500,
                            color_by="grade", x_range=None)  # fmt: skip
    got = read(content)
    assert mode == "lines"
    assert got.column_names == ["x", "y_1", "y_4", "y_5"]
    assert_close(got.column("y_4").to_numpy(), value.X[4], rtol=1e-6, atol=1e-6)
    assert json.loads(got.schema.metadata[b"color"]) == ["a", "b", "a"]


def test_lines_over_max_lines_become_density_and_x_range_cuts_the_axis() -> None:
    value = dataset(30, 200)
    content, mode = spectra(value, width=64, rows=None, max_lines=10, color_by=None,
                            x_range="1200,1500")  # fmt: skip
    got = read(content)
    assert mode == "density"
    assert got.schema.metadata[b"n_spectra"] == b"30"
    x = got.column("x").to_numpy()
    assert x.min() >= 1200
    assert x.max() <= 1500


@pytest.mark.parametrize(
    ("kwargs", "location"),
    [
        ({"rows": "0-99"}, "rows"),
        ({"rows": "a"}, "rows"),
        ({"rows": "-1"}, "rows"),
        ({"x_range": "1"}, "x_range"),
        ({"x_range": "3000,4000"}, "x_range"),
        ({"color_by": "nope"}, "color_by"),
        ({"color_by": "nope", "max_lines": 1}, "color_by"),  # checked in density mode too
    ],
)
def test_spectra_refusals(kwargs: dict[str, Any], location: str) -> None:
    args: dict[str, Any] = {"width": 64, "rows": None, "max_lines": 500, "color_by": None,
                            "x_range": None, **kwargs}  # fmt: skip
    with pytest.raises(RequestValidationError) as caught:
        spectra(dataset(5, 20), **args)
    assert caught.value.errors()[0]["loc"] == ("query", location)


# --- table view ------------------------------------------------------------------------


def test_pick_rows_sorted_and_unique() -> None:
    assert pick_rows("5,0-2,1", 6).tolist() == [0, 1, 2, 5]
    assert pick_rows(None, 3).tolist() == [0, 1, 2]


def test_table_is_cut_to_max_rows() -> None:
    n = MAX_TABLE_ROWS + 5
    got = read(table([("a", np.arange(n)), ("b", np.arange(n) * 2.0)], None))
    assert got.num_rows == MAX_TABLE_ROWS
    assert got.schema.metadata[b"n_rows"] == str(n).encode()
    assert read(table([("a", np.arange(n))], "3,7")).column("a").to_pylist() == [3, 7]


# --- ROC curves and diagnostic scatter ----------------------------------------------


def classification_result() -> Results:
    # 3-class example: one-hot scores of pred; one-vs-rest AUC by pair counting
    # a: 11/15, b: 8/12, c: 11/15 (as in core metrics test).
    truth = np.array(["a", "a", "a", "b", "b", "c", "c", "c"])
    pred = np.array(["a", "a", "b", "b", "c", "c", "c", "a"])
    classes = ["a", "b", "c"]
    scores = (pred[:, None] == np.array(classes)[None, :]).astype(float)
    return Results(
        kind="cv",
        metrics={},
        predictions={
            "row_index": np.arange(8),
            "class_true": truth,
            "class_pred": pred,
            **{f"score_{c}": scores[:, g] for g, c in enumerate(classes)},
        },
    )


def test_roc_preview_concatenates_curves_and_reports_auc_metadata() -> None:
    got = read(roc(classification_result()))
    assert got.column_names == ["class", "fpr", "tpr"]
    assert got.schema.field("class").type == pa.string()
    assert got.schema.field("fpr").type == pa.float64()
    assert got.schema.field("tpr").type == pa.float64()
    meta = {k.decode(): v.decode() for k, v in got.schema.metadata.items()}
    assert json.loads(meta["auc"]) == pytest.approx({"a": 11 / 15, "b": 8 / 12, "c": 11 / 15})
    classes = got.column("class").to_pylist()
    assert classes == sorted(classes, key=["a", "b", "c"].index)  # concatenated in class order
    assert classes[0] == "a"
    assert classes[-1] == "c"
    fpr, tpr = got.column("fpr").to_numpy(), got.column("tpr").to_numpy()
    for c in ("a", "b", "c"):
        mine = np.array(classes) == c
        assert fpr[mine][0] == 0.0
        assert tpr[mine][0] == 0.0
        assert fpr[mine][-1] == 1.0
        assert tpr[mine][-1] == 1.0


def test_scatter_appends_diagnostic_columns_only_when_present() -> None:
    n = 4
    base = {
        "row_index": np.arange(n),
        "sample_id": np.array([f"s{i}" for i in range(n)], dtype=np.str_),
        "fold": np.zeros(n, dtype=np.int64),
        "repeat": np.zeros(n, dtype=np.int64),
        "y_true_y0": np.array([1.0, 2.0, 3.0, 4.0]),
        "y_pred_y0": np.array([1.5, 2.0, 2.5, 4.0]),
    }
    plain = read(scatter(Results(kind="cv", metrics={}, predictions=base)))
    assert plain.column_names == ["row_index", "sample_id", "fold", "repeat", "y_true_y0",
                                  "y_pred_y0", "residual_y0"]  # fmt: skip
    diag_values = {
        "t2": np.array([0.1, 0.2, 0.3, 0.4]),
        "q": np.array([1.0, 2.0, 3.0, 4.0]),
        "leverage": np.array([0.25, 0.3, 0.35, 0.4]),
        "dmodx": np.array([0.5, 0.6, 0.7, 0.8]),
    }
    got = read(scatter(Results(kind="cv", metrics={}, predictions={**base, **diag_values})))
    assert got.column_names == ["row_index", "sample_id", "fold", "repeat", "y_true_y0",
                                "y_pred_y0", "residual_y0", "t2", "q", "leverage", "dmodx"]  # fmt: skip
    for name, values in diag_values.items():
        assert got.schema.field(name).type == pa.float64()
        assert got.column(name).to_pylist() == values.tolist()


def test_roc_preview_refuses_regression_results() -> None:
    value = Results(
        kind="cv",
        metrics={},
        predictions={"y_true_y0": np.arange(3.0), "y_pred_y0": np.arange(3.0)},
    )
    with pytest.raises(RequestValidationError) as caught:
        roc(value)
    assert caught.value.errors()[0]["loc"] == ("query", "view")


# --- route -----------------------------------------------------------------------------

executor, project, pipeline = test_runs.executor, test_runs.project, test_runs.pipeline  # fixtures
produced = test_results.produced  # fixture


def preview_of(project: Project, key: str, mode: str, **params: Any) -> Any:
    response = get(project, f"results/{key}/preview", **params)
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == ARROW_STREAM
    assert response.headers["x-vibechem-preview-mode"] == mode
    return read(response.content)


def test_previews_per_port_type_match_the_runs_outputs(
    project: Project, pipeline: dict[str, Any], produced: list[PipelineRun]
) -> None:
    ran(project, pipeline)
    run = produced[0]
    snv = run.output("nd_snv", "spectra")
    assert isinstance(snv, SpectralDataset)
    key = key_of(project, pipeline, "nd_snv", "spectra")
    # Spectra: lines (60 spectra ≤ 500, 401 points ≤ 1200: no decimation), float32 transport.
    lines = preview_of(project, key, "lines")
    assert lines.column_names == ["x", *(f"y_{i}" for i in range(60))]
    y = np.stack([lines.column(f"y_{i}").to_numpy() for i in range(60)])
    assert_close(y, snv.X, rtol=1e-6, atol=1e-6)
    assert preview_of(project, key, "density", max_lines=10).num_rows == 401
    # Table view of spectra: the /data columns of the picked rows.
    picked = preview_of(project, key, "table", view="table", rows="2-3")
    assert picked.column("row_index").to_pylist() == snv.row_index[2:4].tolist()
    # Table: the predictions table.
    predictions = preview_of(project, key_of(project, pipeline, "nd_pls", "predictions"), "table")
    table_value = run.output("nd_pls", "predictions")
    assert isinstance(table_value, dict)
    assert predictions.column_names == list(cast(dict[str, Any], table_value))
    # Results: its metrics.
    cv = run.output("nd_cv", "results")
    assert isinstance(cv, Results)
    metrics = preview_of(project, key_of(project, pipeline, "nd_cv", "results"), "table")
    assert metrics.column("metric").to_pylist() == list(cv.metrics)
    assert_close(metrics.column("value").to_numpy(), np.array(list(cv.metrics.values())),
                 rtol=0, atol=0)  # fmt: skip


def residuals_of(found: Any, name: str) -> Any:
    measured, predicted, residual = (
        found.column(f"{kind}_{name}").to_numpy() for kind in ("y_true", "y_pred", "residual")
    )
    assert np.array_equal(residual, predicted - measured)  # METHODS.md §8: e = ŷ - y
    return residual


def test_scatter_of_a_regression_result_gives_predictions_and_residuals(
    project: Project, pipeline: dict[str, Any], produced: list[PipelineRun]
) -> None:
    ran(project, pipeline)
    cv = produced[0].output("nd_cv", "results")
    assert isinstance(cv, Results)
    assert cv.predictions is not None
    key = key_of(project, pipeline, "nd_cv", "results")
    found = preview_of(project, key, "scatter", view="scatter")
    assert found.column_names == ["row_index", "sample_id", "fold", "repeat", "y_true_octane",
                                  "y_pred_octane", "residual_octane", "t2", "q", "leverage",
                                  "dmodx"]  # fmt: skip
    assert json.loads(found.schema.metadata[b"y_columns"]) == ["octane"]
    assert found.column("sample_id").to_pylist() == cv.predictions["sample_id"].tolist()
    assert np.array_equal(found.column("y_pred_octane").to_numpy(), cv.predictions["y_pred_octane"])
    for name in ("t2", "q", "leverage", "dmodx"):
        assert found.schema.field(name).type == pa.float64()
        assert np.array_equal(found.column(name).to_numpy(), cv.predictions[name])
    # One repeat, pooled aggregation: the RMSE of what is sent is the reported RMSECV.
    rmse = np.sqrt(np.mean(residuals_of(found, "octane") ** 2))
    content = read_summary(project, key)["content"]
    assert_close(rmse, content["metrics"]["rmsecv"], rtol=1e-12, atol=0)
    assert content["per_column"] is None  # PLS1: the metrics are the column's


def test_pls2_gets_metrics_per_column(project: Project, tmp_path: Path) -> None:
    # The gasoline CSV with a second Y column that is not a multiple of the first.
    header, *lines = CSV.read_text(encoding="utf-8").splitlines()
    rows = [line.split(",", 2) for line in lines]
    two = [f"{s},{y},{(float(y) - 85) ** 2 + i % 3:.4f},{x}" for i, (s, y, x) in enumerate(rows)]
    path = tmp_path / "two.csv"
    text = "\n".join([header.replace("octane,", "octane,other,"), *two])
    path.write_text(text, encoding="utf-8")
    imported = project.import_csv(path, y=["octane", "other"])
    assert imported.status_code == 201, imported.text
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": imported.json()["dataset_id"]}),
        node("nd_kfold", "validate.kfold", {"k": 4}),
        node("nd_pls", "model.pls", {"n_components": 3}),
        node("nd_cv", "validate.cv"),
    ]
    wires = edges("src.spectra -> kfold.spectra", "src.spectra -> pls.spectra",
                  "pls.model -> cv.model", "kfold.folds -> cv.folds")  # fmt: skip
    pipelines = Pipelines(project)
    pipeline_id = _set(pipelines, nodes, wires)
    doc = project.client.get(f"{pipelines.url}/{pipeline_id}", headers=project.auth).json()
    ran(project, doc)

    key = key_of(project, doc, "nd_cv", "results")
    per_column = read_summary(project, key)["content"]["per_column"]
    assert list(per_column) == ["octane", "other"]
    found = preview_of(project, key, "scatter", view="scatter")
    for name, metrics in per_column.items():
        rmse = np.sqrt(np.mean(residuals_of(found, name) ** 2))
        assert_close(rmse, metrics["rmsecv"], rtol=1e-12, atol=0)
        assert_close(np.mean(residuals_of(found, name)), metrics["bias_cv"], rtol=0, atol=1e-12)


def test_curve_and_confusion_of_a_classification_cv_result(
    project: Project, tmp_path: Path, produced: list[PipelineRun]
) -> None:
    header, *lines = CSV.read_text(encoding="utf-8").splitlines()
    header = header.replace("sample,octane", "sample,grade,octane", 1)
    rows = []
    for i, line in enumerate(lines):
        sample, octane, rest = line.split(",", 2)
        rows.append(f"{sample},{'a' if i % 2 else 'b'},{octane},{rest}")
    path = tmp_path / "classes.csv"
    path.write_text("\n".join([header, *rows]), encoding="utf-8")
    imported = project.import_csv(path, y=["octane"], metadata=[], class_label="grade")
    assert imported.status_code == 201, imported.text
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": imported.json()["dataset_id"]}),
        node("nd_kfold", "validate.kfold", {"k": 4}),
        node("nd_plsda", "model.plsda", {"n_components": 3}),
        node("nd_cv", "validate.cv"),
    ]
    wires = edges("src.spectra -> kfold.spectra", "src.spectra -> plsda.spectra",
                  "plsda.model -> cv.model", "kfold.folds -> cv.folds")  # fmt: skip
    pipelines = Pipelines(project)
    pipeline_id = _set(pipelines, nodes, wires)
    doc = project.client.get(f"{pipelines.url}/{pipeline_id}", headers=project.auth).json()
    ran(project, doc)
    key = key_of(project, doc, "nd_cv", "results")
    result = produced[0].output("nd_cv", "results")
    assert isinstance(result, Results)
    assert result.predictions is not None
    confusion = read_summary(project, key)["content"]["confusion"]
    assert confusion["classes"] == ["a", "b"]
    matrix = confusion["matrix"]
    assert len(matrix) == 2
    assert all(len(row) == 2 for row in matrix)
    assert np.sum(matrix) == 60
    got = preview_of(project, key, "curve", view="curve")
    assert got.column_names == ["class", "fpr", "tpr"]
    meta = {k.decode(): v.decode() for k, v in got.schema.metadata.items()}
    assert list(json.loads(meta["auc"])) == ["a", "b"]
    assert set(got.column("class").to_pylist()) <= {"a", "b"}


def test_preview_refusals(project: Project, pipeline: dict[str, Any]) -> None:
    ran(project, pipeline)
    spectra_key = key_of(project, pipeline, "nd_snv", "spectra")
    model = key_of(project, pipeline, "nd_pls", "model")
    body = check_error(get(project, f"results/{model}/preview"), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "query.view"
    check_error(
        get(project, f"results/{spectra_key}/preview", view="image"), 422, "REQUEST_INVALID"
    )
    check_error(get(project, f"results/{spectra_key}/preview", width=63), 422, "REQUEST_INVALID")
    check_error(get(project, f"results/{spectra_key}/preview", max_lines=0), 422, "REQUEST_INVALID")
    check_error(get(project, f"results/{spectra_key}/preview", rows="999"), 422, "REQUEST_INVALID")
    check_error(get(project, "results/res_unknown/preview"), 404, "RESULT_NOT_FOUND")
    # scatter is for regression results only
    check_error(
        get(project, f"results/{spectra_key}/preview", view="scatter"), 422, "REQUEST_INVALID"
    )
    # curve is for classification results only (this result is a regression CV)
    cv_key = key_of(project, pipeline, "nd_cv", "results")
    body = check_error(
        get(project, f"results/{cv_key}/preview", view="curve"), 422, "REQUEST_INVALID"
    )
    assert body["params"]["errors"][0]["location"] == "query.view"
    body = check_error(
        get(project, f"results/{spectra_key}/preview", view="curve"), 422, "REQUEST_INVALID"
    )
    assert body["params"]["errors"][0]["location"] == "query.view"


@pytest.mark.slow
def test_a_2000_by_2000_spectra_preview_takes_under_300_ms(
    project: Project, tmp_path: Path
) -> None:
    """ARCHITECTURE.md §1.2 on the laptop: the server side of the preview (load the result,
    build the density raster, encode Arrow) in the TestClient, best of 5 after a warm-up."""
    n, points = 2000, 2000
    rng = np.random.default_rng(20261203)
    csv = tmp_path / "big.csv"
    axis = np.linspace(4000.0, 10000.0, points)
    header = ",".join(["sample", "octane", *(f"{v:.3f}" for v in axis)])
    data = np.column_stack([np.arange(n), rng.uniform(80, 95, n), rng.normal(size=(n, points))])
    np.savetxt(csv, data, delimiter=",", header=header, comments="", fmt="%.6g")
    dataset_id = project.import_csv(csv).json()["dataset_id"]
    doc_id = _set(
        Pipelines(project), [node("nd_src", "data.dataset", {"dataset_id": dataset_id})], []
    )
    doc = project.client.get(f"{project.url}/pipelines/{doc_id}", headers=project.auth).json()
    ran(project, doc)
    key = key_of(project, doc, "nd_src", "spectra")
    times = []
    for _ in range(6):
        t0 = time.perf_counter()
        preview_of(project, key, "density")
        times.append(time.perf_counter() - t0)
    assert min(times[1:]) < 0.3, times
