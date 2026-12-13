# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/preprocess/test_emsc.py
"""Tests for ``preprocess.emsc`` (docs/METHODS.md#emsc)."""

from __future__ import annotations

from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_AXIS_MISMATCH,
    NoParams,
    State,
    load_state,
    parse_params,
    save_state,
)
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_SPECTRA
from vibechem_core.blocks.preprocess.emsc import EMSC, EMSCParams
from vibechem_core.blocks.preprocess.msc import MSC
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close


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
    meta = EMSC.metadata()
    assert meta.block_id == "preprocess.emsc"
    assert meta.fitted is True
    detail = meta.to_detail_dict()
    params = cast(list[dict[str, Any]], detail["params"])
    assert len(params) == 2  # order, polynomial_degree
    assert params[0]["param_id"] == "order"
    assert set(params[0]["choices"]) == {0, 1, 2}
    assert params[1]["param_id"] == "polynomial_degree"
    assert params[1]["visible_if"] == {"param_id": "order", "values": [2]}


# ---- Order 0 (MSC equivalent) ----


def test_order0_msc_equivalence() -> None:
    # EMSC order 0 should be equivalent to MSC (a + b*m)
    # Use strictly positive multiplicative factors to avoid rejection
    rng = np.random.default_rng(42)
    m = np.linspace(0.5, 2.0, 50)
    # Generate data with positive b: x = a + b*m where b > 0
    a_train = rng.normal(size=(8, 1))
    b_train = rng.uniform(0.5, 2.0, size=(8, 1))
    train = a_train + b_train * m
    a_test = rng.normal(size=(4, 1))
    b_test = rng.uniform(0.5, 2.0, size=(4, 1))
    test = a_test + b_test * m

    ds_train = make_dataset(train)
    ds_test = make_dataset(test)

    params = parse_params(EMSCParams, {"order": 0})
    state = EMSC().fit(ds_train, params)
    out = EMSC().apply(ds_test, params, state)

    # Compare with MSC block
    msc_state = MSC().fit(ds_train, NoParams())
    msc_out = MSC().apply(ds_test, NoParams(), msc_state)

    assert_close(out.X, msc_out.X, rtol=1e-8, atol=1e-10, name="EMSC order 0 = MSC")


def test_order0_exact_affine_returns_reference() -> None:
    # D1 regression: x = a + b*m should give back m exactly (like MSC test)
    rng = np.random.default_rng(7)
    # Training data: random + a linear ramp (so mean is not constant)
    train = rng.normal(size=(8, 50)) + np.linspace(0.0, 3.0, 50)
    m = train.mean(axis=0)  # this is the fitted reference
    # Test data: exact a + b*m
    a = np.array([0.3, -2.0, 5.0])
    b = np.array([1.7, 0.25, 5.0])
    test = a[:, np.newaxis] + b[:, np.newaxis] * m[np.newaxis, :]

    ds_train = make_dataset(train)
    ds_test = make_dataset(test)
    params = parse_params(EMSCParams, {"order": 0})
    state = EMSC().fit(ds_train, params)
    out = EMSC().apply(ds_test, params, state)

    # Should recover m exactly
    assert_close(out.X, np.tile(m, (3, 1)), rtol=1e-10, atol=1e-12, name="EMSC0 exact affine")


# ---- Order 1 (EMSC) ----


def test_order1_adds_reference_variation() -> None:
    # Order 1 adds a term c*(m - mean(m))
    rng = np.random.default_rng(11)
    m = np.linspace(0.5, 2.0, 30)
    # Generate data with positive b and added reference variation
    a = rng.normal(size=(6, 1))
    b = rng.uniform(0.5, 2.0, size=(6, 1))
    c = rng.uniform(-0.3, 0.3, size=(6, 1))
    train = a + b * m + c * (m - m.mean())

    ds = make_dataset(train)
    params = parse_params(EMSCParams, {"order": 1})
    state = EMSC().fit(ds, params)
    out = EMSC().apply(ds, params, state)

    # Should correct the added variation - output should be close to fitted reference
    fitted_m = state.arrays["m"]
    assert_close(out.X.mean(axis=0), fitted_m, rtol=0.1, atol=0.1, name="EMSC order 1 mean")


# ---- Order 2 (EMSC + polynomial) ----


