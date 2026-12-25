# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/select/test_spa.py
"""Tests for ``select.spa`` (docs/METHODS.md#spa)."""

from __future__ import annotations

from typing import Any, cast

import numpy as np
import pytest
from scipy.linalg import solve_triangular  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.select import BLOCK_SELECTION_EMPTY
from vibechem_core.blocks.select import spa as spa_module
from vibechem_core.blocks.select.spa import SPA, SPAParams, projection_chain, projection_chains
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE, BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference


def make_dataset(X: Any, y: Any) -> SpectralDataset:
    x = np.asarray(X, dtype=np.float64)
    y2 = None if y is None else np.asarray(y, dtype=np.float64).reshape(len(x), -1)
    n, p = int(x.shape[0]), int(x.shape[1])
    k = 0 if y2 is None else y2.shape[1]
    return SpectralDataset(
        x,
        Axis(np.arange(1.0, p + 1.0), "nm"),  # type: ignore[arg-type]
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        y=y2,
        y_columns=[f"c{j}" for j in range(k)],
        y_units=["%"] * k,
    )


def params(**values: Any) -> SPAParams:
    return parse_params(SPAParams, values)


def synthetic_spectra(
    n: int = 48, p: int = 64, seed: int = 7
) -> tuple[np.ndarray[Any, Any], np.ndarray[Any, Any], np.ndarray[Any, Any]]:
    rng = np.random.default_rng(seed)
    grid = np.linspace(0.0, 1.0, p)
    c1 = rng.uniform(0.0, 1.0, n)
    c2 = rng.uniform(0.0, 1.0, n)
    c3 = rng.uniform(0.0, 1.0, n)
    band1 = np.exp(-0.5 * ((grid - 0.25) / 0.04) ** 2)
    band2 = np.exp(-0.5 * ((grid - 0.70) / 0.04) ** 2)
    band3 = np.exp(-0.5 * ((grid - 0.48) / 0.05) ** 2)
    X = (
        c1[:, None] * band1
        + c2[:, None] * band2
        + 1.2 * c3[:, None] * band3
        + 0.02 * rng.normal(size=(n, p))
    )
    y = (2.0 * c1 + 2.0 * c2 + 0.02 * rng.normal(size=n))[:, None]
    return X, y, grid


def fixed_segments(
    n: int, n_segments: int
) -> list[tuple[np.ndarray[Any, Any], np.ndarray[Any, Any]]]:
    folds = min(n_segments, n)
    rows = np.arange(n)
    return [
        (
            np.flatnonzero(rows % folds != m),
            np.flatnonzero(rows % folds == m),
        )
        for m in range(folds)
    ]


def lstsq_rmsecv(
    X: np.ndarray[Any, Any],
    y: np.ndarray[Any, Any],
    chain: list[int],
    segments: list[tuple[np.ndarray[Any, Any], np.ndarray[Any, Any]]],
) -> float:
    y1 = y[:, 0]
    total = 0.0
    count = 0
    for train, val in segments:
        A_train = np.column_stack([np.ones(len(train)), X[train][:, chain]])
        A_val = np.column_stack([np.ones(len(val)), X[val][:, chain]])
        coef = np.linalg.lstsq(A_train, y1[train], rcond=None)[0]
        pred = A_val @ coef
        total += float(((pred - y1[val]) ** 2).sum())
        count += int(val.size)
    return float(np.sqrt(total / count))


def brute_force_spa(
    X: np.ndarray[Any, Any],
    y: np.ndarray[Any, Any],
    n_segments: int,
    max_variables: int,
) -> tuple[list[int], float, int, int]:
    n, p = X.shape
    Xc = X - X.mean(axis=0)
    segments = fixed_segments(n, n_segments)
    min_train_size = min(int(train.size) for train, _ in segments)
    M = min(max_variables, p, min_train_size - 1)
    max_norm = float(np.linalg.norm(Xc, axis=0).max())
    best_key = (np.inf, 0, 0)
    best_chain: list[int] = []
    for start in range(p):
        if np.linalg.norm(Xc[:, start]) == 0:
            continue
        chain = [start]
        deflated = Xc.copy()
        while len(chain) < M:
            vk = deflated[:, chain[-1]]
            denom = float(vk @ vk)
            if denom <= 0:
                break
            deflated = deflated - np.outer(vk, (vk @ deflated) / denom)
            norms = np.linalg.norm(deflated, axis=0)
            norms[chain] = -1.0
            nxt = int(np.argmax(norms))
            if norms[nxt] <= 1e-10 * max_norm:
                break
            chain.append(nxt)
        for m in range(1, len(chain) + 1):
            value = lstsq_rmsecv(X, y, chain[:m], segments)
            key = (value, m, start)
            if key < best_key:
                best_key = key
                best_chain = chain[:m]
    return best_chain, float(best_key[0]), int(best_key[1]), int(best_key[2])


