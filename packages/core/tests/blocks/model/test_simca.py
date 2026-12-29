# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/model/test_simca.py
"""Tests for ``model.simca`` (docs/METHODS.md#simca)."""
# pyright: reportUnknownArgumentType=false, reportUnknownVariableType=false, reportUnknownMemberType=false

from __future__ import annotations

import threading
import warnings
from dataclasses import replace
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, parse_params
from vibechem_core.blocks.explore.pca import (
    BLOCK_PCA_COMPONENTS_CAPPED,
    BLOCK_PCA_Q_LIMIT_APPROXIMATED,
    PCA,
    PCAParams,
)
from vibechem_core.blocks.model._classify import BLOCK_CLASS_TOO_SMALL
from vibechem_core.blocks.model.pls import predict_sweep, truncate
from vibechem_core.blocks.model.simca import (
    BLOCK_SIMCA_COMPONENTS_CAPPED,
    BLOCK_SIMCA_REJECTS_OWN,
    SIMCA,
    SIMCAParams,
    _dof,  # pyright: ignore[reportPrivateUsage]
)
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import WARNINGS_LOCK, BlockInputError, VibeChemWarning
from vibechem_core.reference_datasets import load_expected, load_reference_dataset
from vibechem_core.testing import assert_close

# The self-check has tests of its own below; small classes set it off everywhere else.
pytestmark = pytest.mark.filterwarnings("ignore:BLOCK_SIMCA_REJECTS_OWN")


def make_dataset(X: Any, classes: Any | None, *, axis: Axis | None = None) -> SpectralDataset:
    x = np.asarray(X, dtype=np.float64)
    n, p = int(x.shape[0]), int(x.shape[1])
    return SpectralDataset(
        x,
        Axis(np.arange(1.0, p + 1.0), "nm") if axis is None else axis,
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        classes=None if classes is None else [str(c) for c in classes],
        class_column=None if classes is None else "class",
    )


def params(**values: Any) -> SIMCAParams:
    return parse_params(SIMCAParams, values)


def scores(table: dict[str, Any]) -> np.ndarray[Any, Any]:
    return np.column_stack([v for name, v in table.items() if name.startswith("score_")])


def clustered(n_per_class: int, labels: list[str], seed: int, p: int = 6) -> tuple[Any, list[str]]:
    rng = np.random.default_rng(seed)
    centres = rng.normal(scale=3.0, size=(len(labels), p))
    X = np.vstack([c + rng.normal(size=(n_per_class, p)) for c in centres])
    return X, [label for label in labels for _ in range(n_per_class)]


def olive_dataset() -> SpectralDataset:
    data = load_reference_dataset("olive_oil_ftir")
    return SpectralDataset(
        data.spectra,
        Axis(data.axis, "cm-1"),
        signal_unit="absorbance",
        sample_ids=[str(s) for s in data.sample_ids],
        row_index=np.arange(120),
        source_id="olive_oil_ftir",
        classes=[str(c) for c in data.target],
        class_column="country",
    )


