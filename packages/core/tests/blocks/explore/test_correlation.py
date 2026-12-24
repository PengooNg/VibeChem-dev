# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/explore/test_correlation.py
"""Tests for ``explore.correlation`` (docs/METHODS.md#correlation)."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    parse_params,
)
from vibechem_core.blocks.explore.correlation import Correlation, CorrelationParams
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning
from vibechem_core.testing import assert_close, assert_reference


def make_dataset(
    X: Any,
    *,
    y: Any | None = None,
    y_columns: tuple[str, ...] = (),
    sample_ids: list[str] | None = None,
    axis: Any | None = None,
) -> SpectralDataset:
    arr = np.asarray(X, dtype=np.float64)
    n, p = int(arr.shape[0]), int(arr.shape[1])
    y_arr = None if y is None else np.asarray(y, dtype=np.float64)
    if y_arr is not None and y_arr.ndim == 1:
        y_arr = y_arr[:, None]
    cols = y_columns or (tuple(f"y{i}" for i in range(y_arr.shape[1])) if y_arr is not None else ())
    ax = np.arange(100.0, 100.0 + p) if axis is None else np.asarray(axis, dtype=np.float64)
    return SpectralDataset(
        arr,
        Axis(ax, "nm"),
        signal_unit="absorbance",
        sample_ids=sample_ids or [f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        y=y_arr,
        y_columns=cols,
        y_units=tuple("u" for _ in cols),
    )


def test_pearson_spectrum_matches_hand_calculation() -> None:
    # y = [1, 2, 3, 4], yc = [-1.5, -0.5, 0.5, 1.5], ||yc|| = sqrt(5).
    # col0: linear + -> r = +1; col1: linear - -> r = -1;
    # col2: [1,2,1,2] -> xc = [-0.5,0.5,-0.5,0.5], dot=1.0, ||xc||=1.0 -> r = 1/sqrt(5);
    # col3: constant -> NaN.
    X = [
        [2.0, 10.0, 1.0, 5.0],
        [4.0, 7.0, 2.0, 5.0],
        [6.0, 4.0, 1.0, 5.0],
        [8.0, 1.0, 2.0, 5.0],
    ]
    ds = make_dataset(X, y=[1.0, 2.0, 3.0, 4.0], y_columns=("conc",))
    with pytest.warns(VibeChemWarning, match="BLOCK_CONSTANT_COLUMNS"):
        out = Correlation().apply(ds, parse_params(CorrelationParams, {"mode": "spectrum"}))

    r = out["r_conc"]
    expected_mid = 1.0 / math.sqrt(5.0)
    assert_close(r[:3], [1.0, -1.0, expected_mid], rtol=1e-10, atol=1e-12)
    assert np.isnan(r[3])
    assert_reference(
        method="Pearson correlation spectrum",
        dataset="hand calculation, 4 samples x 4 wavelengths",
        actual=float(r[2]),
        expected=expected_mid,
        rtol=1e-10,
        atol=1e-12,
        source="hand-calculated Pearson r = 1/sqrt(5), METHODS.md#correlation",
    )


def test_spearman_spectrum_matches_hand_ranks_and_supports_multi_y() -> None:
    # y0 = [1,2,3,4], col0 = [1,4,9,100] (monotone -> rho = 1.0),
    # col1 = [10,30,20,40] (ranks [1,3,2,4], sum d^2 = 2 -> rho = 1 - 12/60 = 0.8).
    X = [[1.0, 10.0], [4.0, 30.0], [9.0, 20.0], [100.0, 40.0]]
    y = [[1.0, 4.0], [2.0, 3.0], [3.0, 2.0], [4.0, 1.0]]
    ds = make_dataset(X, y=y, y_columns=("a", "b"))
    out = Correlation().apply(
        ds, parse_params(CorrelationParams, {"mode": "spectrum", "method": "spearman"})
    )

    assert_close(out["r_a"], [1.0, 0.8], rtol=1e-10, atol=1e-12)
    assert_close(out["r_b"], [-1.0, -0.8], rtol=1e-10, atol=1e-12)
    assert_reference(
        method="Spearman correlation spectrum",
        dataset="hand calculation, 4-point rank permutation",
        actual=float(out["r_a"][1]),
        expected=0.8,
        rtol=1e-10,
        atol=1e-12,
        source="hand-calculated Spearman rho = 1 - 6*2/(4*15) = 0.8, METHODS.md#correlation",
    )


def test_sample_and_variable_correlation_matrices() -> None:
    # Samples: s0=[1,2,3,4], s1=[2,4,6,8] (r=+1 with s0), s2=[4,3,2,1] (r=-1), s3=[5,5,5,5] (NaN)
    X = [[1.0, 2.0, 3.0, 4.0], [2.0, 4.0, 6.0, 8.0], [4.0, 3.0, 2.0, 1.0], [5.0, 5.0, 5.0, 5.0]]
    ds = make_dataset(
        X, sample_ids=["row_index", "s1", "s2", "s3"], axis=[400.0, 500.0, 600.0, 700.0]
    )

    with pytest.warns(VibeChemWarning, match="BLOCK_CONSTANT_SPECTRA"):
        samp = Correlation().apply(ds, parse_params(CorrelationParams, {"mode": "samples"}))
    # Colliding sample_id "row_index" is disambiguated to "corr_row_index"
    assert "corr_row_index" in samp
    assert_close(samp["corr_row_index"][:3], [1.0, 1.0, -1.0], rtol=1e-10, atol=1e-12)
    assert np.isnan(samp["corr_row_index"][3])
    assert np.all(np.isnan(samp["s3"]))

    # Variables matrix on 3 non-constant samples
    ds3 = make_dataset([[1.0, 2.0], [2.0, 4.0], [3.0, 6.0]], axis=[1100.0, 1200.0])
    var_out = Correlation().apply(
        ds3, parse_params(CorrelationParams, {"mode": "variables", "method": "spearman"})
    )
    assert list(var_out) == ["wavelength", "1100.0", "1200.0"]
    assert_close(var_out["1100.0"], [1.0, 1.0], rtol=1e-10, atol=1e-12)
    assert_close(var_out["1200.0"], [1.0, 1.0], rtol=1e-10, atol=1e-12)


def test_correlation_errors() -> None:
    block = Correlation()
    # Missing Y in spectrum mode
    with pytest.raises(BlockInputError) as exc_y:
        block.apply(
            make_dataset([[1.0, 2.0], [3.0, 4.0]]),
            parse_params(CorrelationParams, {"mode": "spectrum"}),
        )
    assert exc_y.value.code == BLOCK_INPUT_REQUIREMENT_MISSING

    # Too few samples or variables
    with pytest.raises(ParamError) as exc_n:
        block.apply(
            make_dataset([[1.0, 2.0]], y=[1.0]),
            parse_params(CorrelationParams, {"mode": "spectrum"}),
        )
    assert exc_n.value.code == BLOCK_PARAM_INVALID

    with pytest.raises(ParamError) as exc_p:
        block.apply(
            make_dataset([[1.0], [2.0]]),
            parse_params(CorrelationParams, {"mode": "samples"}),
        )
    assert exc_p.value.code == BLOCK_PARAM_INVALID

    with pytest.raises(ParamError) as exc_vn:
        block.apply(
            make_dataset([[1.0, 2.0]]),
            parse_params(CorrelationParams, {"mode": "variables"}),
        )
    assert exc_vn.value.code == BLOCK_PARAM_INVALID

    # NaN in X or y
    with pytest.raises(BlockInputError) as exc_nan_x:
        block.apply(
            make_dataset([[1.0, np.nan], [2.0, 3.0]], y=[1.0, 2.0]),
            parse_params(CorrelationParams, {"mode": "spectrum"}),
        )
    assert exc_nan_x.value.code == BLOCK_MISSING_VALUES

    with pytest.raises(BlockInputError) as exc_nan_y:
        block.apply(
            make_dataset([[1.0, 2.0], [3.0, 4.0]], y=[1.0, np.nan]),
            parse_params(CorrelationParams, {"mode": "spectrum"}),
        )
    assert exc_nan_y.value.code == BLOCK_MISSING_VALUES