def test_hand_worked_projection_chain_and_deflated_values() -> None:
    # Columns are centred: v0 = [2, 0, -2, 0], v1 = [1, 1, -1, -1], v2 = [0, 1, 2, -3].
    Xc = np.array(
        [
            [2.0, 1.0, 0.0],
            [0.0, 1.0, 1.0],
            [-2.0, -1.0, 2.0],
            [0.0, -1.0, -3.0],
        ]
    )
    v0, v1, v2 = (Xc[:, j] for j in range(3))
    # From start 0: v1' = v1 - (4/8) v0 = [0, 1, 0, -1] (norm^2 2),
    # v2' = v2 - (-4/8) v0 = [1, 1, 1, -3] (norm^2 12) -> k1 = 2.
    deflated_1 = v1 - (v1 @ v0) / (v0 @ v0) * v0
    deflated_2 = v2 - (v2 @ v0) / (v0 @ v0) * v0
    assert_close(deflated_1, [0.0, 1.0, 0.0, -1.0], rtol=0, atol=1e-12, name="v1'")
    assert_close(deflated_2, [1.0, 1.0, 1.0, -3.0], rtol=0, atol=1e-12, name="v2'")
    assert_close((deflated_1**2).sum(), 2.0, rtol=0, atol=1e-12, name="||v1'||^2")
    assert_close((deflated_2**2).sum(), 12.0, rtol=0, atol=1e-12, name="||v2'||^2")
    # Then v1'' = v1' - (4/12) v2' = [-1/3, 2/3, -1/3, 0] (norm^2 2/3) -> k2 = 1.
    deflated_again = deflated_1 - (deflated_1 @ deflated_2) / (deflated_2 @ deflated_2) * deflated_2
    assert_close(
        deflated_again,
        [-1.0 / 3.0, 2.0 / 3.0, -1.0 / 3.0, 0.0],
        rtol=0,
        atol=1e-12,
        name="v1''",
    )
    assert_close((deflated_again**2).sum(), 2.0 / 3.0, rtol=0, atol=1e-12, name="||v1''||^2")
    np.testing.assert_array_equal(projection_chain(Xc, 0, 3), [0, 2, 1])


def test_chosen_chain_and_rmsecv_match_brute_force_lstsq() -> None:
    X, y, _ = synthetic_spectra(n=40, p=60, seed=2)
    data = make_dataset(X, y)
    block = SPA()
    p = params(n_segments=4, max_variables=6)
    state = block.fit(data, p)
    order = state.arrays["order"]
    length = int(order.max())
    chain_state = [int(np.flatnonzero(order == pos)[0]) for pos in range(1, length + 1)]
    brute_chain, brute_rmsecv, brute_length, brute_start = brute_force_spa(
        X, y, n_segments=4, max_variables=6
    )
    np.testing.assert_array_equal(chain_state, brute_chain)
    assert chain_state[0] == brute_start
    assert length == brute_length
    selected_rmsecv = lstsq_rmsecv(X, y, chain_state, fixed_segments(len(X), 4))
    assert_close(selected_rmsecv, brute_rmsecv, rtol=1e-10, atol=1e-12, name="SPA RMSECV")
    assert_reference(
        method="SPA RMSECV",
        dataset="synthetic spectra, chosen chain",
        actual=selected_rmsecv,
        expected=brute_rmsecv,
        rtol=1e-10,
        atol=1e-12,
        source="brute-force numpy.linalg.lstsq loop over all chains and lengths",
    )
    assert state.values["method"] == "spa"
    assert state.values["axis_unit"] == "nm"
    assert "n_lv" not in state.values


def test_informative_synthetic_bands_are_both_selected() -> None:
    X, y, grid = synthetic_spectra(seed=7)
    data = make_dataset(X, y)
    block = SPA()
    p = params()
    state = block.fit(data, p)
    keep = state.arrays["keep"]
    assert keep.dtype == np.int64
    assert keep.tolist() == sorted(keep.tolist())
    band1 = np.flatnonzero(np.abs(grid - 0.25) <= 0.08)
    band2 = np.flatnonzero(np.abs(grid - 0.70) <= 0.08)
    assert set(band1.tolist()).intersection(keep.tolist())
    assert set(band2.tolist()).intersection(keep.tolist())
    out = block.apply(data, p, state)
    scores = out["scores"]
    assert list(scores) == ["axis", "score", "selected", "order"]
    assert scores["order"].dtype == np.int64
    assert np.count_nonzero(scores["order"]) == keep.size
    assert np.all(scores["score"][~scores["selected"]] == 0.0)
    assert np.all(scores["score"][scores["selected"]] > 0.0)
    assert out["spectra"].history[-1].startswith("SPA(")


