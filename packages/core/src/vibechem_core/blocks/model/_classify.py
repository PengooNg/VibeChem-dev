# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/model/_classify.py
"""Shared helpers for the classifier blocks (``model.lda``, ``model.qda``,
``model.pca_lda``, ``model.knn``, ``model.simca``).

Every classifier state uses the same prediction table as ``model.plsda`` and a small
model-specific score layout in pure NumPy arrays (ADR-007: no pickle). The
``model.pls`` sweep/truncate helpers dispatch here when ``model_type`` is in the state.
"""

from __future__ import annotations

from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    FittedRows,
    State,
)
from vibechem_core.blocks.model.pls import _checked_X, _no_nan  # pyright: ignore[reportPrivateUsage]
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE
from vibechem_core.data import Axis, AxisUnit, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError

# Node error: a classifier's training data cannot support the requested model.
BLOCK_CLASS_TOO_SMALL = "BLOCK_CLASS_TOO_SMALL"
_MAX_RULE_CLASSIFIERS = frozenset(
    {"model.plsda", "model.lda", "model.qda", "model.pca_lda", "model.knn"}
)


def class_data(
    spectra: SpectralDataset, *, min_per_class: int | None = None
) -> tuple[NDArray[np.float64], NDArray[np.int64], list[str], NDArray[np.str_]]:
    """Checked X, class codes, sorted class names and raw labels for a classifier fit."""
    if spectra.classes is None or any(not c.strip() for c in spectra.classes):
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "classes"}
        )
    X = np.asarray(_no_nan(spectra.X), dtype=np.float64)
    names_arr, codes = np.unique(np.asarray(spectra.classes, dtype=np.str_), return_inverse=True)
    names = [str(c) for c in names_arr]
    G = len(names)
    if G < 2:
        raise BlockInputError(
            BLOCK_CLASS_TOO_SMALL, {"reason": "too_few_classes", "minimum": 2, "found": G}
        )
    if min_per_class is not None:
        counts = np.bincount(codes, minlength=G)
        for g, n_g in enumerate(counts):
            if n_g < min_per_class:
                raise BlockInputError(
                    BLOCK_CLASS_TOO_SMALL,
                    {
                        "reason": "class_too_small",
                        "class_name": names[g],
                        "minimum": min_per_class,
                        "found": int(n_g),
                    },
                )
    return X, codes.astype(np.int64), names, np.asarray(spectra.classes, dtype=np.str_)


def class_priors(codes: NDArray[np.int64], n_classes: int) -> NDArray[np.float64]:
    counts = np.bincount(codes, minlength=n_classes).astype(np.float64)
    return counts / counts.sum()


def fit_linear(
    X: NDArray[np.float64],
    codes: NDArray[np.int64],
    n_classes: int,
    solver: str,
    shrinkage: str,
) -> tuple[NDArray[np.float64], NDArray[np.float64], NDArray[np.float64], NDArray[np.float64]]:
    """Fit sklearn LDA and return per-class linear scores ``(G, p)``, ``(G,)``, priors, means.

    Scores are measured from the training mean for every solver. scikit-learn does this
    for ``svd`` only: ``lsqr`` and ``eigen`` measure from X = 0, which adds a term to all
    class scores of a row that differs between rows and ruins the one-vs-rest AUC.
    """
    from sklearn.discriminant_analysis import LinearDiscriminantAnalysis  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

    if solver == "svd" and shrinkage != "none":
        raise ParamError(
            BLOCK_PARAM_INVALID,
            {
                "param_id": "shrinkage",
                "reason": "constraint",
                "value": shrinkage,
                "constraint": 'shrinkage == "none" or solver in ("lsqr", "eigen")',
            },
        )
    shrinkage_value = None if shrinkage == "none" else "auto"
    origin = np.zeros(X.shape[1]) if solver == "svd" else X.mean(axis=0)
    lda: Any = LinearDiscriminantAnalysis(solver=solver, shrinkage=shrinkage_value)
    try:
        lda.fit(X - origin, codes)
    except (np.linalg.LinAlgError, ValueError) as exc:
        raise BlockInputError(BLOCK_CLASS_TOO_SMALL, {"reason": "singular_covariance"}) from exc
    if n_classes == 2:
        coef = np.vstack([-0.5 * np.asarray(lda.coef_), 0.5 * np.asarray(lda.coef_)])
        intercept = np.array([-0.5 * lda.intercept_[0], 0.5 * lda.intercept_[0]], dtype=np.float64)
    else:
        coef = np.asarray(lda.coef_, dtype=np.float64)
        intercept = np.asarray(lda.intercept_, dtype=np.float64)
    priors = np.asarray(lda.priors_, dtype=np.float64)
    means = np.asarray(lda.means_, dtype=np.float64) + origin
    intercept = intercept - coef @ origin  # back to scores of the uncentred X
    if not (
        np.isfinite(coef).all()
        and np.isfinite(intercept).all()
        and np.isfinite(priors).all()
        and np.isfinite(means).all()
    ):
        raise BlockInputError(BLOCK_CLASS_TOO_SMALL, {"reason": "singular_covariance"})
    return coef, intercept, priors, means


