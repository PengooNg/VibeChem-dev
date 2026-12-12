# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/preprocess/test_emsc.py
"""Tests for ``preprocess.emsc`` (docs/METHODS.md#emsc)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_AXIS_MISMATCH,
    BLOCK_PARAM_INVALID,
    NoParams,
    State,
    load_state,
    parse_params,
    save_state,
)
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_SPECTRA, BLOCK_MSC_SLOPE_INVALID
from vibechem_core.blocks.preprocess.emsc import EMSC, EMSCParams
from vibechem_core.blocks.preprocess.msc import MSC
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference

P = 60
AXIS = np.linspace(4000.0, 400.0, P)  # descending wavenumbers: the real axis, not the index
U = 2.0 * (AXIS - AXIS.min()) / (AXIS.max() - AXIS.min()) - 1.0
M = np.exp(-(((U - 0.2) / 0.15) ** 2)) + 0.5 * np.exp(-(((U + 0.5) / 0.1) ** 2)) + 0.3


def make_dataset(values: np.typing.ArrayLike, axis: np.ndarray = AXIS) -> SpectralDataset:
    x = np.atleast_2d(np.asarray(values, dtype=np.float64))
    n = int(x.shape[0])
    return SpectralDataset(
        x,
        Axis(axis, "cm-1"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
    )


def params(**kw: Any) -> EMSCParams:
    return parse_params(EMSCParams, kw)


def fit_apply(train: Any, data: Any = None, reference: Any = None, **kw: Any) -> SpectralDataset:
    ref = None if reference is None else make_dataset(reference)
    p = params(**kw)
    state = EMSC().fit(make_dataset(train), p, reference=ref)
    return EMSC().apply(make_dataset(train if data is None else data), p, state, reference=ref)


def exact(actual: np.typing.ArrayLike, expected: np.typing.ArrayLike, name: str) -> None:
    assert_close(actual, expected, rtol=1e-9, atol=1e-10, name=name)  # T-exact, solve of p x 5


def test_known_polynomial_plus_scaled_reference_is_recovered() -> None:
    coef = np.array([[0.4, -0.2, 0.3], [-1.0, 0.5, 0.1], [2.0, 0.0, -0.4]])  # c0, c1, c2 per row
    b = np.array([1.5, 0.7, 3.0])
    X = (coef @ np.vstack([U**0, U, U**2])) + b[:, None] * M
    out = fit_apply(M[None, :], X, reference=M[None, :], order=2)
    exact(out.X, np.vstack([M, M, M]), "EMSC recovers the reference")
    assert_reference(
        method="EMSC (polynomial + b * reference, max abs difference to the reference)",
        dataset="synthetic 60 points, order 2",
        actual=float(np.abs(out.X - M).max()),
        expected=0.0,
        rtol=0.0,
        atol=1e-10,
        source="algebraic identity (METHODS.md#emsc)",
    )


def test_without_scaling_the_reference_term_is_kept() -> None:
    coef = np.array([[0.4, -0.2, 0.3]])
    X = coef @ np.vstack([U**0, U, U**2]) + 2.5 * M
    out = fit_apply(M[None, :], X, reference=M[None, :], order=2, scaling=False)
    exact(out.X, 2.5 * M[None, :], "EMSC without scaling")


def test_order_zero_is_msc() -> None:
    rng = np.random.default_rng(2)
    train = M + 0.05 * rng.normal(size=(6, P))
    new = 1.3 * M + 0.4 + 0.05 * rng.normal(size=(4, P))
    emsc = fit_apply(train, new, order=0)
    msc_state = MSC().fit(make_dataset(train), NoParams())
    msc = MSC().apply(make_dataset(new), NoParams(), msc_state)
    exact(emsc.X, msc.X, "EMSC order 0 equals MSC")  # T-lib cross-check


def test_reference_is_learned_from_the_training_rows_only() -> None:
    rng = np.random.default_rng(4)
    train = M + 0.05 * rng.normal(size=(6, P))
    new = (2.0 * M + 1.0 + 0.2 * np.sin(5 * U))[None, :]
    state = EMSC().fit(make_dataset(train), params())
    exact(state.arrays["m"], train.mean(axis=0), "m")
    out = EMSC().apply(make_dataset(new), params(), state)
    design = np.column_stack([U**0, U, U**2, train.mean(axis=0)])
    coef, *_ = np.linalg.lstsq(design, new.T)
    expected = (new - (design[:, :3] @ coef[:3]).T) / coef[3][:, None]
    exact(out.X, expected, "EMSC with the training mean")
    assert out.history == ("EMSC(reference=mean, rows=6, order=2, scaling=True)",)


def test_user_reference_with_several_rows_is_their_mean() -> None:
    train = np.vstack([M, 1.1 * M])
    two = np.vstack([M - 0.1, M + 0.1])  # mean M
    out = fit_apply(train, 1.4 * M + 0.2, reference=two, order=1)
    exact(out.X, M[None, :], "reference mean")
    assert out.history[-1] == "EMSC(reference=input, rows=2, order=1, scaling=True)"


def test_constant_reference_and_polynomial_reference_are_rejected() -> None:
    flat = np.full((1, P), 3.0)
    for reference, order in ((flat, 2), (np.vstack([U**2 + 1.0]), 2)):
        with pytest.raises(BlockInputError) as info:
            EMSC().fit(
                make_dataset(M[None, :]), params(order=order), reference=make_dataset(reference)
            )
        assert info.value.code == BLOCK_CONSTANT_SPECTRA
        assert info.value.params == {"reference": "input"}


def test_non_positive_reference_coefficient_is_rejected_only_with_scaling() -> None:
    X = np.vstack([M, -M + 5.0, np.full(P, 2.0)])  # b = 1, -1, 0
    with pytest.raises(BlockInputError) as info:
        fit_apply(M[None, :], X, reference=M[None, :])
    assert info.value.code == BLOCK_MSC_SLOPE_INVALID
    assert info.value.params == {"rows": [1, 2]}
    out = fit_apply(M[None, :], X, reference=M[None, :], scaling=False)  # no division, no error
    assert np.isfinite(out.X).all()


def test_order_needs_fewer_coefficients_than_points() -> None:
    train = make_dataset(np.vstack([M[:5], 2 * M[:5]]), AXIS[:5])
    with pytest.raises(ParamError) as info:
        EMSC().fit(train, params(order=4))
    assert info.value.code == BLOCK_PARAM_INVALID
    assert info.value.params == {"param_id": "order", "reason": "constraint", "value": 4}


def test_state_save_load_round_trip(tmp_path: Path) -> None:
    rng = np.random.default_rng(1)
    train = M + 0.05 * rng.normal(size=(5, P))
    state = EMSC().fit(make_dataset(train), params(order=3, scaling=False))
    save_state(state, tmp_path / "emsc")
    loaded: State = load_state(tmp_path / "emsc")
    # apply follows the fitted order and scaling, not the params it is handed
    a = EMSC().apply(make_dataset(train), params(), state)
    b = EMSC().apply(make_dataset(train), params(), loaded)
    exact(b.X, a.X, "EMSC after load")
    assert loaded.values == state.values
    assert loaded.values["order"] == 3
    assert a.history[-1] == "EMSC(reference=mean, rows=5, order=3, scaling=False)"


def test_apply_on_another_axis_and_reference_on_another_axis_are_rejected() -> None:
    state = EMSC().fit(make_dataset(np.vstack([M, 1.2 * M])), params())
    with pytest.raises(BlockInputError) as info:
        EMSC().apply(make_dataset(M[None, :], AXIS[::-1]), params(), state)
    assert info.value.code == BLOCK_INPUT_AXIS_MISMATCH
    assert info.value.params["port_id"] == "spectra"
    with pytest.raises(BlockInputError) as ref_info:
        EMSC().fit(
            make_dataset(M[None, :]), params(), reference=make_dataset(M[None, :], AXIS[::-1])
        )
    assert ref_info.value.params["port_id"] == "reference"


def test_metadata() -> None:
    meta = EMSC.metadata()
    assert meta.fitted is True
    assert [p.port_id for p in meta.inputs] == ["spectra", "reference"]
    assert meta.inputs[1].required is False
    assert [p.port_type for p in meta.outputs] == ["Spectra", "Transform"]
    entries = {p["param_id"]: p for p in meta.to_detail_dict()["params"]}  # type: ignore[union-attr]
    assert entries["order"]["default"] == 2
    assert entries["order"]["min"] == 0
    assert entries["scaling"]["default"] is True