def test_spa_edge_errors() -> None:
    X, y, _ = synthetic_spectra(n=12, p=4, seed=3)
    block = SPA()
    with pytest.raises(BlockInputError) as multi_y:
        block.fit(make_dataset(X, np.column_stack([y[:, 0], y[:, 0]])), params(n_segments=3))
    assert multi_y.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert dict(multi_y.value.params) == {
        "port_id": "spectra",
        "requirement": "y",
        "expected": "one column",
    }

    with pytest.raises(BlockInputError) as empty:
        block.fit(make_dataset(np.ones((12, 4)), y[:12]), params(n_segments=3))
    assert empty.value.code == BLOCK_SELECTION_EMPTY
    assert dict(empty.value.params) == {"port_id": "spectra", "method": "spa"}

    X_small = X[:2]
    y_small = y[:2]
    with pytest.raises(ParamError) as too_small:
        block.fit(make_dataset(X_small, y_small), params(n_segments=2, max_variables=2))
    assert too_small.value.code == BLOCK_PARAM_INVALID
    assert dict(too_small.value.params) == {
        "param_id": "max_variables",
        "reason": "constraint",
        "constraint": "n_train >= 2",
    }


@pytest.mark.parametrize(
    ("broken", "code"),
    [
        ("constant_y", BLOCK_CONSTANT_RESPONSE),
        ("nan_x", BLOCK_MISSING_VALUES),
        ("nan_y", BLOCK_MISSING_VALUES),
    ],
)
def test_spa_rejects_bad_training_data(broken: str, code: str) -> None:
    X, y, _ = synthetic_spectra(n=12, p=4, seed=3)
    if broken == "constant_y":
        y = np.ones_like(y)
    elif broken == "nan_x":
        X[0, 0] = np.nan
    else:
        y[0, 0] = np.nan
    with pytest.raises(BlockInputError) as error:
        SPA().fit(make_dataset(X, y), params(n_segments=3))
    assert error.value.code == code


def test_block_metadata() -> None:
    meta = SPA.metadata()
    assert meta.block_id == "select.spa"
    assert meta.block_class == "select"
    assert meta.version == "1.1.0"
    assert meta.icon == "glyph-spa"
    assert meta.fitted
    assert meta.cost == "heavy"
    assert [(p.port_id, p.port_type) for p in meta.inputs] == [("spectra", "Spectra")]
    assert meta.inputs[0].requires == ("y",)
    assert [(p.port_id, p.port_type) for p in meta.outputs] == [
        ("spectra", "Spectra"),
        ("scores", "Table"),
        ("transform", "Transform"),
    ]
    assert [name for name, _ in meta.params] == ["n_segments", "max_variables"]


# ---- the fast chains give exactly the results of one deflation loop per start (audit F22) ----


def one_chain(Xc: np.ndarray[Any, Any], start: int, length: int) -> list[int]:
    """The chain of version 1.1.0, frozen: a deflated copy of ``Xc`` at every step."""
    limit = 1e-10 * float(np.linalg.norm(Xc, axis=0).max())
    deflated = Xc.copy()
    chosen = [start]
    while len(chosen) < length:
        vk = deflated[:, chosen[-1]]
        deflated = deflated - np.outer(vk, (vk @ deflated) / float(vk @ vk))
        remaining = np.linalg.norm(deflated, axis=0)
        remaining[chosen] = -1.0
        nxt = int(np.argmax(remaining))
        if remaining[nxt] <= limit:
            break
        chosen.append(nxt)
    return chosen