@pytest.mark.parametrize("alpha", [0.05, 0.01])
def test_olive_oil_matches_ddsimca_reference(alpha: float) -> None:
    data = olive_dataset()
    ref = load_expected("olive_oil_ftir_simca")
    state = SIMCA().fit(data, params(n_components=3, acceptance="dd_simca", alpha=alpha))
    table = SIMCA().apply(data, params(), state)
    classes = cast(list[str], state.values["classes"])
    assert classes == list(ref["classes"].keys())

    a_key = f"{alpha:g}"
    f_crit_ref = np.array([ref["classes"][c][f"f_crit_alpha_{a_key}"] for c in classes])
    assert_close(state.arrays["f_crit"], f_crit_ref, rtol=1e-10, atol=1e-12, name="f_crit")
    assert_close(
        state.arrays["h0"],
        np.array([ref["classes"][c]["h0"][2] for c in classes]),
        rtol=1e-10,
        atol=1e-12,
        name="h0",
    )
    assert_close(
        state.arrays["q0"],
        np.array([ref["classes"][c]["q0"][2] for c in classes]),
        rtol=1e-10,
        atol=1e-12,
        name="q0",
    )
    for g, c in enumerate(classes):
        assert np.array_equal(state.arrays["n_h"][g], ref["classes"][c]["Nh"][2])
        assert np.array_equal(state.arrays["n_q"][g], ref["classes"][c]["Nq"][2])

    member_matrix = []
    ref_matrix = []
    for g, c in enumerate(classes):
        one = ref["classes"][c]
        assert_close(table[f"t2_{c}"], one["h"], rtol=1e-10, atol=1e-12, name=f"t2 {c}")
        assert_close(table[f"q_{c}"], one["q"], rtol=1e-10, atol=1e-12, name=f"q {c}")
        f = (1.0 - table[f"score_{c}"]) * state.arrays["f_crit"][g]
        assert_close(f, one["f"], rtol=1e-10, atol=1e-12, name=f"f {c}")
        member = np.asarray(table[f"member_{c}"], dtype=bool)
        accepted = np.asarray(one[f"accepted_alpha_{a_key}"], dtype=bool)
        assert np.array_equal(member, accepted)
        member_matrix.append(member)
        ref_matrix.append(accepted)

    members = np.column_stack(member_matrix)
    ref_members = np.column_stack(ref_matrix)
    counts = members.sum(axis=1)
    ref_counts = ref_members.sum(axis=1)
    assert np.array_equal(counts, ref_counts)
    assert (ref_counts == 0).sum() > 0
    assert (ref_counts == 2).sum() > 0


def test_classic_acceptance_matches_independent_pca_limits() -> None:
    X, labels = clustered(8, ["a", "b", "c"], seed=33, p=6)
    rng = np.random.default_rng(34)
    X_test = np.vstack([X, X[:5] + rng.normal(scale=2.0, size=(5, 6))])
    train = make_dataset(X, labels)
    test = make_dataset(X_test, None)
    alpha = 0.05
    state = SIMCA().fit(train, params(n_components=3, acceptance="classic", alpha=alpha))
    table = SIMCA().apply(test, params(), state)
    names = ["a", "b", "c"]
    for c in names:
        rows = np.flatnonzero(np.asarray(labels) == c)
        ps = PCA().fit(
            train.subset(rows),
            parse_params(PCAParams, {"n_components": 3, "confidence": 1 - alpha}),
        )
        tr = PCA().apply(test, parse_params(PCAParams, {}), ps)
        expected = (tr["t2"] < ps.values["t2_limit_new"]) & (tr["q"] < ps.values["q_limit"])
        actual = np.asarray(table[f"member_{c}"], dtype=bool)
        assert np.array_equal(actual, expected)


def test_dof_edge_cases() -> None:
    assert _dof(1.0, 0.0) == 250.0
    assert _dof(1.0, 1e-12) == 250.0
    assert _dof(1.0, 1e6) == 1.0
    assert _dof(1.0, 0.8) == 2.0  # 2 * 1 / 0.8 = 2.5 rounds half to even -> 2


def test_components_cap_warning_and_no_pca_cap_leak() -> None:
    rng = np.random.default_rng(44)
    X_a = rng.normal(size=(4, 6))
    X_b = rng.normal(size=(8, 6))
    data = make_dataset(np.vstack([X_a, X_b]), ["a"] * 4 + ["b"] * 8)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        state = SIMCA().fit(data, params(n_components=5))
    found = [w.message for w in caught if isinstance(w.message, VibeChemWarning)]
    assert [(m.code, dict(m.params)) for m in found] == [
        (
            BLOCK_SIMCA_COMPONENTS_CAPPED,
            {"class_name": "a", "from": 5, "to": 2},
        )
    ]
    assert state.values["class_n_components"] == [2, 5]
    assert state.arrays["loadings_0"].shape[1] == 2
    assert all(m.code != BLOCK_PCA_COMPONENTS_CAPPED for m in found)


