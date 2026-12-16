# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/model/test_pca_lda.py
"""Tests for ``model.pca_lda`` (PCA followed by linear discriminant analysis)."""

from __future__ import annotations

from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest
from sklearn.decomposition import PCA as SklearnPCA  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]
from sklearn.discriminant_analysis import LinearDiscriminantAnalysis  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    load_state,
    parse_params,
    save_state,
)
from vibechem_core.blocks.model._classify import BLOCK_CLASS_TOO_SMALL
from vibechem_core.blocks.model.pca_lda import (
    BLOCK_PCA_LDA_COMPONENTS_CAPPED,
    PCALDA,
    PCALDAParams,
)
from vibechem_core.blocks.model.pls import predict_sweep, truncate
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning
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


def params(**values: Any) -> PCALDAParams:
    return parse_params(PCALDAParams, values)


def scores(table: dict[str, Any]) -> np.ndarray[Any, Any]:
    return np.column_stack([v for name, v in table.items() if name.startswith("score_")])


def clustered(n_per_class: int, labels: list[str], seed: int, p: int = 6) -> tuple[Any, list[str]]:
    rng = np.random.default_rng(seed)
    centres = rng.normal(scale=4.0, size=(len(labels), p))
    X = np.vstack([c + rng.normal(size=(n_per_class, p)) for c in centres])
    return X, [label for label in labels for _ in range(n_per_class)]


def test_every_component_count_matches_sklearn_pca_lda() -> None:
    X_train, labels = clustered(12, ["a", "b", "c"], seed=31, p=6)
    rng = np.random.default_rng(32)
    X_test = X_train + rng.normal(scale=1.0, size=X_train.shape)
    train, test = make_dataset(X_train, labels), make_dataset(X_test, None)
    A = 4
    state = PCALDA().fit(train, params(n_components=A, n_components_mode="fixed"))
    sweep = predict_sweep(state, test)
    assert sweep.shape == (A + 1, test.n_samples, 3)

    names = np.array(["a", "b", "c"])
    codes = np.searchsorted(names, np.array(labels))
    prior_baseline = np.broadcast_to(np.bincount(codes) / len(codes), (test.n_samples, 3))
    assert_close(sweep[0], prior_baseline, rtol=1e-12, atol=1e-12, name="prior baseline")

    for k in range(1, A + 1):
        sk_pca: Any = SklearnPCA(n_components=k, svd_solver="full")
        sk_lda: Any = LinearDiscriminantAnalysis()
        train_scores = np.asarray(sk_pca.fit_transform(X_train), dtype=np.float64)
        test_scores = np.asarray(sk_pca.transform(X_test), dtype=np.float64)
        sk_lda.fit(train_scores, codes)
        expected = np.asarray(sk_lda.decision_function(test_scores), dtype=np.float64)
        assert_close(sweep[k], expected, rtol=1e-10, atol=1e-12, name=f"PCA-LDA k={k}")

        separate = PCALDA().fit(train, params(n_components=k, n_components_mode="fixed"))
        assert_close(
            scores(PCALDA().apply(test, params(), separate)),
            expected,
            rtol=1e-10,
            atol=1e-12,
            name=f"apply k={k}",
        )
        cut = truncate(state, k)
        assert_close(
            scores(PCALDA().apply(test, params(), cut)),
            expected,
            rtol=1e-10,
            atol=1e-12,
            name=f"truncate apply k={k}",
        )
        assert_close(
            sweep[: k + 1],
            predict_sweep(cut, test),
            rtol=0,
            atol=1e-12,
            name=f"truncate sweep k={k}",
        )
        assert_reference(
            method="PCA-LDA decision value",
            dataset=f"clustered synthetic data, {k} PC, row 0 class a",
            actual=float(sweep[k][0, 0]),
            expected=float(expected[0, 0]),
            rtol=1e-10,
            atol=1e-12,
            source="Independent scikit-learn PCA(svd_solver='full') + LinearDiscriminantAnalysis",
        )

    full = scores(PCALDA().apply(test, params(), state))
    assert_close(full, sweep[A], rtol=0, atol=1e-12, name="apply equals last sweep level")
    assert list(cast(list[str], state.values["classes"])) == ["a", "b", "c"]


def test_capping_warning_and_fixed_error() -> None:
    X, labels = clustered(4, ["a", "b"], seed=7, p=5)
    data = make_dataset(X, labels)
    with pytest.warns(VibeChemWarning) as caught:
        capped = PCALDA().fit(data, params(n_components=20))
    found = [(w.message.code, w.message.params) for w in caught]  # type: ignore[union-attr]
    assert found == [(BLOCK_PCA_LDA_COMPONENTS_CAPPED, {"from": 20, "to": 5})]
    assert capped.values["n_components"] == 5
    assert predict_sweep(capped, data).shape == (6, 8, 2)

    with pytest.raises(ParamError) as too_many:
        PCALDA().fit(data, params(n_components=6, n_components_mode="fixed"))
    assert too_many.value.code == BLOCK_PARAM_INVALID
    assert too_many.value.params == {
        "param_id": "n_components",
        "reason": "constraint",
        "constraint": "1 <= n_components <= 5",
    }


def test_errors() -> None:
    X, _ = clustered(4, ["a", "b"], seed=5, p=4)
    with pytest.raises(BlockInputError) as missing:
        PCALDA().fit(make_dataset(X, None), params())
    assert missing.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert missing.value.params["requirement"] == "classes"

    with pytest.raises(BlockInputError) as small:
        PCALDA().fit(make_dataset(X, ["a", "b", "b", "b", "b", "b", "b", "b"]), params())
    assert small.value.code == BLOCK_CLASS_TOO_SMALL
    assert small.value.params == {
        "reason": "class_too_small",
        "class_name": "a",
        "minimum": 2,
        "found": 1,
    }

    bad = X.copy()
    bad[0, 0] = np.nan
    with pytest.raises(BlockInputError) as nan:
        PCALDA().fit(make_dataset(bad, ["a"] * 4 + ["b"] * 4), params())
    assert nan.value.code == BLOCK_MISSING_VALUES
    PCALDA.metadata()


def test_state_round_trip(tmp_path: Path) -> None:
    X, labels = clustered(6, ["a", "b", "c"], seed=12, p=4)
    data = make_dataset(X, labels)
    state = PCALDA().fit(data, params(n_components=3, n_components_mode="fixed"))
    save_state(state, tmp_path / "pca_lda")
    loaded = load_state(tmp_path / "pca_lda")
    first = PCALDA().apply(data, params(), state)
    second = PCALDA().apply(data, params(), loaded)
    assert list(second["class_pred"]) == list(first["class_pred"])
    assert_close(scores(second), scores(first), rtol=0, atol=0, name="round trip scores")