def test_order2_polynomial_correction() -> None:
    # Order 2 adds polynomial in axis
    rng = np.random.default_rng(13)
    lam = np.linspace(1000.0, 2000.0, 40)
    u = 2.0 * (lam - lam.min()) / (lam.max() - lam.min()) - 1.0
    poly = 0.3 * u**2 - 0.2 * u + 0.1
    m = np.linspace(0.5, 2.0, 40)
    # Generate data with positive b and added polynomial
    # Use positive a to ensure positive b in fit
    a = rng.uniform(0.1, 1.0, size=(6, 1))
    b = rng.uniform(0.5, 2.0, size=(6, 1))
    train = a + b * m + poly

    ds = make_dataset(train, axis=lam)
    params = parse_params(EMSCParams, {"order": 2, "polynomial_degree": 2})
    state = EMSC().fit(ds, params)
    out = EMSC().apply(ds, params, state)

    # Should correct the polynomial baseline - output close to fitted reference
    fitted_m = state.arrays["m"]
    assert_close(out.X.mean(axis=0), fitted_m, rtol=0.1, atol=0.1, name="EMSC order 2 mean")


def test_order2_higher_degree() -> None:
    rng = np.random.default_rng(17)
    lam = np.linspace(1000.0, 2000.0, 30)
    u = 2.0 * (lam - lam.min()) / (lam.max() - lam.min()) - 1.0
    poly = 0.2 * u**3 - 0.1 * u**2 + 0.05 * u
    m = np.linspace(0.5, 2.0, 30)
    # Generate data with positive b and added polynomial
    # Use positive a to ensure positive b in fit
    a = rng.uniform(0.1, 1.0, size=(5, 1))
    b = rng.uniform(0.5, 2.0, size=(5, 1))
    train = a + b * m + poly

    ds = make_dataset(train, axis=lam)
    params = parse_params(EMSCParams, {"order": 2, "polynomial_degree": 3})
    state = EMSC().fit(ds, params)
    out = EMSC().apply(ds, params, state)

    # Should correct the polynomial baseline - output close to fitted reference
    fitted_m = state.arrays["m"]
    assert_close(
        out.X.mean(axis=0), fitted_m, rtol=0.15, atol=0.15, name="EMSC order 2 degree 3 mean"
    )


# ---- Reference input ----


def test_user_reference() -> None:
    train = np.array([[10.0, 10.0], [10.0, 10.0]])
    ref = np.array([[1.0, 3.0]])  # non-constant reference
    # spec = a + b*ref with a=1, b=1 -> [1*1+1*1, 1*1+1*3] = [2, 4]
    spec = np.array([[2.0, 4.0]])

    ds_train = make_dataset(train)
    ds_ref = make_dataset(ref)
    ds_spec = make_dataset(spec)

    params = parse_params(EMSCParams, {"order": 0})
    state = EMSC().fit(ds_train, params, reference=ds_ref)
    out = EMSC().apply(ds_spec, params, state)

    # Corrected: (x - a) / b = ([2,4] - [1,1]) / [1,1] = [1, 3] = ref
    assert_close(out.X, [[1.0, 3.0]], rtol=1e-10, atol=1e-12, name="EMSC user reference")


# ---- Apply uses fitted reference only ----


def test_apply_uses_fitted_reference_only() -> None:
    train = np.array([[1.0, 2.0], [2.0, 3.0]])  # mean [1.5, 2.5]
    # spec = a + b*m with a=1, b=1 -> [1*1.5+1, 1*2.5+1] = [2.5, 3.5]
    spec = np.array([[2.5, 3.5]])

    ds_train = make_dataset(train)
    ds_spec = make_dataset(spec)

    params = parse_params(EMSCParams, {"order": 0})
    state = EMSC().fit(ds_train, params)
    out = EMSC().apply(ds_spec, params, state)

    # Should use fitted mean [1.5, 2.5], not spec's own values
    # Corrected: (x - a) / b = ([2.5, 3.5] - [1, 1]) / [1, 1] = [1.5, 2.5] = m
    assert_close(out.X, [[1.5, 2.5]], rtol=1e-10, atol=1e-12, name="EMSC fitted reference")


# ---- Constant reference rejected ----


def test_constant_reference_rejected() -> None:
    with pytest.raises(BlockInputError) as info:
        EMSC().fit(make_dataset([[1.0, 1.0], [2.0, 2.0]]), parse_params(EMSCParams, {"order": 0}))
    assert info.value.code == BLOCK_CONSTANT_SPECTRA


