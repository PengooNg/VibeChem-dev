# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/select/_base.py
# Ported from pengoo variable_selection.py (owner's code, relicensed GPL-3.0-or-later by the author).
"""Shared pieces of the variable-selection blocks (docs/METHODS.md#subset-scorer).

The fitted blocks ``select.vip``, ``select.selectivity_ratio``, ``select.jackknife``,
``select.ipls``, ``select.spa`` and ``select.cars`` share the fixed-segment
cross-validation scorer behind the LV count and the iterative loop, and the ``apply``
layout: ``spectra`` (input columns restricted to ``keep``) and ``scores`` (one row per
input variable: ``axis``, ``score``, ``selected``, plus ``coefficient`` and
``std_error`` for jackknife, ``interval`` for iPLS and ``order`` for SPA). CARS also
keeps its run histories ``run_n_variables`` and ``run_rmsecv`` in the state.
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    FittedRows,
    Param,
    State,
)
from vibechem_core.blocks.model.pls import (
    BLOCK_PLS_COMPONENTS_CAPPED,
    BLOCK_PLS_EQUIVALENT_MLR,
    PLS,
    PLSParams,
    predict_sweep,
)
from vibechem_core.blocks.preprocess import check_axis
from vibechem_core.blocks.select import BLOCK_SELECTION_EMPTY
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES, sampling_units
from vibechem_core.data import Axis, AxisUnit, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning


@dataclass(frozen=True)
class SelectionParams:
    n_components: int = Param(10, min=1, essential=True, control="slider")
    n_components_mode: str = Param(
        "search_max", choices=("search_max", "fixed"), essential=True, control="segmented"
    )
    n_segments: int = Param(10, min=2, control="slider")


def require_y(spectra: SpectralDataset) -> NDArray[np.float64]:
    """The response matrix, else ``BLOCK_INPUT_REQUIREMENT_MISSING``."""
    if spectra.y is None:
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "y"}
        )
    return spectra.y


def require_single_y(spectra: SpectralDataset) -> NDArray[np.float64]:
    """The response matrix when it has exactly one column, else the requirement error."""
    y = spectra.y
    if y is None or y.shape[1] != 1:
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            {"port_id": "spectra", "requirement": "y", "expected": "one column"},
        )
    return y


def restrict_columns(spectra: SpectralDataset, columns: NDArray[np.intp]) -> SpectralDataset:
    """``spectra`` with only the given columns of X and their axis points."""
    return spectra.with_X(
        spectra.X[:, columns],
        axis=Axis(spectra.axis.values[columns], spectra.axis.unit),
    )


def fit_pls(spectra: SpectralDataset, n_lv: int, algorithm: str = "simpls") -> State:
    """Internal fixed-count PLS fit: drop only ``BLOCK_PLS_EQUIVALENT_MLR``, re-emit the rest."""
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        state = PLS().fit(
            spectra, PLSParams(n_components=n_lv, n_components_mode="fixed", algorithm=algorithm)
        )
    for warning in caught:
        if getattr(warning.message, "code", None) == BLOCK_PLS_EQUIVALENT_MLR:
            continue
        warnings.warn(warning.message, warning.category, stacklevel=2)
    return state


class SubsetScorer:
    """RMSECV of variable subsets on fixed venetian-blind segments (METHODS.md#subset-scorer).

    Units are groups when ``spectra.group_ids`` is set, else samples, numbered by first
    appearance; unit ``i`` goes to segment ``i mod M`` with ``M = min(n_segments, n_units)``.
    """

    def __init__(
        self,
        spectra: SpectralDataset,
        n_segments: int,
        n_components: int,
        mode: str,
        *,
        warn_narrow: bool = True,
        algorithm: str = "simpls",
    ) -> None:
        units = sampling_units(spectra, group_aware=True)
        n_units = int(units.max()) + 1 if units.size else 0
        if n_units < 2:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": "n_segments", "reason": "constraint", "constraint": "n_train >= 2"},
            )
        self.spectra = spectra
        self.mode = mode
        self.algorithm = algorithm
        self.n_components = n_components
        self.n_folds = min(n_segments, n_units)
        unit_segment = np.arange(n_units) % self.n_folds
        row_segment = unit_segment[units]
        self.segments: list[tuple[NDArray[np.intp], NDArray[np.intp]]] = []
        for m in range(self.n_folds):
            train = np.flatnonzero(row_segment != m).astype(np.intp)
            val = np.flatnonzero(row_segment == m).astype(np.intp)
            self.segments.append((train, val))
        self.min_train_size = min(int(train.size) for train, _ in self.segments)
        self.warn_narrow = warn_narrow
        self._capped_warned = False

    def score(self, columns: NDArray[np.intp] | list[int]) -> tuple[float, int]:
        """Pooled RMSECV of ``columns`` and the LV count chosen (or ``fixed``)."""
        cols = np.asarray(columns, dtype=np.intp)
        bound = min(self.min_train_size - 1, int(cols.size))
        if bound < 1:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": "n_components", "reason": "constraint", "constraint": "n_train >= 2"},
            )
        if self.mode == "search_max":
            k_lv = min(self.n_components, bound)
            limited_by_train = self.n_components > self.min_train_size - 1
            if (
                self.n_components > bound
                and not self._capped_warned
                and (self.warn_narrow or limited_by_train)
            ):
                self._capped_warned = True
                warnings.warn(
                    VibeChemWarning(
                        BLOCK_PLS_COMPONENTS_CAPPED,
                        {"from": self.n_components, "to": k_lv},
                    ),
                    stacklevel=2,
                )
        else:
            k_lv = self.n_components
            # The iterative loop can leave fewer columns than the fixed count (as pengoo).
            if k_lv > bound and cols.size < self.spectra.n_variables:
                k_lv = bound
                if not self._capped_warned:
                    self._capped_warned = True
                    warnings.warn(
                        VibeChemWarning(
                            BLOCK_PLS_COMPONENTS_CAPPED,
                            {"from": self.n_components, "to": k_lv},
                        ),
                        stacklevel=2,
                    )
        restricted = restrict_columns(self.spectra, cols)
        squared_errors = np.zeros(k_lv, dtype=np.float64)
        count = 0
        for train_pos, val_pos in self.segments:
            train = restricted.subset(train_pos)
            val = restricted.subset(val_pos)
            y_val = require_y(val)
            if cols.size < self.spectra.n_variables and not np.ptp(train.X, axis=0).any():
                # Flat columns explain nothing: the model is the mean of the training rows
                diff = np.repeat((require_y(train).mean(axis=0) - y_val)[np.newaxis], k_lv, axis=0)
            else:
                state = fit_pls(train, k_lv, self.algorithm)
                diff = predict_sweep(state, val)[1:] - y_val[np.newaxis, :, :]
            squared_errors += (diff**2).sum(axis=(1, 2))
            count += int(y_val.size)
        rmsecv = np.sqrt(squared_errors / count)
        if self.mode == "search_max":
            best = int(np.argmin(rmsecv))
            return float(rmsecv[best]), best + 1
        return float(rmsecv[-1]), k_lv


def check_selection(keep: NDArray[np.int64], method: str) -> None:
    """``BLOCK_SELECTION_EMPTY`` when no column was kept."""
    if keep.size == 0:
        raise BlockInputError(BLOCK_SELECTION_EMPTY, {"port_id": "spectra", "method": method})


def apply_selection(
    spectra: SpectralDataset,
    state: State,
    *,
    step: str,
    extra: tuple[str, ...] = (),
) -> dict[str, Any]:
    """Shared ``apply``: restrict columns to ``keep`` and build the per-variable table."""
    fitted_axis = Axis(state.arrays["axis"], cast(AxisUnit, state.values["axis_unit"]))
    check_axis("spectra", spectra.axis, fitted_axis)
    if np.isnan(spectra.X).any():
        raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
    keep = state.arrays["keep"]
    axis_values = state.arrays["axis"]
    out = spectra.with_X(
        spectra.X[:, keep],
        axis=Axis(axis_values[keep], fitted_axis.unit),
        step=step,
    )
    selected = np.zeros(int(axis_values.size), dtype=bool)
    selected[keep] = True
    table: dict[str, NDArray[Any]] = {
        "axis": axis_values,
        "score": state.arrays["score"],
        "selected": selected,
    }
    for name in extra:
        table[name] = state.arrays[name]
    return {"spectra": out, "scores": table}


def selection_state(
    spectra: SpectralDataset,
    method: str,
    n_lv: int | None,
    keep: NDArray[np.int64],
    arrays: dict[str, NDArray[Any]],
) -> State:
    """State with the shared values (``method``, ``axis_unit``, and ``n_lv`` when not None)."""
    values: dict[str, Any] = {"method": method, "axis_unit": spectra.axis.unit}
    if n_lv is not None:
        values["n_lv"] = int(n_lv)
    return State(
        values,
        {
            "axis": spectra.axis.values.astype(np.float64),
            "keep": keep.astype(np.int64),
            **arrays,
        },
        fitted_rows=FittedRows.from_spectra(spectra),
    )
