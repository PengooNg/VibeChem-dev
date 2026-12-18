# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/model/test_lda.py
"""Tests for ``model.lda`` (linear discriminant analysis)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pytest
from sklearn.discriminant_analysis import LinearDiscriminantAnalysis  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    load_state,
    parse_params,
    save_state,
)
from vibechem_core.blocks.model._classify import BLOCK_CLASS_TOO_SMALL
from vibechem_core.blocks.model.lda import LDA, LDAParams
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError
from vibechem_core.testing import assert_close, assert_reference


def make_dataset(X: Any, classes: Any | None) -> SpectralDataset:
    x = np.asarray(X, dtype=np.float64)
    n, p = int(x.shape[0]), int(x.shape[1])
    return SpectralDataset(
        x,
        Axis(np.arange(1.0, p + 1.0), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        classes=None if classes is None else [str(c) for c in classes],
        class_column=None if classes is None else "class",
    )


def params(**values: Any) -> LDAParams:
    return parse_params(LDAParams, values)


def scores(table: dict[str, Any]) -> np.ndarray[Any, Any]:
    return np.column_stack([v for name, v in table.items() if name.startswith("score_")])


def clustered(n_per_class: int, labels: list[str], seed: int, p: int = 5) -> tuple[Any, list[str]]:
    rng = np.random.default_rng(seed)
    centres = rng.normal(scale=4.0, size=(len(labels), p))
    X = np.vstack([c + rng.normal(size=(n_per_class, p)) for c in centres])
    return X, [label for label in labels for _ in range(n_per_class)]


def test_binary_lda_matches_hand_calculation() -> None:
    # Two-class pooled-covariance LDA by hand:
    # w = Sigma^-1 (mu_b - mu_a), b = -0.5 (mu_a + mu_b)' w + log(pi_b / pi_a).
    X = np.array(
        [[0.0, 0.0], [1.0, 0.0], [0.0, 1.0], [0.0, 2.0], [1.0, 3.0]],
        dtype=np.float64,
    )
    labels = ["a", "a", "b", "b", "b"]
    state = LDA().fit(make_dataset(X, labels), params())
    new = np.array([[0.0, 0.0], [0.5, 0.5], [0.0, 1.5], [1.5, 2.0]])
    table = LDA().apply(make_dataset(new, None), params(), state)

    Xa, Xb = X[:2], X[2:]
    mu_a, mu_b = Xa.mean(axis=0), Xb.mean(axis=0)
    Sa = (Xa - mu_a).T @ (Xa - mu_a)
    Sb = (Xb - mu_b).T @ (Xb - mu_b)
    Sigma = (Sa + Sb) / X.shape[0]
    w = np.linalg.inv(Sigma) @ (mu_b - mu_a)
    pi_a, pi_b = len(Xa) / len(X), len(Xb) / len(X)
    b = -0.5 * (mu_a + mu_b) @ w + np.log(pi_b / pi_a)
    expected_diff = new @ w + b
    actual_diff = table["score_b"] - table["score_a"]
    assert_close(actual_diff, expected_diff, rtol=1e-10, atol=1e-10, name="score_b - score_a")
    assert_reference(
        method="LDA two-class decision value",
        dataset="hand-worked five-sample example, row 1",
        actual=float(actual_diff[1]),
        expected=float(expected_diff[1]),
        rtol=1e-10,
        atol=1e-10,
        source="hand calculation with pooled covariance Sigma and prior term log(pi_b/pi_a)",
    )
    assert list(table["class_pred"]) == ["b" if diff > 0 else "a" for diff in expected_diff]
    assert list(table) == ["row_index", "sample_id", "class_pred", "score_a", "score_b"]


def test_three_class_lda_matches_sklearn() -> None:
    X, labels = clustered(8, ["a", "b", "c"], seed=17)
    state = LDA().fit(make_dataset(X, labels), params())
    rng = np.random.default_rng(18)
    new = X + rng.normal(scale=1.5, size=X.shape)
    table = LDA().apply(make_dataset(new, None), params(), state)

    sk: Any = LinearDiscriminantAnalysis()
    sk.fit(X, np.array(labels))
    expected_scores = np.asarray(sk.decision_function(new), dtype=np.float64)
    assert_close(scores(table), expected_scores, rtol=1e-10, atol=1e-12, name="LDA scores")
    expected_pred = np.asarray(sk.predict(new), dtype=np.str_)
    assert list(table["class_pred"]) == list(expected_pred)
    assert_reference(
        method="LDA three-class decision value",
        dataset="clustered synthetic data, row 0 class a",
        actual=float(scores(table)[0, 0]),
        expected=float(expected_scores[0, 0]),
        rtol=1e-10,
        atol=1e-12,
        source="Independent scikit-learn LinearDiscriminantAnalysis decision_function",
    )
    # The alternatives exposed by the block must also fit and predict.
    for solver, shrinkage in (("lsqr", "auto"), ("eigen", "none")):
        other = LDA().fit(make_dataset(X, labels), params(solver=solver, shrinkage=shrinkage))
        assert list(LDA().apply(make_dataset(new, None), params(), other)["class_pred"]) == list(
            expected_pred
        )


def test_errors() -> None:
    X, _ = clustered(4, ["a", "b"], seed=3)
    with pytest.raises(BlockInputError) as missing:
        LDA().fit(make_dataset(X, None), params())
    assert missing.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert missing.value.params["requirement"] == "classes"

    bad = X.copy()
    bad[0, 0] = np.nan
    with pytest.raises(BlockInputError) as nan:
        LDA().fit(make_dataset(bad, ["a"] * 4 + ["b"] * 4), params())
    assert nan.value.code == BLOCK_MISSING_VALUES
    assert nan.value.params["port_id"] == "spectra"

    with pytest.raises(BlockInputError) as one_class:
        LDA().fit(make_dataset(X, ["a"] * len(X)), params())
    assert one_class.value.code == BLOCK_CLASS_TOO_SMALL
    assert one_class.value.params == {"reason": "too_few_classes", "minimum": 2, "found": 1}

    with pytest.raises(BlockInputError) as small:
        LDA().fit(make_dataset(X, ["a", "b", "b", "b", "b", "b", "b", "b"]), params())
    assert small.value.code == BLOCK_CLASS_TOO_SMALL
    assert small.value.params == {
        "reason": "class_too_small",
        "class_name": "a",
        "minimum": 2,
        "found": 1,
    }

    constant = np.column_stack([np.ones(X.shape[0]), X[:, 0], X[:, 1]])
    with pytest.raises(BlockInputError) as singular:
        LDA().fit(make_dataset(constant, ["a"] * 4 + ["b"] * 4), params(solver="eigen"))
    assert singular.value.code == BLOCK_CLASS_TOO_SMALL
    assert singular.value.params["reason"] == "singular_covariance"
    LDA.metadata()


def test_state_round_trip(tmp_path: Path) -> None:
    X, labels = clustered(5, ["a", "b", "c"], seed=21)
    data = make_dataset(X, labels)
    state = LDA().fit(data, params())
    save_state(state, tmp_path / "lda")
    loaded = load_state(tmp_path / "lda")
    first = LDA().apply(data, params(), state)
    second = LDA().apply(data, params(), loaded)
    assert list(second["class_pred"]) == list(first["class_pred"])
    assert_close(scores(second), scores(first), rtol=0, atol=0, name="round trip scores")
