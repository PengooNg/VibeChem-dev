# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/model/simca.py
"""
Block:          SIMCA (soft independent modelling of class analogy)
Class:          model
Ports:          in  -> spectra     : Spectra (requires classes)
                in  -> y          : Table (optional; classes by its own wire, matched by sample_id)
                out -> predictions : Table
                out -> model       : Model
Reference:      Wold (1976), Pattern Recognit. 8(3), 127-139;
                Pomerantsev (2008), J. Chemom. 22(11-12), 601-609;
                Kucheryavskiy, Rodionova & Pomerantsev (2024), J. Chemom. 38(7), e3556;
                Jackson & Mudholkar (1979), Technometrics 21(3), 341-349;
                Tracy, Young & Mason (1992), J. Qual. Technol. 24(2), 88-95
METHODS:        docs/METHODS.md#simca
Implementation: own NumPy/SciPy code on ``explore.pca`` per class + ``scipy.stats.chi2``
Fitted:         Yes (one PCA model per class, moments and critical values learned in ``fit``)
Reviewer:       Quan

One PCA model is fitted per class on that class's training rows only; a sample is a member
of class ``g`` when its relative distance ``d < 1`` (data-driven DD-SIMCA by default, or
the classic T²/Q limits). A sample can be a member of no class, one or several. Predictions
have the columns ``row_index``, ``sample_id``, ``class_pred``, ``score_<class>``,
``member_<class>`` (bool), ``t2_<class>`` and ``q_<class>`` (DATA_MODEL.md §4.2).
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from typing import Any, ClassVar, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, State, port
from vibechem_core.blocks.explore.pca import (
    BLOCK_PCA_Q_LIMIT_APPROXIMATED,
    PCA,
    PCAParams,
)
from vibechem_core.blocks.model._classify import (
    class_data,
    class_distances,
    class_priors,
    classifier_state,
    simca_distances,
)
from vibechem_core.blocks.model._external_y import Table, attach_external_y
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import WARNINGS_LOCK, BlockInputError, ParamError, VibeChemWarning

# Warning: n_components was above a class's n_max = min(n_class - 2, p - 1) and was capped.
BLOCK_SIMCA_COMPONENTS_CAPPED = "BLOCK_SIMCA_COMPONENTS_CAPPED"
# Warning: a class model rejects far more of its own left-out rows than ``alpha``.
BLOCK_SIMCA_REJECTS_OWN = "BLOCK_SIMCA_REJECTS_OWN"

# The self-check (METHODS.md#simca): up to this many rows of a class, in this many segments; it
# warns this far above alpha, when chance gives that many rejections in under 1 % of the cases.
_CHECKED_ROWS = 100
_SEGMENTS = 5
_MARGIN = 0.10
_CHANCE = 0.01


@dataclass(frozen=True)
class SIMCAParams:
    n_components: int = Param(3, min=1, essential=True, control="slider")
    acceptance: str = Param(
        "dd_simca", choices=("dd_simca", "classic"), essential=True, control="segmented"
    )
    alpha: float = Param(0.05, min=0.0001, max=0.5, essential=True, control="slider")


class SIMCA(Block):
    block_id = "model.simca"
    version = "1.0.0"
    icon = "glyph-simca"
    references = (
        "wold1976simca",
        "pomerantsev2008ddsimca",
        "kucheryavskiy2024ddsimca",
        "jackson1979q",
        "tracy1992t2",
    )
    fitted = True
    cost = "heavy"
    inputs = (
        port("spectra", "Spectra", requires=("classes",)),
        port("y", "Table", required=False),
    )
    outputs = (port("predictions", "Table"), port("model", "Model"))
    params_type = SIMCAParams
    implementation = ("own", "explore.pca per class + scipy.stats.chi2")
    tuning_param: ClassVar[str | None] = None

    def fit(
        self,
        spectra: SpectralDataset,
        params: SIMCAParams,
        y: SpectralDataset | Table | None = None,
    ) -> State:
        spectra = attach_external_y(spectra, y, target="classes")
        # Step 1: Check class labels, finite X and at least three training rows per class
        X, codes, names, _ = class_data(spectra, min_per_class=3)
        G = len(names)
        p = X.shape[1]

        # Step 2: per class, cap A at min(n_g - 2, p - 1) and fit the class model (steps 3-4)
        arrays: dict[str, NDArray[Any]] = {"priors": class_priors(codes, G)}
        limits: list[dict[str, float]] = []
        class_n_components: list[int] = []
        class_n_train: list[int] = []
        for g in range(G):
            sub = spectra.subset(np.flatnonzero(codes == g))
            n_g = sub.n_samples
            a_g = min(params.n_components, n_g - 2, p - 1)
            if a_g < params.n_components:
                warnings.warn(
                    VibeChemWarning(
                        BLOCK_SIMCA_COMPONENTS_CAPPED,
                        {"class_name": names[g], "from": params.n_components, "to": a_g},
                    ),
                    stacklevel=2,
                )
            fitted, limit = _class_model(sub, a_g, params)
            arrays |= {f"{name}_{g}": values for name, values in fitted.items()}
            limits.append(limit)
            class_n_components.append(a_g)
            class_n_train.append(n_g)

            # Step 5: a class of few samples checks itself on rows it was not fitted on
            rejected = _own_rejections(sub, a_g, params)
            if rejected is not None:
                warnings.warn(
                    VibeChemWarning(
                        BLOCK_SIMCA_REJECTS_OWN,
                        {
                            "class_name": names[g],
                            "percent": round(100 * rejected / n_g),
                            "expected": round(100 * params.alpha, 2),
                            "n": n_g,
                        },
                    ),
                    stacklevel=2,
                )

        return classifier_state(
            spectra,
            names,
            model_type="simca",
            tuning_param=None,
            n_components=params.n_components,
            arrays={
                **arrays,
                **{name: np.array([limit[name] for limit in limits]) for name in limits[0]},
            },
            extra_values={
                "acceptance": params.acceptance,
                "alpha": params.alpha,
                "class_n_components": class_n_components,
                "class_n_train": class_n_train,
            },
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: SIMCAParams,  # noqa: ARG002  (everything needed is in the state)
        state: State,
        y: SpectralDataset | Table | None = None,  # noqa: ARG002  (only fit needs targets)
    ) -> dict[str, NDArray[Any]]:
        # Step 6: T² and Q of every row against every class model
        t2, q, d = simca_distances(state, spectra)
        # Step 7: relative distance d, member flags (d < 1), scores 1 - d
        scores = 1.0 - d
        classes = cast(list[str], state.values["classes"])
        # Step 8: class_pred = class with the largest score (ties -> lowest index)
        table: dict[str, NDArray[Any]] = {
            "row_index": spectra.row_index,
            "sample_id": np.asarray(spectra.sample_ids, dtype=np.str_),
            "class_pred": np.asarray(classes, dtype=np.str_)[scores.argmax(axis=1)],
        }
        for g, c in enumerate(classes):
            table[f"score_{c}"] = scores[:, g]
        for g, c in enumerate(classes):
            table[f"member_{c}"] = scores[:, g] > 0
        for g, c in enumerate(classes):
            table[f"t2_{c}"] = t2[:, g]
        for g, c in enumerate(classes):
            table[f"q_{c}"] = q[:, g]
        return table


def _dof(u0: float, var: float) -> float:
    with np.errstate(divide="ignore"):
        ratio = np.inf if var == 0 else 2.0 * u0**2 / var
    return float(np.clip(np.round(ratio), 1, 250))


def _class_model(
    sub: SpectralDataset, n_components: int, params: SIMCAParams
) -> tuple[dict[str, NDArray[Any]], dict[str, float]]:
    """The PCA of one class (mean, loadings, eigenvalues) and what its acceptance rule needs."""
    from scipy import stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

    pca_params = PCAParams(n_components=n_components, confidence=1 - params.alpha)
    if params.acceptance == "dd_simca":
        with WARNINGS_LOCK, warnings.catch_warnings(record=True) as recorded:
            warnings.simplefilter("always")
            pca_state = PCA().fit(sub, pca_params)
        for w in recorded:
            message = w.message
            if (
                isinstance(message, VibeChemWarning)
                and message.code == BLOCK_PCA_Q_LIMIT_APPROXIMATED
            ):
                continue
            warnings.warn(message, stacklevel=2)
    else:
        pca_state = PCA().fit(sub, pca_params)

    # Step 3: T² and Q of the class's training rows from the PCA block's apply
    tr = PCA().apply(sub, PCAParams(), pca_state)
    h = np.asarray(tr["t2"], dtype=np.float64)
    q = np.asarray(tr["q"], dtype=np.float64)

    # Step 4: h0, N_h, q0, N_q and the critical value f_crit
    h0, q0 = float(h.mean()), float(q.mean())
    n_h, n_q = _dof(h0, float(h.var(ddof=1))), _dof(q0, float(q.var(ddof=1)))
    f_crit = float(stats.chi2.ppf(1 - params.alpha, n_h + n_q))  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]
    fitted = {
        name: np.asarray(pca_state.arrays[name], dtype=np.float64)
        for name in ("mean", "loadings", "eigenvalues")
    }
    return fitted, {
        "h0": h0, "n_h": n_h, "q0": q0, "n_q": n_q, "f_crit": f_crit,
        "t2_limit": cast(float, pca_state.values["t2_limit_new"]),
        "q_limit": cast(float, pca_state.values["q_limit"]),
    }  # fmt: skip


def _own_rejections(sub: SpectralDataset, n_components: int, params: SIMCAParams) -> int | None:
    """How many rows of a class its model rejects when they are left out, or ``None`` when that
    is not clearly more than ``alpha`` promises (or cannot be told).

    The limits come from the training rows, which lie closer to the model than new ones do. With
    few rows the difference is large, and it depends on the data, not on their number alone.
    """
    from scipy import stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

    n = sub.n_samples
    if n > _CHECKED_ROWS:
        return None
    # replicates are left out together, else the model has seen their like
    labels = sub.group_ids or [""] * n
    units: dict[str | int, int] = {}
    segment = (
        np.array([units.setdefault(g or i, len(units)) for i, g in enumerate(labels)]) % _SEGMENTS
    )
    rejected = 0
    for s in range(_SEGMENTS):
        out = segment == s
        if not out.any():
            continue
        train = sub.subset(np.flatnonzero(~out))
        if train.n_samples < n_components + 2:
            return None
        try:
            with WARNINGS_LOCK, warnings.catch_warnings():
                warnings.simplefilter("ignore")
                fitted, limit = _class_model(train, n_components, params)
        except (BlockInputError, ParamError):  # the rows that are left span fewer components
            return None
        one = State(
            {
                "classes": ["own"],
                "acceptance": params.acceptance,
                "axis_unit": sub.axis.unit,
                "class_n_components": [n_components],
                "class_n_train": [train.n_samples],
            },
            {"axis": sub.axis.values}
            | {f"{name}_0": values for name, values in fitted.items()}
            | {name: np.array([value]) for name, value in limit.items()},
        )
        _, _, d = class_distances(one, sub.X[out])
        rejected += int((d[:, 0] >= 1.0).sum())
    chance = float(stats.binom.sf(rejected - 1, n, params.alpha))  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]
    return rejected if rejected / n > params.alpha + _MARGIN and chance < _CHANCE else None
