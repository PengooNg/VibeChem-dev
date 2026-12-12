# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/explore/test_pca.py
"""Tests for ``explore.pca`` (docs/METHODS.md#pca)."""

from __future__ import annotations

import math
import warnings
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest
from scipy import stats  # pyright: ignore[reportMissingTypeStubs]

from vibechem_core.block import (
    BLOCK_INPUT_AXIS_MISMATCH,
    BLOCK_PARAM_INVALID,
    load_state,
    parse_params,
    save_state,
)
from vibechem_core.blocks.explore.pca import (
    BLOCK_PCA_COMPONENTS_CAPPED,
    BLOCK_PCA_Q_LIMIT_APPROXIMATED,
    PCA,
    PCAParams,
    _q_limit,  # pyright: ignore[reportPrivateUsage]
)
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_core.testing import assert_close, assert_reference

Z95 = 1.6448536269514722  # standard normal 0.95 quantile (normal table: 1.6449)


def make_dataset(X: Any, axis: Any | None = None) -> SpectralDataset:
    x = np.asarray(X, dtype=np.float64)
    n, p = int(x.shape[0]), int(x.shape[1])
    return SpectralDataset(
        x,
        Axis(np.arange(1.0, p + 1.0) if axis is None else np.asarray(axis, dtype=np.float64), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
    )


def params(**values: Any) -> PCAParams:
    return parse_params(PCAParams, values)


def fit(X: Any, **values: Any) -> Any:
    with warnings.catch_warnings():
        warnings.simplefilter("error", VibeChemWarning)
        return PCA().fit(make_dataset(X), params(**values))


def with_eigenvalues(n: int, eigenvalues: list[float], seed: int) -> np.ndarray[Any, Any]:
    """Rows whose centred covariance has exactly ``eigenvalues`` (p = len), plus an offset."""
    rng = np.random.default_rng(seed)
    p = len(eigenvalues)
    centred = rng.normal(size=(n, p))
    centred -= centred.mean(axis=0)
    U, _ = np.linalg.qr(centred)  # orthonormal columns, each orthogonal to the ones vector
    V, _ = np.linalg.qr(rng.normal(size=(p, p)))
    s = np.sqrt(np.asarray(eigenvalues) * (n - 1))
    return (U * s) @ V.T + rng.normal(size=p)


def weighted_chi2_quantile(eigenvalues: Any) -> float:
    """95 % quantile of sum(lambda_j z_j^2), z standard normal: the Q of a new row (no formula)."""
    z = np.random.default_rng(10).standard_normal((200_000, len(eigenvalues)))
    return float(np.quantile(z**2 @ np.asarray(eigenvalues), 0.95))


def jackson_mudholkar(theta1: float, theta2: float, theta3: float) -> float:
    h0 = 1 - 2 * theta1 * theta3 / (3 * theta2**2)
    inner = Z95 * math.sqrt(2 * theta2 * h0**2) / theta1 + 1 + theta2 * h0 * (h0 - 1) / theta1**2
    return theta1 * inner ** (1 / h0)


def test_scores_and_loadings_match_an_independent_eigendecomposition() -> None:
    data = load_reference_dataset("gasoline_nir")
    X = data.spectra.astype(np.float64)
    with pytest.warns(VibeChemWarning, match=BLOCK_PCA_Q_LIMIT_APPROXIMATED):  # h0 < 0 on real NIR
        state = PCA().fit(make_dataset(X), params(n_components=5))
    table = PCA().apply(make_dataset(X), params(), state)

    X0 = X - X.mean(axis=0)
    eigenvalues, vectors = np.linalg.eigh(X0.T @ X0 / (X.shape[0] - 1))
    top = vectors[:, ::-1][:, :5]
    signs = np.sign((top * state.arrays["loadings"]).sum(axis=0))
    assert_close(state.arrays["loadings"], top * signs, rtol=1e-10, atol=1e-10, name="loadings")
    scores = np.column_stack([table[f"pc_{a}"] for a in range(1, 6)])
    assert_close(scores, X0 @ top * signs, rtol=1e-10, atol=1e-10, name="scores")
    for a in range(5):
        assert_reference(method="PCA eigenvalue", dataset=f"gasoline_nir, PC{a + 1}",
                         actual=float(state.arrays["eigenvalues"][a]),
                         expected=float(eigenvalues[::-1][a]), rtol=1e-10, atol=1e-12,
                         source="numpy.linalg.eigh of the covariance, METHODS.md#pca")  # fmt: skip
    ratio = state.arrays["explained_variance_ratio"]
    assert_close(ratio[:5], eigenvalues[::-1][:5] / eigenvalues.sum(), rtol=1e-10, atol=1e-12, name="ratio")  # fmt: skip


def test_each_loading_has_its_largest_element_positive() -> None:
    X = np.random.default_rng(1).normal(size=(15, 8))
    P = fit(X, n_components=4).arrays["loadings"]
    assert (P[np.abs(P).argmax(axis=0), np.arange(4)] > 0).all()


def test_t2_limits_match_hand_calculation() -> None:
    # n = 20, A = 2, 95 %: Beta(1, 8.5) quantile = 1 - 0.05^(1/8.5); F(2, 18) = 9 (0.05^(-1/9) - 1).
    X = np.random.default_rng(2).normal(size=(20, 6))
    state = fit(X, n_components=2, confidence=0.95)
    calibration = 19**2 / 20 * (1 - 0.05 ** (1 / 8.5))
    new = 2 * 19 * 21 / (20 * 18) * 9 * (0.05 ** (-1 / 9) - 1)
    assert_reference(method="PCA T2 limit, calibration rows (Beta)", dataset="hand calculation, n=20 A=2",
                     actual=state.values["t2_limit_calibration"], expected=calibration,
                     rtol=1e-12, atol=1e-12, source="closed-form Beta(1, b) quantile, METHODS.md#pca")  # fmt: skip
    assert_reference(method="PCA T2 limit, new rows (F)", dataset="hand calculation, n=20 A=2",
                     actual=state.values["t2_limit_new"], expected=new,
                     rtol=1e-12, atol=1e-12, source="closed-form F(2, m) quantile, METHODS.md#pca")  # fmt: skip
    assert_reference(method="PCA T2 limit, new rows (F)", dataset="Snedecor table F0.95(2,18) = 3.5546",
                     actual=state.values["t2_limit_new"], expected=2 * 19 * 21 / (20 * 18) * 3.5546,
                     rtol=0, atol=2.3e-4, source="published F table, 4 decimals")  # fmt: skip


def test_q_limit_matches_jackson_mudholkar_over_all_residual_eigenvalues() -> None:
    eigenvalues = [9.0, 4.0, 1.0, 0.5, 0.25]
    X = with_eigenvalues(12, eigenvalues, seed=3)
    state = fit(X, n_components=1)
    assert_close(
        state.arrays["eigenvalues"], eigenvalues, rtol=1e-10, atol=1e-12, name="eigenvalues"
    )
    rest = np.array(eigenvalues[1:])  # pengoo summed only the fitted components here
    expected = jackson_mudholkar(*(float((rest**i).sum()) for i in (1, 2, 3)))
    assert_reference(method="PCA Q limit (Jackson-Mudholkar)", dataset="hand calculation, constructed eigenvalues",
                     actual=state.values["q_limit"], expected=expected, rtol=1e-10, atol=1e-12,
                     source="Jackson & Mudholkar 1979 with z0.95 = 1.644854, METHODS.md#pca")  # fmt: skip
    assert_reference(method="PCA Q limit (Jackson-Mudholkar)", dataset="Monte Carlo, constructed eigenvalues",
                     actual=state.values["q_limit"], expected=weighted_chi2_quantile(rest), rtol=0.05, atol=0,
                     source="95 % quantile of sum(lambda z^2), 200000 seeded draws; JM is an approximation")  # fmt: skip


def test_q_limit_falls_back_to_box_with_a_warning_when_h0_is_not_positive() -> None:
    eigenvalues = [100.0, 1.0] + [0.03] * 28  # one residual eigenvalue over a flat floor: h0 < 0
    X = with_eigenvalues(40, eigenvalues, seed=4)
    with pytest.warns(VibeChemWarning) as caught:
        state = PCA().fit(make_dataset(X), params(n_components=1))
    rest = np.array(eigenvalues[1:])
    theta1, theta2, theta3 = (float((rest**i).sum()) for i in (1, 2, 3))
    h0 = 1 - 2 * theta1 * theta3 / (3 * theta2**2)
    assert h0 < 0
    assert [w.message.code for w in caught] == [BLOCK_PCA_Q_LIMIT_APPROXIMATED]  # type: ignore[union-attr]
    assert caught[0].message.params["h0"] == pytest.approx(h0, rel=1e-9)  # type: ignore[union-attr]
    g, h = theta2 / theta1, theta1**2 / theta2
    box = g * float(stats.chi2.ppf(0.95, h))  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]
    assert state.values["q_limit"] == pytest.approx(box, rel=1e-10)
    assert_reference(method="PCA Q limit (Box)", dataset="Monte Carlo, constructed eigenvalues",
                     actual=cast(float, state.values["q_limit"]), expected=weighted_chi2_quantile(rest), rtol=0.02, atol=0,
                     source="95 % quantile of sum(lambda z^2), 200000 seeded draws; Box is an approximation")  # fmt: skip


