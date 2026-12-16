# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/model/test_qda.py
"""Tests for ``model.qda`` (quadratic discriminant analysis)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pytest
from sklearn.discriminant_analysis import QuadraticDiscriminantAnalysis  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    load_state,
    parse_params,
    save_state,
)
from vibechem_core.blocks.model._classify import BLOCK_CLASS_TOO_SMALL
from vibechem_core.blocks.model.qda import QDA, QDAParams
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


def params(**values: Any) -> QDAParams:
    return parse_params(QDAParams, values)


def scores(table: dict[str, Any]) -> np.ndarray[Any, Any]:
    return np.column_stack([v for name, v in table.items() if name.startswith("score_")])


def clustered(n_per_class: int, labels: list[str], seed: int, p: int = 3) -> tuple[Any, list[str]]:
    rng = np.random.default_rng(seed)
    centres = rng.normal(scale=3.0, size=(len(labels), p))
    X = np.vstack([c + rng.normal(size=(n_per_class, p)) for c in centres])
    return X, [label for label in labels for _ in range(n_per_class)]


@pytest.mark.parametrize("labels", [["a", "b"], ["a", "b", "c"]])
@pytest.mark.parametrize("reg_param", [0.0, 0.2])
def test_qda_matches_sklearn(labels: list[str], reg_param: float) -> None:
    n_g = 10
    X, y = clustered(n_g, labels, seed=11 + len(labels), p=3)
    state = QDA().fit(make_dataset(X, y), params(reg_param=reg_param))
    rng = np.random.default_rng(29)
    new = X + rng.normal(scale=1.2, size=X.shape)
    table = QDA().apply(make_dataset(new, None), params(reg_param=reg_param), state)
    actual = scores(table)

    sk: Any = QuadraticDiscriminantAnalysis(reg_param=reg_param, store_covariance=False)
    sk.fit(X, np.array(y))
    log_proba = np.asarray(sk.predict_log_proba(new), dtype=np.float64)
    shifted = actual - actual.max(axis=1, keepdims=True)
    expected_log_proba = shifted - np.log(np.exp(shifted).sum(axis=1, keepdims=True))
    assert_close(expected_log_proba, log_proba, rtol=1e-10, atol=1e-12, name="QDA log posterior")
    assert_close(
        np.exp(expected_log_proba),
        np.asarray(sk.predict_proba(new), dtype=np.float64),
        rtol=1e-10,
        atol=1e-12,
        name="QDA probabilities",
    )
    expected_pred = np.asarray(sk.predict(new), dtype=np.str_)
    assert list(table["class_pred"]) == list(expected_pred)
    if len(labels) == 2:
        actual_ref = float(actual[0, 1] - actual[0, 0])
        expected_ref = float(sk.decision_function(new)[0])
        assert_close(
            actual[:, 1] - actual[:, 0],
            np.asarray(sk.decision_function(new), dtype=np.float64),
            rtol=1e-10,
            atol=1e-12,
            name="QDA binary decision difference",
        )
    else:
        actual_ref = float(actual[0, 0])
        expected_ref = float(sk.decision_function(new)[0, 0])
        assert_close(
            actual,
            np.asarray(sk.decision_function(new), dtype=np.float64),
            rtol=1e-10,
            atol=1e-12,
            name="QDA three-class decision",
        )
    assert_reference(
        method="QDA score",
        dataset=f"{len(labels)}-class synthetic data, reg_param={reg_param}, row 0 class a",
        actual=actual_ref,
        expected=expected_ref,
        rtol=1e-10,
        atol=1e-12,
        source="Independent scikit-learn QuadraticDiscriminantAnalysis decision_function",
    )


def test_errors() -> None:
    X, _ = clustered(4, ["a", "b"], seed=4)
    with pytest.raises(BlockInputError) as missing:
        QDA().fit(make_dataset(X, None), params())
    assert missing.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert missing.value.params["requirement"] == "classes"

    with pytest.raises(BlockInputError) as small:
        QDA().fit(make_dataset(X, ["a", "b", "b", "b", "b", "b", "b", "b"]), params())
    assert small.value.code == BLOCK_CLASS_TOO_SMALL
    assert small.value.params == {
        "reason": "class_too_small",
        "class_name": "a",
        "minimum": 2,
        "found": 1,
    }

    collinear = np.column_stack([X[:, 0], X[:, 0], X[:, 1]])
    with pytest.raises(BlockInputError) as singular:
        QDA().fit(make_dataset(collinear, ["a"] * 4 + ["b"] * 4), params(reg_param=0.0))
    assert singular.value.code == BLOCK_CLASS_TOO_SMALL
    assert singular.value.params["reason"] == "singular_covariance"
    QDA.metadata()


def test_state_round_trip(tmp_path: Path) -> None:
    X, labels = clustered(8, ["a", "b", "c"], seed=9, p=3)
    data = make_dataset(X, labels)
    state = QDA().fit(data, params(reg_param=0.1))
    save_state(state, tmp_path / "qda")
    loaded = load_state(tmp_path / "qda")
    first = QDA().apply(data, params(reg_param=0.1), state)
    second = QDA().apply(data, params(reg_param=0.1), loaded)
    assert list(second["class_pred"]) == list(first["class_pred"])
    assert_close(scores(second), scores(first), rtol=0, atol=0, name="round trip scores")