def _q_limit_warning_dataset() -> SpectralDataset:
    # Eigenvalues [1, r x 15] with r ~ 0.067 give Jackson-Mudholkar h0 < 0.
    parts = []
    for seed in (51, 52):
        rng = np.random.default_rng(seed)
        n, p = 25, 16
        z = rng.normal(size=(n, p))
        z -= z.mean(axis=0)
        q, _ = np.linalg.qr(z)
        eig = np.array([2.0, 1.0] + [0.067] * (p - 2))
        parts.append(q * np.sqrt(eig * (n - 1)))
    return make_dataset(np.vstack(parts), ["a"] * 25 + ["b"] * 25)


def test_dd_simca_drops_q_limit_warning_and_classic_keeps_it() -> None:
    data = _q_limit_warning_dataset()
    with warnings.catch_warnings(record=True) as dd_caught:
        warnings.simplefilter("always")
        SIMCA().fit(data, params(n_components=1, acceptance="dd_simca"))
    dd_codes = [m.code for w in dd_caught if isinstance((m := w.message), VibeChemWarning)]
    assert BLOCK_PCA_Q_LIMIT_APPROXIMATED not in dd_codes

    with warnings.catch_warnings(record=True) as classic_caught:
        warnings.simplefilter("always")
        SIMCA().fit(data, params(n_components=1, acceptance="classic"))
    classic_codes = [
        m.code for w in classic_caught if isinstance((m := w.message), VibeChemWarning)
    ]
    assert BLOCK_PCA_Q_LIMIT_APPROXIMATED in classic_codes


def test_errors() -> None:
    X, labels = clustered(4, ["a", "b"], seed=61, p=4)
    with pytest.raises(BlockInputError) as missing:
        SIMCA().fit(make_dataset(X, None), params())
    assert missing.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert missing.value.params["requirement"] == "classes"

    with pytest.raises(BlockInputError) as one_class:
        SIMCA().fit(make_dataset(X, ["a"] * len(X)), params())
    assert one_class.value.code == BLOCK_CLASS_TOO_SMALL
    assert one_class.value.params == {"reason": "too_few_classes", "minimum": 2, "found": 1}

    with pytest.raises(BlockInputError) as small:
        SIMCA().fit(make_dataset(X, ["a", "a"] + ["b"] * (len(X) - 2)), params())
    assert small.value.code == BLOCK_CLASS_TOO_SMALL
    assert small.value.params == {
        "reason": "class_too_small",
        "class_name": "a",
        "minimum": 3,
        "found": 2,
    }

    bad = X.copy()
    bad[0, 0] = np.nan
    with pytest.raises(BlockInputError) as nan:
        SIMCA().fit(make_dataset(bad, labels), params())
    assert nan.value.code == BLOCK_MISSING_VALUES

    state = SIMCA().fit(make_dataset(X, labels), params(n_components=2))
    wrong_axis = make_dataset(X, None, axis=Axis(np.arange(1.0, 5.0), "cm-1"))
    with pytest.raises(BlockInputError) as mismatch:
        SIMCA().apply(wrong_axis, params(), state)
    assert mismatch.value.code == "BLOCK_INPUT_AXIS_MISMATCH"
    SIMCA.metadata()


def test_predict_sweep_and_truncate_are_no_ops() -> None:
    X, labels = clustered(6, ["c", "a", "b"], seed=71, p=6)
    rng = np.random.default_rng(72)
    X_test = X[:7] + rng.normal(scale=1.0, size=(7, 6))
    train = make_dataset(X, labels)
    test = make_dataset(X_test, None)
    state = SIMCA().fit(train, params(n_components=3))
    table = SIMCA().apply(test, params(), state)
    sweep = predict_sweep(state, test)
    assert sweep.shape == (2, 7, 3)
    assert_close(sweep[1], scores(table), rtol=0, atol=1e-12, name="sweep level 1")
    assert truncate(state, 1) is state
    assert list(table) == [
        "row_index",
        "sample_id",
        "class_pred",
        "score_a",
        "score_b",
        "score_c",
        "member_a",
        "member_b",
        "member_c",
        "t2_a",
        "t2_b",
        "t2_c",
        "q_a",
        "q_b",
        "q_c",
    ]
    assert table["member_a"].dtype == np.bool_


