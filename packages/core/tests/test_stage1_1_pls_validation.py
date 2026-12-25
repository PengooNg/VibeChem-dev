# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/test_stage1_1_pls_validation.py
"""Stage 1.1 faults: Y scaling in validation (T1), an LV count nobody validated in the
test-set block (T5), PLS on a constant X (T8) and a wrong ``y_transform`` wiring (B19)."""

from __future__ import annotations

import warnings
from dataclasses import replace
from typing import Any, cast

import numpy as np
import pytest
from numpy.typing import NDArray
from sklearn.cross_decomposition import PLSRegression  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    Block,
    State,
    parse_params,
)
from vibechem_core.blocks.model.pcr import PCR, PCRParams
from vibechem_core.blocks.model.pls import PLS, PLSParams, truncate
from vibechem_core.blocks.model.plsda import PLSDA, PLSDAParams
from vibechem_core.blocks.preprocess.scaling import (
    Autoscale,
    MeanCentre,
    Pareto,
    RangeScale,
    ScalingParams,
)
from vibechem_core.blocks.validate.cv import CrossValidation, CVParams, FoldRun
from vibechem_core.blocks.validate.folds import KFold, ShuffledFoldParams
from vibechem_core.blocks.validate.nested_cv import InnerChoice, NestedCV, NestedCVParams
from vibechem_core.blocks.validate.permutation import score_calibration
from vibechem_core.blocks.validate.test_set import TestSet, TestSetParams
from vibechem_core.data import Axis, FoldSet, Results, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning
from vibechem_core.reference_datasets import load_reference_dataset

SCALINGS = [Autoscale, MeanCentre, Pareto, RangeScale]
Y_TARGET = ScalingParams(target="y")
N_LV = 6


@pytest.fixture(scope="module")
def gasoline() -> tuple[SpectralDataset, SpectralDataset]:
    data = load_reference_dataset("gasoline_nir")
    full = SpectralDataset(
        data.spectra, Axis(data.axis, "nm"), signal_unit="absorbance",
        sample_ids=[str(s) for s in data.sample_ids], row_index=np.arange(60),
        source_id="gasoline_nir", y=data.target.astype(np.float64)[:, None],
        y_columns=["octane"], y_units=["octane number"],
    )  # fmt: skip
    return full.subset(np.arange(50)), full.subset(np.arange(50, 60))


def synthetic(k: int = 1, n: int = 30) -> SpectralDataset:
    rng = np.random.default_rng(3)
    X = rng.normal(size=(n, 8))
    y = X[:, :3] @ rng.normal(size=(3, k)) + 0.3 * rng.normal(size=(n, k))
    y = 50.0 + y * np.array([1.0, 20.0])[:k]
    return SpectralDataset(
        X, Axis(np.arange(8.0), "nm"), signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)], row_index=np.arange(n)[::-1] + 40,
        source_id="ds", y=y, y_columns=[f"y{j}" for j in range(k)], y_units=["%"] * k,
    )  # fmt: skip


def fit(
    train: SpectralDataset, scaling: type[Block] | None, **values: Any
) -> tuple[State, State | None]:
    """PLS on ``train``; with ``scaling`` its y is scaled first, both fitted on ``train`` only."""
    params = parse_params(PLSParams, {"n_components": N_LV, **values})
    if scaling is None:
        return PLS().fit(train, params), None
    y_state = scaling().fit(train, Y_TARGET)
    return PLS().fit(scaling().apply(train, Y_TARGET, y_state), params, y_transform=y_state), y_state  # fmt: skip


def fold_runs(
    data: SpectralDataset, folds: FoldSet, scaling: type[Block] | None, **values: Any
) -> list[FoldRun]:
    """What the engine hands over: everything re-fitted per fold, y scaled in validation too."""
    out: list[FoldRun] = []
    for f in folds.folds:
        state, y_state = fit(data.rows(f.train), scaling, **values)
        validation = data.rows(f.validation)
        if scaling is not None and y_state is not None:
            validation = scaling().apply(validation, Y_TARGET, y_state)
        out.append(FoldRun(f, state, validation))
    return out