@pytest.mark.parametrize(
    ("m", "a"), [(10, 0.061008192647555505), (50, 0.010318605622465893)]
)  # a puts h0 one or a few float steps above 0
def test_q_limit_stays_exact_when_h0_is_just_above_zero(m: int, a: float) -> None:
    rest = np.array([1.0] + [a] * m)
    theta1, theta2, theta3 = (float((rest**i).sum()) for i in (1, 2, 3))
    assert 0 < 1 - 2 * theta1 * theta3 / (3 * theta2**2) < 1e-14
    # As h0 -> 0, (1 + h0 d)^(1/h0) -> exp(d) with d = z sqrt(2 theta2)/theta1 - theta2/theta1^2
    limit = theta1 * math.exp(Z95 * math.sqrt(2 * theta2) / theta1 - theta2 / theta1**2)
    with warnings.catch_warnings():
        warnings.simplefilter("error", VibeChemWarning)
        actual = _q_limit(rest, 0.95)
    assert_reference(method="PCA Q limit (Jackson-Mudholkar), h0 -> 0", dataset=f"[1] + [{a}] * {m}",
                     actual=actual, expected=limit, rtol=1e-9, atol=0,
                     source="analytic limit exp(d) of (1 + h0 d)^(1/h0), METHODS.md#pca")  # fmt: skip