def classifier_state(
    spectra: SpectralDataset,
    names: list[str],
    *,
    model_type: str,
    tuning_param: str | None,
    n_components: int,
    arrays: dict[str, NDArray[Any]],
    extra_values: dict[str, Any] | None = None,
) -> State:
    values: dict[str, Any] = {
        "model_type": model_type,
        "tuning_param": tuning_param,
        "n_components": n_components,
        "classes": names,
        "y_columns": names,
        "axis_unit": spectra.axis.unit,
    }
    if extra_values:
        values.update(extra_values)
    arrays = {**arrays, "axis": spectra.axis.values}
    return State(values, arrays, fitted_rows=FittedRows.from_spectra(spectra))


SINGLE_CLASS = "single_class"  # model_type of the state :func:`single_class_state` makes


def single_class_state(
    block_id: str, spectra: SpectralDataset, error: BlockInputError
) -> State | None:
    """The model of a CV fold whose training rows hold one class only (METHODS.md N29).

    ``error`` is what classifier ``block_id`` raised on those rows. Its indicator is 1 on every
    one of them and 0 for each absent class, so the state gives every row score 1 for the one
    class. ``None``: another error, or ``model.simca``, whose membership such a score would
    fake. Never for a model on all rows: the classifiers refuse one class there (DC-02).
    """
    if error.code not in (BLOCK_CONSTANT_RESPONSE, BLOCK_CLASS_TOO_SMALL):
        return None
    if block_id not in _MAX_RULE_CLASSIFIERS or spectra.classes is None:
        return None
    names = sorted(set(spectra.classes))
    if len(names) != 1:
        return None
    return classifier_state(
        spectra,
        [str(names[0])],
        model_type=SINGLE_CLASS,
        tuning_param=None,
        n_components=1,
        arrays={"priors": np.ones(1)},
    )


def _scores_for(model_type: str, state: State, X: NDArray[np.float64]) -> NDArray[np.float64]:
    if model_type == SINGLE_CLASS:
        return np.ones((X.shape[0], 1), dtype=np.float64)
    if model_type == "lda":
        a = state.arrays
        return np.asarray(X @ a["coef"].T + a["intercept"], dtype=np.float64)
    if model_type == "qda":
        a = state.arrays
        priors = a["priors"]
        means = a["means"]
        n, G = X.shape[0], priors.shape[0]
        scores = np.empty((n, G), dtype=np.float64)
        for g in range(G):
            R = a[f"rotations_{g}"]
            S = a[f"scalings_{g}"]
            X_rot = ((X - means[g]) @ R) / np.sqrt(S)
            scores[:, g] = -0.5 * (np.sum(X_rot**2, axis=1) + np.sum(np.log(S))) + np.log(priors[g])
        return scores
    if model_type == "pca_lda":
        a = state.arrays
        n_comp = cast(int, state.values["n_components"])
        T = (X - a["x_mean"]) @ a["loadings"]
        return np.asarray(
            T @ a["sweep_coef"][n_comp - 1].T + a["sweep_intercept"][n_comp - 1],
            dtype=np.float64,
        )
    if model_type == "knn":
        from sklearn.neighbors import KNeighborsClassifier  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

        a = state.arrays
        model: Any = KNeighborsClassifier(
            n_neighbors=int(cast(int, state.values["n_neighbors"])),
            weights=str(state.values["weights"]),
            metric=str(state.values["metric"]),
        )
        model.fit(a["X_train"], a["y_codes"])
        return np.asarray(model.predict_proba(X), dtype=np.float64)
    if model_type == "simca":
        return 1.0 - class_distances(state, X)[2]
    raise ValueError(f"unknown classifier model_type {model_type!r}")


def class_distances(
    state: State, X: NDArray[np.float64]
) -> tuple[NDArray[np.float64], NDArray[np.float64], NDArray[np.float64]]:
    from vibechem_core.blocks.explore.pca import PCA, PCAParams  # noqa: PLC0415

    a = state.arrays
    classes = cast(list[str], state.values["classes"])
    G = len(classes)
    n = int(X.shape[0])
    data = SpectralDataset(
        X,
        Axis(a["axis"], cast(AxisUnit, state.values["axis_unit"])),
        signal_unit="arbitrary",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64),
        source_id="model.simca",
    )
    components = cast(list[int], state.values["class_n_components"])
    n_train = cast(list[int], state.values["class_n_train"])
    t2 = np.empty((n, G), dtype=np.float64)
    q = np.empty((n, G), dtype=np.float64)
    for g in range(G):
        pca_state = State(
            {
                "n_components": components[g],
                "n_train": n_train[g],
                "axis_unit": state.values["axis_unit"],
            },
            {
                "mean": a[f"mean_{g}"],
                "loadings": a[f"loadings_{g}"],
                "eigenvalues": a[f"eigenvalues_{g}"],
                "axis": a["axis"],
            },
        )
        out = PCA().apply(data, PCAParams(), pca_state)
        t2[:, g] = out["t2"]
        q[:, g] = out["q"]
    if state.values["acceptance"] == "dd_simca":
        d = (a["n_h"] * t2 / a["h0"] + a["n_q"] * q / a["q0"]) / a["f_crit"]
    else:
        d = np.maximum(t2 / a["t2_limit"], q / a["q_limit"])
    return t2, q, np.asarray(d, dtype=np.float64)