def kfold(data: SpectralDataset, k: int = 5) -> FoldSet:
    return KFold().apply(data, parse_params(ShuffledFoldParams, {"k": k, "shuffle": False}))


def cv(data: SpectralDataset, scaling: type[Block] | None, **values: Any) -> Results:
    folds = kfold(data)
    runs = fold_runs(data, folds, scaling, **values)
    out = CrossValidation().apply(fit(data, scaling, **values)[0], folds, CVParams(), runs)
    return cast(Results, out["results"])


def nested(data: SpectralDataset, scaling: type[Block] | None) -> Results:
    folds = kfold(data)
    choices = [InnerChoice(0, "[]", n, 0.1) for n in (3, 4, 2, 5, 3)]
    runs = fold_runs(data, folds, scaling)
    return NestedCV().apply(
        fit(data, scaling)[0], folds, parse_params(NestedCVParams, {}), runs, choices
    )


def score_test(
    train: SpectralDataset, test: SpectralDataset, scaling: type[Block] | None
) -> Results:
    state, y_state = fit(train, scaling, n_components=3, n_components_mode="fixed")
    if scaling is not None and y_state is not None:
        test = scaling().apply(test, Y_TARGET, y_state)
    return TestSet().apply(state, test, TestSetParams())


def assert_same_scores(scaled: Results, raw: Results) -> None:
    assert set(scaled.metrics) == set(raw.metrics)
    for name, value in raw.metrics.items():
        assert scaled.metrics[name] == pytest.approx(value, rel=1e-9, abs=1e-9), name
    assert scaled.y_unit == raw.y_unit
    assert scaled.predictions is not None
    assert raw.predictions is not None
    for name in (n for n in raw.predictions if n.startswith(("y_true_", "y_pred_"))):
        np.testing.assert_allclose(
            scaled.predictions[name], raw.predictions[name], rtol=1e-9, atol=1e-9, err_msg=name
        )


# ---- T1: Y scaling ------------------------------------------------------------------


@pytest.mark.filterwarnings("ignore::vibechem_core.errors.VibeChemWarning")
@pytest.mark.parametrize("scaling", SCALINGS)
def test_scaled_y_scores_as_raw_y_on_gasoline(
    gasoline: tuple[SpectralDataset, SpectralDataset], scaling: type[Block]
) -> None:
    train, test = gasoline
    raw = cv(train, None)
    assert raw.metrics["rmsecv"] < 0.5  # octane numbers; about 87 when y_true stayed scaled
    scaled = cv(train, scaling)
    assert_same_scores(scaled, raw)
    np.testing.assert_allclose(scaled.details["rmsecv"], raw.details["rmsecv"], rtol=1e-9)
    assert_same_scores(nested(train, scaling), nested(train, None))
    assert_same_scores(score_test(train, test, scaling), score_test(train, test, None))


def test_scaled_pls2_scores_each_column_in_original_units() -> None:
    data = synthetic(k=2)
    folds = kfold(data)
    Y = cast(NDArray[np.float64], data.y)
    result = cv(data, Autoscale, algorithm="nipals")  # as the scikit-learn loop
    n_lv = int(result.metrics["n_lv"])

    # Independent loop: Y scaled with each fold's training mean and SD, scikit-learn PLS2
    position = {r: i for i, r in enumerate(data.row_index.tolist())}
    error = np.zeros_like(Y)
    fitted_error = np.zeros_like(Y)
    for f in folds.folds:
        tr = [position[r] for r in f.train.tolist()]
        va = [position[r] for r in f.validation.tolist()]
        mean, sd = Y[tr].mean(axis=0), Y[tr].std(axis=0, ddof=1)
        pls: Any = PLSRegression(n_components=n_lv, scale=False, max_iter=10_000, tol=1e-20)
        pls.fit(data.X[tr], (Y[tr] - mean) / sd)
        error[va] = np.asarray(pls.predict(data.X[va])) * sd + mean - Y[va]
        fitted_error[va] = error[va] / sd
    for j, column in enumerate(("y0", "y1")):
        assert result.details["per_column"][column]["rmsecv"] == pytest.approx(
            np.sqrt(np.mean(error[:, j] ** 2)), rel=1e-6
        )  # T-iter
    # The curve stays in the fitted space (METHODS.md N28)
    assert result.metrics["rmsecv"] == pytest.approx(np.sqrt(np.mean(fitted_error**2)), rel=1e-6)
    assert result.y_unit is None