def _own_warnings(data: SpectralDataset, **chosen: Any) -> dict[str, dict[str, Any]]:
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        SIMCA().fit(data, params(**chosen))
    found = [w.message for w in caught if isinstance(w.message, VibeChemWarning)]
    own = [m for m in found if m.code == BLOCK_SIMCA_REJECTS_OWN]
    return {str(m.params["class_name"]): dict(m.params) for m in own}


def _class_rows(rng: np.random.Generator, n: int, sources: np.ndarray, at: float) -> np.ndarray:
    """``n`` rows of a class: three sources of variation and noise in every channel."""
    signal = rng.normal(size=(n, 3)) @ sources
    return at + signal + rng.normal(0.0, 0.3, size=(n, sources.shape[1]))


@pytest.mark.parametrize("acceptance", ["dd_simca", "classic"])
def test_a_small_class_says_how_many_of_its_own_rows_it_rejects(acceptance: str) -> None:
    rng = np.random.default_rng(7)
    sources = rng.normal(size=(3, 100))
    few, many = _class_rows(rng, 12, sources, 0.0), _class_rows(rng, 150, sources, 5.0)
    data = make_dataset(np.vstack([few, many]), ["few"] * 12 + ["many"] * 150)
    found = _own_warnings(data, n_components=3, acceptance=acceptance)
    assert list(found) == ["few"]  # above 100 rows a class is not checked
    assert (found["few"]["n"], found["few"]["expected"]) == (12, 5)

    # What it says is about what new rows of the class get.
    state = SIMCA().fit(data, params(n_components=3, acceptance=acceptance))
    new = make_dataset(_class_rows(rng, 500, sources, 0.0), ["few"] * 500)
    members = np.asarray(SIMCA().apply(new, params(), state)["member_few"], dtype=bool)
    rejected = 100 * float(1 - members.mean())
    assert rejected > 30
    assert abs(rejected - found["few"]["percent"]) < 30


@pytest.mark.parametrize("acceptance", ["dd_simca", "classic"])
def test_a_class_with_enough_rows_says_nothing(acceptance: str) -> None:
    rng = np.random.default_rng(8)
    sources = rng.normal(size=(3, 5))
    rows = [_class_rows(rng, 100, sources, at) for at in (0.0, 5.0)]
    data = make_dataset(np.vstack(rows), ["a"] * 100 + ["b"] * 100)
    assert _own_warnings(data, n_components=3, acceptance=acceptance) == {}


def test_the_self_check_leaves_replicates_out_together() -> None:
    """Three spectra of each sample: with the other two in the model, the third always fits."""
    rng = np.random.default_rng(3)
    samples = rng.normal(size=(12, 40))
    X = np.repeat(samples, 3, axis=0) + rng.normal(0.0, 0.01, size=(36, 40))
    apart = make_dataset(np.vstack([X, X + 9.0]), ["a"] * 36 + ["b"] * 36)
    assert _own_warnings(apart, n_components=2) == {}
    together = replace(apart, group_ids=[f"g{i // 3}" for i in range(72)])
    assert _own_warnings(together, n_components=2)["a"]["percent"] > 30


@pytest.mark.parametrize("acceptance", ["dd_simca", "classic"])
def test_warnings_are_recorded_under_the_shared_lock(acceptance: str) -> None:
    """``catch_warnings`` swaps process-wide state: another thread that records must wait."""
    rng = np.random.default_rng(3)
    data = make_dataset(rng.normal(size=(20, 6)), ["a"] * 10 + ["b"] * 10)
    fitted = threading.Event()

    def fit() -> None:
        SIMCA().fit(data, params(n_components=2, acceptance=acceptance))
        fitted.set()

    thread = threading.Thread(target=fit, daemon=True)
    with WARNINGS_LOCK:
        thread.start()
        assert not fitted.wait(0.5)
    assert fitted.wait(30)
