# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/model/test_knn.py
"""Tests for ``model.knn`` (k-nearest neighbours classifier)."""
# pyright: reportUnknownArgumentType=false, reportUnknownVariableType=false

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pytest
from numpy.typing import NDArray
from sklearn.neighbors import KNeighborsClassifier  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    load_state,
    parse_params,
    save_state,
)
from vibechem_core.blocks.model._classify import BLOCK_CLASS_TOO_SMALL
from vibechem_core.blocks.model.knn import KNN, KNNParams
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


def params(**values: Any) -> KNNParams:
    return parse_params(KNNParams, values)


def scores(table: dict[str, Any]) -> np.ndarray[Any, Any]:
    return np.column_stack([v for name, v in table.items() if name.startswith("score_")])


def clustered(n_per_class: int, labels: list[str], seed: int, p: int = 4) -> tuple[Any, list[str]]:
    rng = np.random.default_rng(seed)
    centres = rng.normal(scale=3.0, size=(len(labels), p))
    X = np.vstack([c + rng.normal(size=(n_per_class, p)) for c in centres])
    return X, [label for label in labels for _ in range(n_per_class)]


def brute_force_knn(
    X_train: Any,
    y_train: list[str],
    X_test: Any,
    *,
    k: int,
    weights: str,
    metric: str,
    classes: list[str],
) -> np.ndarray[Any, Any]:
    """Independent pure-NumPy distance search and weighted class vote."""
    train: NDArray[np.float64] = np.asarray(X_train, dtype=np.float64)
    test: NDArray[np.float64] = np.asarray(X_test, dtype=np.float64)
    codes: NDArray[np.intp] = np.asarray([classes.index(y) for y in y_train], dtype=np.intp)
    out: NDArray[np.float64] = np.zeros((test.shape[0], len(classes)), dtype=np.float64)
    for i, q in enumerate(test):
        d: NDArray[np.float64]
        if metric == "euclidean":
            d = np.sqrt(np.sum((train - q) ** 2, axis=1))
        elif metric == "manhattan":
            d = np.sum(np.abs(train - q), axis=1)
        else:  # cosine distance
            d = 1.0 - (train @ q) / (np.linalg.norm(train, axis=1) * np.linalg.norm(q))
        order: NDArray[np.intp] = np.argsort(d, kind="stable")[:k]
        w: NDArray[np.float64] = (
            np.ones(k, dtype=np.float64) if weights == "uniform" else 1.0 / d[order]
        )
        for idx, weight in zip(order, w, strict=True):
            out[i, codes[idx]] += weight
        out[i] /= out[i].sum()
    return out


@pytest.mark.parametrize("metric", ["euclidean", "manhattan", "cosine"])
@pytest.mark.parametrize("weights", ["uniform", "distance"])
def test_knn_matches_brute_force_and_sklearn(metric: str, weights: str) -> None:
    X_train, y_train = clustered(6, ["b", "a", "c"], seed=41, p=4)
    rng = np.random.default_rng(42)
    X_test = X_train[:10] + rng.normal(scale=0.8, size=(10, X_train.shape[1]))
    # avoid exact duplicate training rows in the cosine/distance zero case
    X_test += 0.01
    train, test = make_dataset(X_train, y_train), make_dataset(X_test, None)
    k = 4
    state = KNN().fit(train, params(n_neighbors=k, weights=weights, metric=metric))
    table = KNN().apply(test, params(n_neighbors=k, weights=weights, metric=metric), state)
    actual = scores(table)
    classes = sorted(set(y_train))

    expected_bf = brute_force_knn(
        X_train,
        y_train,
        X_test,
        k=k,
        weights=weights,
        metric=metric,
        classes=classes,
    )
    assert_close(
        actual, expected_bf, rtol=1e-10, atol=1e-12, name=f"brute force {metric}/{weights}"
    )

    sk: Any = KNeighborsClassifier(n_neighbors=k, weights=weights, metric=metric)
    names = np.unique(np.array(y_train))
    codes = np.searchsorted(names, np.array(y_train))
    sk.fit(X_train, codes)
    assert_close(
        actual,
        np.asarray(sk.predict_proba(X_test), dtype=np.float64),
        rtol=1e-10,
        atol=1e-12,
        name=f"sklearn {metric}/{weights}",
    )
    assert list(table["class_pred"]) == list(names[sk.predict(X_test)])
    assert list(table["class_pred"]) == list(np.asarray(classes)[expected_bf.argmax(axis=1)])
    assert np.isfinite(actual).all()
    assert ((actual >= 0.0) & (actual <= 1.0)).all()
    assert_close(actual.sum(axis=1), np.ones(len(X_test)), rtol=1e-12, atol=1e-12, name="row sums")
    if metric == "euclidean" and weights == "uniform":
        assert_reference(
            method="kNN class vote",
            dataset="clustered synthetic data, k=4, euclidean/uniform, row 0 class a",
            actual=float(actual[0, 0]),
            expected=float(expected_bf[0, 0]),
            rtol=1e-10,
            atol=1e-12,
            source="Independent pure-NumPy brute-force distance search",
        )


def test_errors() -> None:
    X, labels = clustered(2, ["a", "b"], seed=6, p=3)
    train = make_dataset(X, labels)
    with pytest.raises(BlockInputError) as missing:
        KNN().fit(make_dataset(X, None), params(n_neighbors=2))
    assert missing.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert missing.value.params["requirement"] == "classes"

    with pytest.raises(BlockInputError) as few_classes:
        KNN().fit(make_dataset(X, ["a"] * len(X)), params(n_neighbors=2))
    assert few_classes.value.code == BLOCK_CLASS_TOO_SMALL
    assert few_classes.value.params == {"reason": "too_few_classes", "minimum": 2, "found": 1}

    with pytest.raises(BlockInputError) as too_many:
        KNN().fit(train, params(n_neighbors=5))
    assert too_many.value.code == BLOCK_CLASS_TOO_SMALL
    assert too_many.value.params == {
        "reason": "too_few_samples",
        "minimum": 5,
        "found": 4,
    }

    bad = X.copy()
    bad[0, 0] = np.nan
    with pytest.raises(BlockInputError) as nan:
        KNN().fit(make_dataset(bad, labels), params(n_neighbors=2))
    assert nan.value.code == BLOCK_MISSING_VALUES
    KNN.metadata()


def test_ties_go_to_the_lowest_class_index() -> None:
    # One neighbour each at equal distance: class "a" (index 0) must win over "b" (index 1).
    X_train = np.array([[-1.0, 0.0], [1.0, 0.0]])
    state = KNN().fit(make_dataset(X_train, ["b", "a"]), params(n_neighbors=2))
    table = KNN().apply(make_dataset([[0.0, 0.0]], None), params(), state)
    assert_close(table["score_a"], table["score_b"], rtol=0, atol=0, name="tie scores")
    assert table["class_pred"][0] == "a"


def test_state_round_trip(tmp_path: Path) -> None:
    X, labels = clustered(4, ["a", "b", "c"], seed=15, p=3)
    data = make_dataset(X, labels)
    state = KNN().fit(data, params(n_neighbors=3, weights="distance", metric="manhattan"))
    save_state(state, tmp_path / "knn")
    loaded = load_state(tmp_path / "knn")
    first = KNN().apply(data, params(), state)
    second = KNN().apply(data, params(), loaded)
    assert list(second["class_pred"]) == list(first["class_pred"])
    assert_close(scores(second), scores(first), rtol=0, atol=0, name="round trip scores")