def test_apply_gives_t2_q_and_leverage_of_new_rows_from_the_training_fit() -> None:
    rng = np.random.default_rng(5)
    X, new = rng.normal(size=(25, 7)), rng.normal(size=(4, 7))
    state = fit(X, n_components=3)
    table = PCA().apply(make_dataset(new), params(), state)
    assert list(table) == ["row_index", "sample_id", "pc_1", "pc_2", "pc_3", "t2", "q", "leverage"]

    centred = new - X.mean(axis=0)
    P, lam = state.arrays["loadings"], state.arrays["eigenvalues"][:3]
    t = centred @ P
    t2 = (t**2 / lam).sum(axis=1)
    assert_close(table["t2"], t2, rtol=1e-10, atol=1e-12, name="t2")
    assert_close(table["q"], ((centred - t @ P.T) ** 2).sum(axis=1), rtol=1e-10, atol=1e-12, name="q")  # fmt: skip
    assert_close(table["leverage"], 1 / 25 + t2 / 24, rtol=1e-10, atol=1e-12, name="leverage")


def test_mean_training_t2_is_a_and_the_state_round_trips(tmp_path: Path) -> None:
    X = np.random.default_rng(6).normal(size=(30, 9))
    state = fit(X, n_components=4)
    table = PCA().apply(make_dataset(X), params(), state)
    # sum over rows of t^2 / lambda = A (n - 1), so the mean is A (n - 1) / n
    assert float(np.mean(table["t2"])) == pytest.approx(4 * 29 / 30, rel=1e-10)
    T = np.column_stack([table[f"pc_{a}"] for a in range(1, 5)])
    hat = np.diag(T @ np.linalg.inv(T.T @ T) @ T.T) + 1 / 30
    assert_close(
        table["leverage"], hat, rtol=1e-10, atol=1e-12, name="leverage = hat matrix diagonal"
    )
    save_state(state, tmp_path)
    again = PCA().apply(make_dataset(X), params(), load_state(tmp_path))
    assert_close(again["q"], table["q"], rtol=0, atol=0, name="q after round trip")


