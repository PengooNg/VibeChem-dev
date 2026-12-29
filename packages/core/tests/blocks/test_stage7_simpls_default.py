# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/test_stage7_simpls_default.py
"""Stage 7.5 (A5): SIMPLS is the default ``model.pls`` algorithm (docs/METHODS.md#simpls)."""

from __future__ import annotations

import time
from typing import Any

import numpy as np
import pytest
from sklearn.cross_decomposition import PLSRegression  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import parse_params
from vibechem_core.blocks.model.pls import PLS, PLSParams, predict_sweep, vip
from vibechem_core.blocks.select.vip import VIP, VIPParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_core.testing import assert_close


@pytest.fixture(scope="module")
def gasoline() -> SpectralDataset:
    data = load_reference_dataset("gasoline_nir")
    return SpectralDataset(
        data.spectra,
        Axis(data.axis, "nm"),
        signal_unit="absorbance",
        sample_ids=[str(s) for s in data.sample_ids],
        row_index=np.arange(60),
        source_id="gasoline_nir",
        y=data.target.astype(np.float64)[:, None],
        y_columns=["octane"],
        y_units=["octane number"],
    )


def params(**values: Any) -> PLSParams:
    return parse_params(PLSParams, values)


def test_default_algorithm_is_simpls(gasoline: SpectralDataset) -> None:
    assert params().algorithm == PLSParams().algorithm == "simpls"
    assert PLS().fit(gasoline, params(n_components=4)).values["algorithm"] == "simpls"
    # the results of a default fit changed, so the version did too (cache/__init__.py result_key)
    assert PLS.version == "1.3.0"


def test_default_is_a_fixed_lv_count(gasoline: SpectralDataset) -> None:
    """DC-18: without validation nothing can choose the LV count, so PLS does not search one."""
    assert (params().n_components_mode, params().n_components) == ("fixed", 5)
    state = PLS().fit(gasoline, params())
    assert (state.values["n_components_mode"], state.values["n_components"]) == ("fixed", 5)


@pytest.mark.parametrize("scale", [False, True])
def test_default_matches_nipals_on_gasoline(gasoline: SpectralDataset, scale: bool) -> None:
    default = PLS().fit(gasoline, params(n_components=10, scale=scale))
    nipals = PLS().fit(gasoline, params(n_components=10, scale=scale, algorithm="nipals"))
    assert nipals.values["algorithm"] == "nipals"
    for name, actual, expected in (
        ("sweep", predict_sweep(default, gasoline), predict_sweep(nipals, gasoline)),
        ("B", default.arrays["coefficients"], nipals.arrays["coefficients"]),
        ("x_explained", default.arrays["x_explained"], nipals.arrays["x_explained"]),
        ("y_explained", default.arrays["y_explained"], nipals.arrays["y_explained"]),
    ):
        assert_close(actual, expected, rtol=1e-6, atol=1e-9, name=name)  # T-iter (METHODS §1)


def _best_time(gasoline: SpectralDataset, algorithm: str) -> float:
    chosen = params(n_components=10, algorithm=algorithm)
    times: list[float] = []
    for _ in range(7):
        start = time.perf_counter()
        PLS().fit(gasoline, chosen)
        times.append(time.perf_counter() - start)
    return min(times)


def test_simpls_is_faster_than_nipals(gasoline: SpectralDataset) -> None:
    PLS().fit(gasoline, params(algorithm="nipals"))  # scikit-learn's import is not timed
    assert _best_time(gasoline, "simpls") < _best_time(gasoline, "nipals")


def test_default_predictions_match_nipals_to_1e10(gasoline: SpectralDataset) -> None:
    default = PLS().fit(gasoline, params(n_components=10))
    nipals = PLS().fit(gasoline, params(n_components=10, algorithm="nipals"))
    actual, expected = predict_sweep(default, gasoline), predict_sweep(nipals, gasoline)
    assert_close(actual, expected, rtol=1e-10, atol=1e-12, name="PLS1 predictions")


def test_default_vip_uses_simpls_weights(gasoline: SpectralDataset) -> None:
    default = PLS().fit(gasoline, params(n_components=5))
    nipals = PLS().fit(gasoline, params(n_components=5, algorithm="nipals"))
    R = default.arrays["rotations"]
    W = default.arrays["weights"]
    assert_close(W, R / np.linalg.norm(R, axis=0), rtol=1e-10, atol=1e-12, name="W = unit R")
    scores = vip(default)
    total = np.array([(scores**2).sum()])
    assert_close(total, np.array([401.0]), rtol=1e-10, atol=1e-12, name="sum VIP^2 = p")
    # METHODS.md#vip: same predictions as NIPALS, another VIP (far above T-iter)
    assert not np.allclose(scores, vip(nipals), rtol=1e-6, atol=1e-9)


def test_select_vip_follows_the_default(gasoline: SpectralDataset) -> None:
    chosen = parse_params(VIPParams, {"n_components": 5, "n_components_mode": "fixed"})
    state = VIP().fit(gasoline, chosen)
    expected = vip(PLS().fit(gasoline, params(n_components=5, n_components_mode="fixed")))
    np.testing.assert_array_equal(state.arrays["score"], expected)


@pytest.mark.parametrize("scale", [False, True])
def test_explicit_nipals_is_the_unchanged_wrap(gasoline: SpectralDataset, scale: bool) -> None:
    state = PLS().fit(gasoline, params(n_components=5, scale=scale, algorithm="nipals"))
    sk: Any = PLSRegression(n_components=5, scale=scale, max_iter=10_000, tol=1e-20)
    sk.fit(gasoline.X, gasoline.y)
    for name, expected in (
        ("weights", sk.x_weights_),
        ("loadings", sk.x_loadings_),
        ("y_loadings", sk.y_loadings_),
        ("rotations", sk.x_rotations_),
        ("scores", sk.x_scores_),
        ("coefficients", sk.coef_.T),
    ):
        np.testing.assert_array_equal(state.arrays[name], expected, err_msg=name)  # bit for bit
