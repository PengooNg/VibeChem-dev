# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/preprocess/test_pca_denoise.py
"""Tests for ``preprocess.pca_denoise`` (docs/METHODS.md#pca_denoise)."""

from __future__ import annotations

from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_AXIS_MISMATCH,
    State,
    load_state,
    parse_params,
    save_state,
)
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_SPECTRA
from vibechem_core.blocks.preprocess.pca_denoise import (
    PCADenoise,
    PCADenoiseFixed,
    PCADenoiseParams,
)
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError


def make_dataset(
    X: np.typing.ArrayLike,
    *,
    axis: np.typing.ArrayLike | None = None,
    signal_unit: str = "absorbance",
) -> SpectralDataset:
    x = np.atleast_2d(np.asarray(X, dtype=np.float64))
    n, p = int(x.shape[0]), int(x.shape[1])
    if axis is None:
        axis = np.linspace(1000.0, 2000.0, p)
    return SpectralDataset(
        x,
        Axis(np.asarray(axis, dtype=np.float64), "nm"),
        signal_unit=signal_unit,
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
    )


def test_metadata() -> None:
    meta = PCADenoise.metadata()
    assert meta.block_id == "preprocess.pca_denoise"
    assert meta.fitted is True
    detail = meta.to_detail_dict()
    params = cast(list[dict[str, Any]], detail["params"])
    assert len(params) == 2  # n_components, svd_solver
    assert params[0]["param_id"] == "n_components"
    assert params[0]["min"] == 1
    assert params[1]["param_id"] == "svd_solver"
    assert set(params[1]["choices"]) == {"full", "randomized", "arpack"}


def test_pca_denoise_reconstruction() -> None:
    # Create data with known low-rank structure + noise
    rng = np.random.default_rng(42)
    n, p = 50, 30
    # True signal: rank 3
    U = rng.normal(size=(n, 3))
    V = rng.normal(size=(3, p))
    clean = U @ V
    # Add noise
    noisy = clean + rng.normal(scale=0.1, size=(n, p))

    ds = make_dataset(noisy)
    params = parse_params(PCADenoiseParams, {"n_components": 3})
    state = PCADenoise().fit(ds, params)
    out = PCADenoise().apply(ds, params, state)

    # Reconstruction should be closer to clean than noisy
    mse_noisy = np.mean((noisy - clean) ** 2)
    mse_recon = np.mean((out.X - clean) ** 2)
    assert mse_recon < mse_noisy * 0.5  # At least 50% noise reduction


def test_pca_denoise_more_components_better_reconstruction() -> None:
    rng = np.random.default_rng(123)
    n, p = 30, 20
    U = rng.normal(size=(n, 5))
    V = rng.normal(size=(5, p))
    clean = U @ V
    noisy = clean + rng.normal(scale=0.2, size=(n, p))

    ds = make_dataset(noisy)

    # 1 component
    state1 = PCADenoise().fit(ds, parse_params(PCADenoiseParams, {"n_components": 1}))
    out1 = PCADenoise().apply(ds, parse_params(PCADenoiseParams, {"n_components": 1}), state1)
    mse1 = np.mean((out1.X - clean) ** 2)

    # 3 components
    state3 = PCADenoise().fit(ds, parse_params(PCADenoiseParams, {"n_components": 3}))
    out3 = PCADenoise().apply(ds, parse_params(PCADenoiseParams, {"n_components": 3}), state3)
    mse3 = np.mean((out3.X - clean) ** 2)

    # 5 components (true rank)
    state5 = PCADenoise().fit(ds, parse_params(PCADenoiseParams, {"n_components": 5}))
    out5 = PCADenoise().apply(ds, parse_params(PCADenoiseParams, {"n_components": 5}), state5)
    mse5 = np.mean((out5.X - clean) ** 2)

    # More components should give better reconstruction (up to true rank)
    assert mse3 < mse1
    assert mse5 <= mse3 + 0.01  # Allow small numerical difference