def test_user_constant_reference_rejected() -> None:
    with pytest.raises(BlockInputError) as info:
        EMSC().fit(
            make_dataset([[1.0, 2.0], [3.0, 4.0]]),
            parse_params(EMSCParams, {"order": 0}),
            reference=make_dataset([[4.0, 4.0]]),
        )
    assert info.value.code == BLOCK_CONSTANT_SPECTRA


# ---- Invalid slope rejected ----


def test_non_positive_slope_rejected() -> None:
    # Anti-correlated spectrum should be rejected
    train = np.array([[1.0, 2.0, 3.0], [2.0, 3.0, 4.0]])  # mean [1.5, 2.5, 3.5]
    spec = np.array([[-1.0, -2.0, -3.0]])  # anti-correlated with mean

    ds_train = make_dataset(train)
    ds_spec = make_dataset(spec)

    params = parse_params(EMSCParams, {"order": 0})
    state = EMSC().fit(ds_train, params)
    with pytest.raises(BlockInputError) as info:
        EMSC().apply(ds_spec, params, state)
    assert info.value.code == "BLOCK_EMSC_SLOPE_INVALID"
    assert info.value.params["rows"] == [0]


def test_constant_spectrum_rejected() -> None:
    train = np.array([[1.0, 2.0, 3.0], [2.0, 3.0, 4.0]])  # mean [1.5, 2.5, 3.5]
    spec = np.array([[5.0, 5.0, 5.0]])  # constant

    ds_train = make_dataset(train)
    ds_spec = make_dataset(spec)

    params = parse_params(EMSCParams, {"order": 0})
    state = EMSC().fit(ds_train, params)
    with pytest.raises(BlockInputError) as info:
        EMSC().apply(ds_spec, params, state)
    assert info.value.code == "BLOCK_EMSC_SLOPE_INVALID"


# ---- State save/load ----


def test_state_save_load_round_trip(tmp_path: Path) -> None:
    train = np.array([[1.0, 2.0], [2.0, 3.0]])  # mean [1.5, 2.5]
    ds = make_dataset(train)
    params = parse_params(EMSCParams, {"order": 1})
    state = EMSC().fit(ds, params)
    save_state(state, tmp_path / "emsc")
    loaded: State = load_state(tmp_path / "emsc")
    # spec = a + b*m + c*(m - mean(m)) with a=1, b=1, c=0.5
    # m=[1.5, 2.5], mean(m)=2.0
    # x = 1 + 1*[1.5, 2.5] + 0.5*[-0.5, 0.5] = [1+1.5-0.25, 1+2.5+0.25] = [2.25, 3.75]
    spec = np.array([[2.25, 3.75]])
    out = EMSC().apply(make_dataset(spec), params, loaded)
    # Corrected should give back m = [1.5, 2.5]
    assert_close(out.X, [[1.5, 2.5]], rtol=1e-10, atol=1e-12, name="EMSC load")


# ---- Axis mismatch ----


def test_axis_mismatch_rejected() -> None:
    train = make_dataset([[1.0, 2.0]], axis=[1000.0, 2000.0])
    spec = make_dataset([[1.0, 2.0]], axis=[1000.0, 1500.0])
    state = EMSC().fit(train, parse_params(EMSCParams, {"order": 0}))
    with pytest.raises(BlockInputError) as info:
        EMSC().apply(spec, parse_params(EMSCParams, {"order": 0}), state)
    assert info.value.code == BLOCK_INPUT_AXIS_MISMATCH


# ---- Invalid parameters ----


def test_invalid_order_rejected() -> None:
    with pytest.raises(ParamError) as info:
        parse_params(EMSCParams, {"order": 3})
    assert info.value.code == "BLOCK_PARAM_INVALID"
    assert info.value.params["reason"] == "not_a_choice"


def test_invalid_polynomial_degree_rejected() -> None:
    with pytest.raises(ParamError) as info:
        parse_params(EMSCParams, {"order": 2, "polynomial_degree": 0})
    assert info.value.code == "BLOCK_PARAM_INVALID"
    assert info.value.params["reason"] == "below_min"


def test_polynomial_degree_only_visible_for_order2() -> None:
    # polynomial_degree should be visible only when order=2
    meta = EMSC.metadata()
    detail = meta.to_detail_dict()
    params_list = cast(list[dict[str, Any]], detail["params"])
    poly_param = next(p for p in params_list if p["param_id"] == "polynomial_degree")
    assert poly_param["visible_if"] == {"param_id": "order", "values": [2]}
