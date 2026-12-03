# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_preview.py
"""Preview builders (DATA_MODEL.md §2.8 ``…/preview``, T4.04): decimation, density raster,
row picking and table cut."""
# pyarrow has no type information (see vibechem_engine/api/arrow.py).
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false

from __future__ import annotations

import json
from typing import Any

import numpy as np
import pyarrow as pa
import pytest
from fastapi.exceptions import RequestValidationError
from hypothesis import given
from hypothesis import strategies as st

from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.testing import assert_close
from vibechem_engine.api.preview import (
    DENSITY_BINS,
    MAX_TABLE_ROWS,
    decimate_minmax,
    density,
    pick_rows,
    spectra,
    table,
)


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