@pytest.mark.filterwarnings("ignore::vibechem_core.errors.VibeChemWarning")
def test_centred_pls2_scores_as_raw_y() -> None:
    # Centring does not change a PLS2 model, so every number must agree
    data = synthetic(k=2)
    scaled, raw = cv(data, MeanCentre), cv(data, None)
    assert_same_scores(scaled, raw)
    train, test = data.subset(np.arange(20)), data.subset(np.arange(20, 30))
    assert_same_scores(score_test(train, test, MeanCentre), score_test(train, test, None))


def test_held_out_y_never_reaches_the_fold_that_predicts_it() -> None:
    data = synthetic()
    first = kfold(data).folds[0].validation
    y = cast(NDArray[np.float64], data.y).copy()
    y[np.isin(data.row_index, first)] += 1000.0
    before = nested(data, Autoscale)
    after = nested(replace(data, y=y), Autoscale)
    assert before.predictions is not None
    assert after.predictions is not None
    held = np.isin(before.predictions["row_index"], first)
    np.testing.assert_array_equal(
        after.predictions["y_pred_y0"][held], before.predictions["y_pred_y0"][held]
    )
    np.testing.assert_allclose(
        after.predictions["y_true_y0"][held], before.predictions["y_true_y0"][held] + 1000.0
    )


# ---- B19: wrong y_transform wiring --------------------------------------------------


def test_wrong_y_transform_wiring_says_what_is_missing() -> None:
    raw = synthetic()
    y_state = Autoscale().fit(raw, Y_TARGET)
    scaled = Autoscale().apply(raw, Y_TARGET, y_state)
    x_state = Autoscale().fit(raw, ScalingParams())
    cases: list[tuple[SpectralDataset, Any, str]] = [
        (raw, y_state, "y_scaled_by_transform"),  # the raw spectra beside the scaling's transform
        (scaled, x_state, "y_scaling_transform"),  # a scaling of X
        (scaled, raw, "y_scaling_transform"),  # spectra on the transform port
    ]
    for spectra, transform, requirement in cases:
        with pytest.raises(BlockInputError) as error:
            PLS().fit(spectra, PLSParams(n_components=3), y_transform=transform)
        assert error.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
        assert error.value.params == {
            "port_id": "y_transform",
            "requirement": requirement,
            "expected": "y0",
        }


# ---- T5: LV count nobody validated --------------------------------------------------


def lv_warnings(model: State, test: SpectralDataset) -> list[dict[str, Any]]:
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        TestSet().apply(model, test, TestSetParams())
    return [
        dict(w.message.params)
        for w in caught
        if isinstance(w.message, VibeChemWarning)
        and w.message.code == BLOCK_INPUT_REQUIREMENT_MISSING
    ]


@pytest.mark.parametrize(("block", "params_type"), [(PLS, PLSParams), (PCR, PCRParams)])
def test_searched_maximum_wired_straight_to_the_test_set_warns(
    gasoline: tuple[SpectralDataset, SpectralDataset], block: type[Block], params_type: type[Any]
) -> None:
    train, test = gasoline
    searched = block().fit(train, params_type(n_components=20, n_components_mode="search_max"))
    assert lv_warnings(searched, test) == [
        {"port_id": "model", "requirement": "validated_n_components", "n_components": 20}
    ]
    fixed = block().fit(train, params_type(n_components=4, n_components_mode="fixed"))
    assert lv_warnings(fixed, test) == []
    # A cut model is a chosen one, also when the choice is the searched maximum itself
    for n_lv in (4, 20):
        assert lv_warnings(truncate(searched, n_lv), test) == []