def simca_distances(
    state: State, spectra: SpectralDataset
) -> tuple[NDArray[np.float64], NDArray[np.float64], NDArray[np.float64]]:
    """Per-class T², Q and relative distance d, each ``(n, G)``, for a SIMCA state."""
    return class_distances(state, _checked_X(spectra, state))


def simca_membership(state: State, scores: NDArray[np.float64]) -> dict[str, NDArray[np.bool_]]:
    """``member_<class>`` columns (``score > 0``, strict) for SIMCA, else empty."""
    if state.values.get("model_type") != "simca":
        return {}
    classes = cast(list[str], state.values["classes"])
    return {
        f"member_{c}": np.asarray(scores[:, g] > 0, dtype=np.bool_) for g, c in enumerate(classes)
    }


def predict_classifier_scores(state: State, spectra: SpectralDataset) -> NDArray[np.float64]:
    """Per-class scores ``(n, G)`` from a fitted classifier state."""
    model_type = str(state.values.get("model_type", ""))
    X = _checked_X(spectra, state)
    return _scores_for(model_type, state, X)


def predict_classifier_table(state: State, spectra: SpectralDataset) -> dict[str, NDArray[Any]]:
    """Prediction table with the same columns as ``model.plsda`` (max rule, ties by index)."""
    scores = predict_classifier_scores(state, spectra)
    classes = cast(list[str], state.values["classes"])
    predicted = np.asarray(classes, dtype=np.str_)[scores.argmax(axis=1)]
    return {
        "row_index": spectra.row_index,
        "sample_id": np.asarray(spectra.sample_ids, dtype=np.str_),
        "class_pred": predicted,
        **{f"score_{c}": scores[:, g] for g, c in enumerate(classes)},
    }


def predict_classifier_sweep(state: State, spectra: SpectralDataset) -> NDArray[np.float64]:
    """Score sweep for CV: index 0 is the prior baseline, then the fitted model(s)."""
    model_type = str(state.values.get("model_type", ""))
    X = _checked_X(spectra, state)
    classes = cast(list[str], state.values["classes"])
    n, G = X.shape[0], len(classes)
    priors = state.arrays["priors"]
    prior_baseline = np.broadcast_to(priors, (n, G))
    if model_type == "pca_lda":
        a = state.arrays
        n_comp = cast(int, state.values["n_components"])
        T = (X - a["x_mean"]) @ a["loadings"]
        sweep_coef = a["sweep_coef"]
        sweep_intercept = a["sweep_intercept"]
        levels = [prior_baseline]
        for k in range(1, n_comp + 1):
            levels.append(T[:, :k] @ sweep_coef[k - 1, :, :k].T + sweep_intercept[k - 1])
        return np.asarray(np.stack(levels), dtype=np.float64)
    scores = _scores_for(model_type, state, X)
    return np.asarray(np.stack([prior_baseline, scores]), dtype=np.float64)


def truncate_classifier(state: State, n_lv: int) -> State:
    """Cut a classifier state to ``n_lv`` components (no-op for models without a sweep)."""
    model_type = state.values.get("model_type")
    if state.values.get("tuning_param") is None:
        if n_lv != 1:
            raise ValueError(f"n_lv must be 1, got {n_lv}")
        return state
    if model_type != "pca_lda":
        raise ValueError(f"unknown classifier tuning for model_type {model_type!r}")
    n_fitted = cast(int, state.values["n_components"])
    if not 1 <= n_lv <= n_fitted:
        raise ValueError(f"n_lv must be in 1 ... {n_fitted}, got {n_lv}")
    a = dict(state.arrays)
    a["loadings"] = a["loadings"][:, :n_lv]
    a["sweep_coef"] = a["sweep_coef"][:n_lv, :, :n_lv]
    a["sweep_intercept"] = a["sweep_intercept"][:n_lv, :]
    return State(
        {**state.values, "n_components": n_lv},
        a,
        fitted_rows=state.fitted_rows,
        block_id=state.block_id,
        block_version=state.block_version,
    )