def test_pca_denoise_apply_uses_fitted_pca() -> None:
    rng = np.random.default_rng(456)
    n, p = 20, 15
    U = rng.normal(size=(n, 3))
    V = rng.normal(size=(3, p))
    clean = U @ V
    noisy = clean + rng.normal(scale=0.1, size=(n, p))

    ds_train = make_dataset(noisy)
    params = parse_params(PCADenoiseParams, {"n_components": 3})
    state = PCADenoise().fit(ds_train, params)

    # New data with same structure but different noise
    U2 = rng.normal(size=(10, 3))
    clean2 = U2 @ V
    noisy2 = clean2 + rng.normal(scale=0.1, size=(10, p))
    ds_test = make_dataset(noisy2)

    out = PCADenoise().apply(ds_test, params, state)

    # Should use the fitted components from training
    mse = np.mean((out.X - clean2) ** 2)
    mse_noisy = np.mean((noisy2 - clean2) ** 2)
    assert mse < mse_noisy * 0.5


def test_pca_denoise_n_components_capped() -> None:
    # n_components > n-1 should be capped
    rng = np.random.default_rng(789)
    X = rng.normal(size=(5, 20))  # n=5, so max n_components = 4
    ds = make_dataset(X)
    params = parse_params(PCADenoiseParams, {"n_components": 10})
    state = PCADenoise().fit(ds, params)
    assert state.values["n_components"] == 4  # min(10, 5-1, 20-1) = 4


def test_pca_denoise_constant_spectrum_rejected() -> None:
    # Constant spectra have zero variance -> PCA fails
    X = np.tile([1.0, 2.0, 3.0], (10, 1))
    ds = make_dataset(X)
    params = parse_params(PCADenoiseParams, {"n_components": 2})
    with pytest.raises(BlockInputError) as info:
        PCADenoise().fit(ds, params)
    assert info.value.code == BLOCK_CONSTANT_SPECTRA


def test_pca_denoise_state_save_load(tmp_path: Path) -> None:
    rng = np.random.default_rng(999)
    n, p = 20, 15
    U = rng.normal(size=(n, 3))
    V = rng.normal(size=(3, p))
    clean = U @ V
    noisy = clean + rng.normal(scale=0.1, size=(n, p))

    ds = make_dataset(noisy)
    params = parse_params(PCADenoiseParams, {"n_components": 3})
    state = PCADenoise().fit(ds, params)
    save_state(state, tmp_path / "pca_denoise")
    loaded: State = load_state(tmp_path / "pca_denoise")

    out = PCADenoise().apply(ds, params, loaded)
    mse = np.mean((out.X - clean) ** 2)
    mse_noisy = np.mean((noisy - clean) ** 2)
    assert mse < mse_noisy * 0.5


def test_pca_denoise_axis_mismatch_rejected() -> None:
    rng = np.random.default_rng(111)
    X = rng.normal(size=(10, 10))
    ds_train = make_dataset(X, axis=np.linspace(1000, 2000, 10))
    ds_test = make_dataset(X, axis=np.linspace(1000, 1500, 10))  # Different axis
    params = parse_params(PCADenoiseParams, {"n_components": 3})
    state = PCADenoise().fit(ds_train, params)
    with pytest.raises(BlockInputError) as info:
        PCADenoise().apply(ds_test, params, state)
    assert info.value.code == BLOCK_INPUT_AXIS_MISMATCH


def test_pca_denoise_svd_solver_choices() -> None:
    rng = np.random.default_rng(222)
    X = rng.normal(size=(20, 15))
    ds = make_dataset(X)
    for solver in ("full", "randomized", "arpack"):
        params = parse_params(PCADenoiseParams, {"n_components": 3, "svd_solver": solver})
        state = PCADenoise().fit(ds, params)
        assert state.values["svd_solver"] == solver


def test_pca_denoise_fixed_alias() -> None:
    meta = PCADenoiseFixed.metadata()
    assert meta.block_id == "preprocess.pca_denoise_fixed"
    assert meta.icon == "glyph-pca-denoise-fixed"


def test_invalid_n_components_rejected() -> None:
    with pytest.raises(ParamError) as info:
        parse_params(PCADenoiseParams, {"n_components": 0})
    assert info.value.code == "BLOCK_PARAM_INVALID"
    assert info.value.params["reason"] == "below_min"


def test_invalid_svd_solver_rejected() -> None:
    with pytest.raises(ParamError) as info:
        parse_params(PCADenoiseParams, {"svd_solver": "invalid"})
    assert info.value.code == "BLOCK_PARAM_INVALID"
    assert info.value.params["reason"] == "not_a_choice"