def one_start_at_a_time(
    X: np.ndarray[Any, Any], y: np.ndarray[Any, Any], n_segments: int, max_variables: int
) -> tuple[np.ndarray[Any, Any], np.ndarray[Any, Any]]:
    """``order`` and ``score`` of version 1.1.0, frozen: chain, then QR, start by start."""
    n, p = X.shape
    y1 = y[:, 0]
    Xc = X - X.mean(axis=0)
    segments = fixed_segments(n, n_segments)
    M = min(max_variables, p, min(train.size for train, _ in segments) - 1)
    best_key, best = (np.inf, 0, 0), [0]
    for start in np.flatnonzero(np.linalg.norm(Xc, axis=0)).tolist():
        chain = one_chain(Xc, start, M)
        squared, valid = np.zeros(len(chain)), len(chain)
        for train, val in segments:
            Q, R = np.linalg.qr(np.column_stack([np.ones(train.size), X[train][:, chain]]))
            A_val = np.column_stack([np.ones(val.size), X[val][:, chain]])
            diag = np.abs(np.diag(R))
            good = diag > 1e-10 * diag.max()
            r = diag.size if good.all() else int(np.argmin(good))
            if r <= 1:
                valid = 0
                break
            Z = np.asarray(cast(Any, solve_triangular)(R[:r, :r], A_val[:, :r].T, trans="T")).T
            preds = np.cumsum(Z * (Q.T @ y1[train])[:r], axis=1)
            squared[: r - 1] += ((preds[:, 1:r] - y1[val][:, None]) ** 2).sum(axis=0)
            valid = min(valid, r - 1)
        for m in range(1, valid + 1):
            key = (float(np.sqrt(squared[m - 1] / n)), m, start)
            if key < best_key:
                best_key, best = key, chain[:m]
    order = np.zeros(p, dtype=np.int64)
    order[best] = np.arange(1, len(best) + 1)
    coefficients = np.linalg.lstsq(np.column_stack([np.ones(n), X[:, best]]), y1, rcond=None)[0]
    score = np.zeros(p)
    score[best] = np.abs(coefficients[1:]) * X[:, best].std(axis=0, ddof=1)
    return order, score


def awkward_data(kind: str, seed: int) -> tuple[np.ndarray[Any, Any], np.ndarray[Any, Any]]:
    rng = np.random.default_rng(seed)
    x, y, _ = synthetic_spectra(n=30, p=44, seed=seed)
    noise = rng.normal(size=(30, 44))
    if kind == "random":
        x = noise
    elif kind == "small_noise":
        x = x[:, :1] * np.linspace(1.0, 2.0, 44) + 1e-6 * noise
    elif kind == "equal_columns":
        x = np.repeat(x[:, ::2], 2, axis=1)
    elif kind == "opposite_columns":
        x = np.hstack([noise[:, :22], -noise[:, :22]])
    elif kind == "rank_4":
        x = noise[:, :4] @ rng.normal(size=(4, 44))
    elif kind == "whole_numbers":
        x = rng.integers(0, 3, size=(30, 44)).astype(np.float64)
    elif kind == "constant_columns":
        x[:, ::3] = 1.0
    elif kind == "mixed_scales":
        x = noise * 10.0 ** rng.uniform(-12.0, 3.0, 44)
    return x, y


@pytest.mark.parametrize("seed", [1, 2])
@pytest.mark.parametrize(
    "kind",
    [
        "spectra",
        "random",
        "small_noise",
        "equal_columns",
        "opposite_columns",
        "rank_4",
        "whole_numbers",
        "constant_columns",
        "mixed_scales",
    ],
)
def test_selection_equals_the_one_start_at_a_time_loop(kind: str, seed: int) -> None:
    X, y = awkward_data(kind, seed)
    Xc = X - X.mean(axis=0)
    starts = np.flatnonzero(np.linalg.norm(Xc, axis=0))
    chains = [chain.tolist() for chain in projection_chains(Xc, starts, 12)]
    assert chains == [one_chain(Xc, start, 12) for start in starts.tolist()]

    state = SPA().fit(make_dataset(X, y), params(n_segments=5, max_variables=12))
    order, score = one_start_at_a_time(X, y, 5, 12)
    np.testing.assert_array_equal(state.arrays["order"], order)
    np.testing.assert_array_equal(state.arrays["keep"], np.flatnonzero(order))
    np.testing.assert_array_equal(state.arrays["score"], score)


def test_small_blocks_of_starts_give_the_same_chains(monkeypatch: pytest.MonkeyPatch) -> None:
    X, _ = awkward_data("spectra", 5)
    Xc = X - X.mean(axis=0)
    whole = [c.tolist() for c in projection_chains(Xc, np.arange(44), 10)]
    monkeypatch.setattr(spa_module, "_BLOCK_VALUES", 1)  # one start per block
    assert [c.tolist() for c in projection_chains(Xc, np.arange(44), 10)] == whole


@pytest.mark.parametrize("kind", ["spectra", "random", "rank_4"])
def test_ordinary_data_needs_no_deflation_loop(kind: str, monkeypatch: pytest.MonkeyPatch) -> None:
    # The loop per start made 300 x 1,000 take 56 s; a count is a steadier check than a time.
    calls: list[int] = []

    def counted(Xc: Any, start: int, length: int) -> Any:
        calls.append(start)
        return projection_chain(Xc, start, length)

    monkeypatch.setattr(spa_module, "projection_chain", counted)
    X, y = awkward_data(kind, 3)
    SPA().fit(make_dataset(X, y), params(n_segments=5, max_variables=12))
    assert calls == []