@pytest.mark.filterwarnings("ignore::vibechem_core.errors.VibeChemWarning")
def test_the_model_validate_cv_puts_out_is_scored_at_its_chosen_lv_without_a_warning(
    gasoline: tuple[SpectralDataset, SpectralDataset],
) -> None:
    train, test = gasoline
    folds = kfold(train)
    out = CrossValidation().apply(
        fit(train, None)[0], folds, CVParams(), fold_runs(train, folds, None)
    )
    chosen = cast(State, out["model"])
    n_lv = cast(Results, out["results"]).metrics["n_lv"]
    assert lv_warnings(chosen, test) == []
    assert TestSet().apply(chosen, test, TestSetParams()).metrics["n_lv"] == n_lv


def test_plsda_searched_maximum_warns_too() -> None:
    data = synthetic()
    labels = ["a" if v > 0 else "b" for v in data.X[:, 0]]
    data = replace(data, y=None, y_columns=(), y_units=(), classes=labels, class_column="c")
    train, test = data.subset(np.arange(20)), data.subset(np.arange(20, 30))
    searched = PLSDA().fit(train, PLSDAParams(n_components=3))
    assert [w["requirement"] for w in lv_warnings(searched, test)] == ["validated_n_components"]
    assert lv_warnings(truncate(searched, 2), test) == []


# ---- T8: constant X -----------------------------------------------------------------


@pytest.mark.parametrize("model", ["nipals", "simpls", "nipals_scaled", "pcr"])
@pytest.mark.parametrize("spectrum", [np.zeros(8), np.full(8, 0.1), 0.1 + np.arange(8) / 7])
def test_constant_x_is_a_coded_error(model: str, spectrum: NDArray[np.float64]) -> None:
    data = replace(synthetic(), X=np.tile(spectrum, (30, 1)))
    block: Any = PCR() if model == "pcr" else PLS()
    algorithm, _, scaled = model.partition("_")
    params: Any = (
        PCRParams(n_components=2)
        if model == "pcr"
        else PLSParams(2, algorithm=algorithm, scale=bool(scaled))
    )
    with warnings.catch_warnings():
        warnings.simplefilter("error")  # nothing from NumPy or scikit-learn before the error
        with pytest.raises(ParamError) as error:
            block.fit(data, params)
    assert error.value.code == BLOCK_PARAM_INVALID
    assert error.value.params == {
        "param_id": "n_components",
        "reason": "constraint",
        "constraint": "n_train >= 2 and rank(X) >= 1",
    }


def test_tiny_but_real_x_variation_still_fits() -> None:
    data = synthetic()
    small = replace(data, X=1.0 + 1e-6 * data.X)
    assert PLS().fit(small, PLSParams(n_components=2)).values["n_components"] == 2


def test_t1_permutation_score_calibration_matches_raw_and_autoscaled_y() -> None:
    raw = synthetic()
    y_params = ScalingParams(target="y")
    y_state = Autoscale().fit(raw, y_params)
    scaled = Autoscale().apply(raw, y_params, y_state)

    raw_model = PLS().fit(raw, PLSParams(n_components=2))
    scaled_model = PLS().fit(scaled, PLSParams(n_components=2), y_transform=y_state)

    r2_raw, kind_raw = score_calibration(raw_model, raw, n_lv=2)
    r2_scaled, kind_scaled = score_calibration(scaled_model, scaled, n_lv=2)
    assert kind_raw == kind_scaled == "r2"
    assert r2_scaled == pytest.approx(r2_raw, abs=1e-9)