def test_too_many_components_are_capped_with_a_warning() -> None:
    X = np.random.default_rng(7).normal(size=(6, 20))
    with pytest.warns(VibeChemWarning) as caught:
        state = PCA().fit(make_dataset(X), params())  # default 10 > min(6 - 2, 20 - 1) = 4
    assert [(w.message.code, w.message.params) for w in caught] == [  # type: ignore[union-attr]
        (BLOCK_PCA_COMPONENTS_CAPPED, {"from": 10, "to": 4})
    ]
    assert state.arrays["loadings"].shape == (20, 4)


@pytest.mark.parametrize(
    ("X", "constraint"),
    [
        (np.random.default_rng(8).normal(size=(2, 5)), "n_train >= 3 and p >= 2"),
        (np.random.default_rng(8).normal(size=(9, 1)), "n_train >= 3 and p >= 2"),
        (np.random.default_rng(8).normal(size=(10, 2)) @ np.random.default_rng(9).normal(size=(2, 6)),
         "n_components < 2"),  # rank 2
    ],
)  # fmt: skip
def test_no_room_for_a_residual_is_a_param_error(X: Any, constraint: str) -> None:
    with pytest.raises(ParamError) as raised:
        PCA().fit(make_dataset(X), params(n_components=2))
    assert raised.value.code == BLOCK_PARAM_INVALID
    assert raised.value.params["constraint"] == constraint


def test_other_axis_and_nan_are_rejected() -> None:
    X = np.random.default_rng(9).normal(size=(10, 4))
    state = fit(X, n_components=2)
    with pytest.raises(BlockInputError) as raised:
        PCA().apply(make_dataset(X, axis=[1.0, 2.0, 3.0, 5.0]), params(), state)
    assert raised.value.code == BLOCK_INPUT_AXIS_MISMATCH
    X[0, 0] = np.nan
    with pytest.raises(BlockInputError) as raised:
        PCA().fit(make_dataset(X), params(n_components=2))
    assert raised.value.code == BLOCK_MISSING_VALUES


@pytest.mark.parametrize("offset", [0.0, 1000.0, 1e6])
def test_rank_ignores_the_rounding_noise_of_a_baseline_offset(offset: float) -> None:
    rng = np.random.default_rng(11)
    X = rng.normal(size=(20, 2)) @ rng.normal(size=(2, 50)) + offset  # rank 2 after centring
    with pytest.raises(ParamError) as raised:
        PCA().fit(make_dataset(X), params(n_components=2))
    assert raised.value.params["constraint"] == "n_components < 2"


@pytest.mark.parametrize("scale", [1e-90, 1e60])
def test_limits_scale_with_the_data(scale: float) -> None:
    X = np.random.default_rng(12).normal(size=(10, 5))
    state, scaled = fit(X, n_components=2), fit(X * scale, n_components=2)
    assert scaled.values["q_limit"] == pytest.approx(state.values["q_limit"] * scale**2, rel=1e-9)
    assert scaled.values["t2_limit_new"] == pytest.approx(state.values["t2_limit_new"], rel=1e-12)
