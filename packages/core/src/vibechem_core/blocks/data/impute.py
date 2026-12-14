# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/data/impute.py
"""
Block:          Missing values: detect, remove, impute
Class:          data
Ports:          in  -> spectra : Spectra
                out -> spectra   : Spectra
                out -> transform : Transform
Reference:      scikit-learn ``SimpleImputer`` (imputation fitting)
METHODS:        docs/METHODS.md#impute
Implementation: wrap scikit-learn ``SimpleImputer``; statistics kept in ``State``
Fitted:         Yes (imputation statistics learned in ``fit`` from training rows only)
Reviewer:       Quan

``action`` selects the handling: ``impute`` fills NaN in X with the per-column
statistic fitted on the training rows, ``remove_rows``/``remove_columns`` drop
the rows/columns holding NaN, ``error`` rejects data with any missing value
(``BLOCK_MISSING_VALUES``). y and metadata are not touched.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import cast

import numpy as np
from sklearn.impute import SimpleImputer  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, State, port
from vibechem_core.blocks.preprocess import check_axis
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, AxisUnit, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError


@dataclass(frozen=True)
class ImputeParams:
    action: str = Param("impute", choices=("impute", "remove_rows", "remove_columns", "error"))
    strategy: str = Param(
        "mean",
        choices=("mean", "median", "most_frequent", "constant"),
        visible_if=("action", ("impute",)),
    )
    fill_value: float = Param(0.0, visible_if=("strategy", ("constant",)))


class Impute(Block):
    block_id = "data.impute"
    version = "1.0.0"
    icon = "glyph-impute"
    references = ("pedregosa2011sklearn",)
    fitted = True
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"), port("transform", "Transform"))
    params_type = ImputeParams

    def fit(self, spectra: SpectralDataset, params: ImputeParams) -> State:
        # Step 1: only the impute action learns anything — the per-column
        # statistics of the training rows (keep_empty_features keeps all-NaN
        # columns, whose statistic stays NaN)
        if params.action != "impute":
            return State({"action": params.action})
        imputer = SimpleImputer(
            strategy=params.strategy,
            fill_value=params.fill_value if params.strategy == "constant" else None,
            keep_empty_features=True,
        )
        imputer.fit(spectra.X)  # pyright: ignore[reportUnknownMemberType]
        fill = np.asarray(imputer.statistics_, dtype=np.float64)  # pyright: ignore[reportUnknownVariableType]
        if params.strategy != "constant":
            # scikit-learn fills an all-NaN training column with 0; keep it missing instead
            fill[np.isnan(spectra.X).all(axis=0)] = np.nan
        return State(
            {
                "action": "impute",
                "strategy": params.strategy,
                "axis_unit": spectra.axis.unit,
            },
            {"fill": fill, "axis": spectra.axis.values},
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: ImputeParams,  # noqa: ARG002  (the action is read from the state)
        state: State,
    ) -> SpectralDataset:
        X = spectra.X
        nan_mask = np.isnan(X)
        action = state.values["action"]

        if action == "error":
            if nan_mask.any():
                raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
            return spectra.with_X(X, step="Impute(action=error, missing=0)")

        # Step 2: the requested handling of the missing values
        if action == "remove_rows":
            keep = np.flatnonzero(~nan_mask.any(axis=1))
            if keep.size == 0:
                raise ParamError(
                    BLOCK_PARAM_INVALID, {"param_id": "action", "reason": "constraint"}
                )
            step = f"Impute(action=remove_rows, removed={spectra.n_samples - keep.size})"
            return replace(spectra.subset(keep), history=(*spectra.history, step))
        if action == "remove_columns":
            keep_cols = ~nan_mask.any(axis=0)
            if not keep_cols.any():
                raise ParamError(
                    BLOCK_PARAM_INVALID, {"param_id": "action", "reason": "constraint"}
                )
            axis = Axis(spectra.axis.values[keep_cols], spectra.axis.unit)
            step = f"Impute(action=remove_columns, removed={int((~keep_cols).sum())})"
            return spectra.with_X(X[:, keep_cols], axis=axis, step=step)

        # action == "impute": fill with the training statistics, nothing else
        fitted_axis = Axis(state.arrays["axis"], cast(AxisUnit, state.values["axis_unit"]))
        check_axis("spectra", spectra.axis, fitted_axis)
        fill = state.arrays["fill"]
        actually_filled = np.sum(nan_mask & ~np.isnan(fill))
        X_new = np.where(nan_mask, fill, X)
        step = f"Impute(strategy={state.values['strategy']}, imputed={int(actually_filled)})"
        return spectra.with_X(X_new, step=step)
