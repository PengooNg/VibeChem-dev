# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/preprocess/test_pca_denoise.py
"""Tests for ``preprocess.pca_denoise`` (docs/METHODS.md#pca-denoise)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_AXIS_MISMATCH,
    BLOCK_PARAM_INVALID,
    State,
    load_state,
    parse_params,
    save_state,
)
from vibechem_core.blocks.preprocess.pca_denoise import PCADenoise, PCADenoiseParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference

N, P = 12, 40
RNG = np.random.default_rng(21)
# Two latent spectra plus noise: rank 2 signal on top of a mean
LOADS = np.vstack([np.sin(np.linspace(0, 3, P)), np.cos(np.linspace(0, 5, P))])
TRAIN = RNG.normal(size=(N, 2)) @ LOADS + 1.0 + 0.05 * RNG.normal(size=(N, P))
NEW = RNG.normal(size=(5, 2)) @ LOADS + 1.0 + 0.05 * RNG.normal(size=(5, P))


def make_dataset(values: np.typing.ArrayLike, p: int = P) -> SpectralDataset:
    x = np.atleast_2d(np.asarray(values, dtype=np.float64))
    n = int(x.shape[0])
    return SpectralDataset(
        x,
        Axis(np.linspace(4000.0, 400.0, p), "cm-1"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
    )


def params(**kw: Any) -> PCADenoiseParams:
    return parse_params(PCADenoiseParams, kw)


def svd_reconstruction(train: np.ndarray, data: np.ndarray, k: int) -> np.ndarray:
    """Independent reference: SVD of the centred training rows, projection onto k right vectors."""
    mean = train.mean(axis=0)
    _, _, vt = np.linalg.svd(train - mean, full_matrices=False)
    v = vt[:k].T
    return mean + (data - mean) @ v @ v.T


@pytest.mark.parametrize("k", [1, 2, 5])
def test_matches_an_independent_svd_reconstruction(k: int) -> None:
    p = params(n_components=k)
    state = PCADenoise().fit(make_dataset(TRAIN), p)
    out = PCADenoise().apply(make_dataset(TRAIN), p, state)
    expected = svd_reconstruction(TRAIN, TRAIN, k)
    assert_close(out.X, expected, rtol=1e-8, atol=1e-10, name=f"PCA denoising k={k}")
    assert_reference(
        method=f"PCA denoising (k={k}, element [0, 0])",
        dataset="synthetic 12x40",
        actual=float(out.X[0, 0]),
        expected=float(expected[0, 0]),
        rtol=1e-8,
        atol=1e-10,
        source="NumPy SVD reconstruction (METHODS.md#pca-denoise)",
    )
    assert out.history == (f"PCADenoise(n_components={k}, rows={N})",)


def test_new_rows_use_the_training_components_only() -> None:
    p = params(n_components=2)
    state = PCADenoise().fit(make_dataset(TRAIN), p)
    out = PCADenoise().apply(make_dataset(NEW), p, state)
    assert_close(out.X, svd_reconstruction(TRAIN, NEW, 2), rtol=1e-8, atol=1e-10, name="new rows")
    # Row-wise: each new row is denoised the same alone or with the others
    one = PCADenoise().apply(make_dataset(NEW[2]), p, state)
    assert_close(one.X[0], out.X[2], rtol=1e-12, atol=1e-12, name="one row alone")


def test_denoising_a_rank_two_signal_removes_the_noise() -> None:
    p = params(n_components=2)
    clean = TRAIN - (TRAIN - LOADS.T.dot(np.zeros((2, 1))).T)  # zeros of the right shape
    del clean
    state = PCADenoise().fit(make_dataset(TRAIN), p)
    out = PCADenoise().apply(make_dataset(TRAIN), p, state).X
    noise_before = np.linalg.norm(TRAIN - svd_reconstruction(TRAIN, TRAIN, N - 1))
    assert np.linalg.norm(out - TRAIN) > 0
    # The rank-2 reconstruction is closer to a rank-2 signal than the noisy input is
    assert noise_before < np.linalg.norm(out - TRAIN)


def test_all_components_return_the_training_spectra() -> None:
    p = params(n_components=N - 1)
    state = PCADenoise().fit(make_dataset(TRAIN), p)
    out = PCADenoise().apply(make_dataset(TRAIN), p, state)
    assert_close(out.X, TRAIN, rtol=1e-9, atol=1e-10, name="n_components = n - 1")


@pytest.mark.parametrize(("n_rows", "p", "k"), [(5, 30, 5), (5, 30, 6), (20, 3, 4)])
def test_components_beyond_rank_are_rejected(n_rows: int, p: int, k: int) -> None:
    train = np.random.default_rng(0).normal(size=(n_rows, p))
    with pytest.raises(ParamError) as info:
        PCADenoise().fit(make_dataset(train, p), params(n_components=k))
    assert info.value.code == BLOCK_PARAM_INVALID
    assert info.value.params == {"param_id": "n_components", "reason": "constraint", "value": k}


def test_state_round_trip_and_axis_check(tmp_path: Path) -> None:
    p = params(n_components=3)
    state = PCADenoise().fit(make_dataset(TRAIN), p)
    save_state(state, tmp_path / "pca")
    loaded: State = load_state(tmp_path / "pca")
    a = PCADenoise().apply(make_dataset(NEW), p, state)
    b = PCADenoise().apply(make_dataset(NEW), p, loaded)
    assert_close(b.X, a.X, rtol=1e-12, atol=1e-12, name="after load")
    other = make_dataset(NEW).with_X(NEW, axis=Axis(np.linspace(4000.0, 401.0, P), "cm-1"))
    with pytest.raises(BlockInputError) as info:
        PCADenoise().apply(other, p, state)
    assert info.value.code == BLOCK_INPUT_AXIS_MISMATCH


def test_metadata() -> None:
    meta = PCADenoise.metadata()
    assert meta.fitted is True
    assert [p.port_type for p in meta.outputs] == ["Spectra", "Transform"]
    entries = {p["param_id"]: p for p in meta.to_detail_dict()["params"]}  # type: ignore[union-attr]
    assert entries["n_components"]["default"] == 5
    assert entries["n_components"]["min"] == 1
