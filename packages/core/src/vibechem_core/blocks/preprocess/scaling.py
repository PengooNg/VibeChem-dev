# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/scaling.py
"""
Block:          Scale (one block, five methods) and the separate mean-centring, autoscaling,
                Pareto and range scaling blocks (column scalings)
Class:          preprocess
Ports:          in  -> spectra   : Spectra
                out -> spectra   : Spectra
                out -> transform : Transform
Reference:      van den Berg et al. (2006), BMC Genomics 7, 142
METHODS:        docs/METHODS.md#mean-centre, #autoscale, #pareto, #range-scale, #shift-scale,
                #y-scaling, #scale
Implementation: own NumPy code (StandardScaler uses ddof 0, METHODS.md N2)
Fitted:         Yes (column means and SDs learned in ``fit`` from training rows only)
Reviewer:       Quan

The four separate blocks share one implementation: x~ = (x - mean) / spread with spread = s**power,
s the training column SD (ddof 1) and power 0 (mean-centring), 1 (autoscaling) or 0.5
(Pareto), or spread = max - min of the training column (range scaling). The ``# Step``
numbers follow METHODS.md#autoscale; mean-centring skips Steps 2-3. ``target = y`` scales the responses instead of X
(METHODS.md#y-scaling); :func:`inverse_y` maps scaled predictions back to original Y units.

``preprocess.scale`` offers the four as ``method`` and adds ``shift_scale`` (scale * x +
offset, METHODS.md#shift-scale), which learns nothing from the rows. The separate blocks stay
registered so saved projects keep running.
"""

from __future__ import annotations

import warnings
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import ClassVar, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    Block,
    Param,
    State,
    port,
)
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_COLUMNS, check_axis
from vibechem_core.blocks.preprocess.shift_scale import shift_and_scale
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, AxisUnit, SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam, ParamError, VibeChemWarning


@dataclass(frozen=True)
class ScalingParams:
    target: str = Param("X", choices=("X", "y"), essential=True, control="segmented", preview=True)


class _ColumnScaling(Block):
    version = "1.0.0"
    references = ("vandenberg2006scaling",)
    fitted = True
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"), port("transform", "Transform"))
    params_type = ScalingParams
    power: ClassVar[float]

    def fit(self, spectra: SpectralDataset, params: ScalingParams) -> State:
        values = spectra.X if params.target == "X" else _training_y(spectra)

        # Step 1: Column means of the training rows
        mean = values.mean(axis=0)

        # Step 2: Column spread (SD with ddof 1 raised to ``power``, or the range). Step 3: a
        # column whose training values are all equal (also n = 1) gets scale 1, with a warning (N3)
        scale = np.ones_like(mean)
        if self.power:
            flat = np.ptp(values, axis=0) == 0
            if flat.any():
                columns: list[ErrorParam] = [int(j) for j in np.flatnonzero(flat)]
                warnings.warn(
                    VibeChemWarning(BLOCK_CONSTANT_COLUMNS, {"columns": columns}), stacklevel=2
                )
            scale[~flat] = self._spread(values[:, ~flat])

        return _state(spectra, params.target, {"mean": mean, "scale": scale})

    def _spread(self, values: NDArray[np.float64]) -> NDArray[np.float64]:
        return values.std(axis=0, ddof=1) ** self.power

    def apply(
        self,
        spectra: SpectralDataset,
        params: ScalingParams,  # noqa: ARG002  (the target is read from the state)
        state: State,
    ) -> SpectralDataset:
        step = f"{type(self).__name__}(target={state.values['target']})"
        return _rescale(spectra, state, lambda values: _standardise(values, state), step)


class MeanCentre(_ColumnScaling):
    block_id = "preprocess.mean_centre"
    icon = "glyph-mean-centre"
    power = 0.0


class Autoscale(_ColumnScaling):
    block_id = "preprocess.autoscale"
    icon = "glyph-autoscale"
    power = 1.0


class Pareto(_ColumnScaling):
    block_id = "preprocess.pareto"
    icon = "glyph-pareto"
    power = 0.5


class RangeScale(_ColumnScaling):
    block_id = "preprocess.range_scale"
    icon = "glyph-range-scale"
    power = 1.0  # any non-zero value: the spread is the range, not a power of the SD

    def _spread(self, values: NDArray[np.float64]) -> NDArray[np.float64]:
        return np.ptp(values, axis=0)


@dataclass(frozen=True)
class ScaleParams:
    method: str = Param(
        "autoscale",
        choices=("mean_centre", "autoscale", "pareto", "range_scale", "shift_scale"),
        essential=True,
        control="segmented",
        preview=True,
    )
    target: str = Param("X", choices=("X", "y"), essential=True, control="segmented", preview=True)
    offset: float = Param(
        0.0, visible_if=("method", ("shift_scale",)), essential=True, preview=True
    )
    scale: float = Param(1.0, visible_if=("method", ("shift_scale",)), essential=True, preview=True)


class Scale(Block):
    block_id = "preprocess.scale"
    version = "1.0.0"
    icon = "glyph-autoscale"
    references = ("vandenberg2006scaling",)
    fitted = True
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"), port("transform", "Transform"))
    params_type = ScaleParams

    def fit(self, spectra: SpectralDataset, params: ScaleParams) -> State:
        # Steps 1-3: training statistics of the chosen column scaling
        if params.method != "shift_scale":
            return _COLUMN_SCALINGS[params.method]().fit(spectra, ScalingParams(params.target))

        # Shift and scale has no statistics; for y keep its inverse as a mean and a scale:
        # (z - offset) / scale = z * (1 / scale) + (-offset / scale)
        if params.target == "X":
            return _state(spectra, "X", {})
        with np.errstate(divide="ignore", over="ignore", invalid="ignore"):
            inverse = np.array([1.0, params.offset]) / params.scale
        if not np.isfinite(inverse).all():
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": "scale", "reason": "constraint", "constraint": "scale != 0"},
            )
        y = _training_y(spectra)
        k = y.shape[1]
        arrays = {
            "mean": np.full(k, -params.offset / params.scale),
            "scale": np.full(k, 1.0 / params.scale),
            # not centred, so a model needs the scaled training y to tell it from a raw one
            "y_scaled": shift_and_scale(y, params.scale, params.offset),
        }
        state = _state(spectra, "y", arrays)
        return State({**state.values, "method": "shift_scale"}, arrays)

    def apply(self, spectra: SpectralDataset, params: ScaleParams, state: State) -> SpectralDataset:
        step = f"Scale(method={params.method}, target={state.values['target']}"

        # Step 4: (values - training mean) / training scale, or scale * values + offset
        if params.method != "shift_scale":
            return _rescale(spectra, state, lambda values: _standardise(values, state), f"{step})")
        return _rescale(
            spectra,
            state,
            lambda values: shift_and_scale(values, params.scale, params.offset),
            f"{step}, offset={params.offset}, scale={params.scale})",
        )


_COLUMN_SCALINGS: dict[str, type[_ColumnScaling]] = {
    "mean_centre": MeanCentre,
    "autoscale": Autoscale,
    "pareto": Pareto,
    "range_scale": RangeScale,
}


def inverse_y(state: State, y_scaled: NDArray[np.float64]) -> NDArray[np.float64]:
    """Map scaled responses (e.g. predictions, shape (n, k)) back to original Y units."""
    if state.values["target"] != "y":
        raise ValueError("inverse_y needs the state of a scaling block fitted with target = y")
    k = state.arrays["scale"].size
    if y_scaled.ndim != 2 or y_scaled.shape[1] != k:  # (n, 1) would broadcast to (n, k)
        raise ValueError(f"inverse_y expects shape (n, {k}), got {y_scaled.shape}")
    return y_scaled * state.arrays["scale"] + state.arrays["mean"]


def _y(spectra: SpectralDataset, expected: list[str] | None) -> NDArray[np.float64]:
    """``spectra.y``; ``BLOCK_INPUT_REQUIREMENT_MISSING`` when absent or when its columns
    differ from the fitted ``expected`` ones (a k = 1 y would broadcast silently)."""
    if spectra.y is None or (expected is not None and list(spectra.y_columns) != expected):
        params: dict[str, ErrorParam] = {"port_id": "spectra", "requirement": "y"}
        if expected is not None:
            params["expected"] = ", ".join(expected)
        raise BlockInputError(BLOCK_INPUT_REQUIREMENT_MISSING, params)
    return spectra.y


def _training_y(spectra: SpectralDataset) -> NDArray[np.float64]:
    """``spectra.y`` to learn from: one empty cell would empty the whole scaled column."""
    y = _y(spectra, None)
    if np.isnan(y).any():
        raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
    return y


def _state(spectra: SpectralDataset, target: str, arrays: dict[str, NDArray[np.float64]]) -> State:
    if target == "X":
        return State(
            {"target": "X", "axis_unit": spectra.axis.unit},
            {**arrays, "axis": spectra.axis.values},
        )
    return State({"target": "y", "y_columns": list(spectra.y_columns)}, arrays)


def _standardise(values: NDArray[np.float64], state: State) -> NDArray[np.float64]:
    # Step 4: (values - training mean) / training scale
    return (values - state.arrays["mean"]) / state.arrays["scale"]


def _rescale(
    spectra: SpectralDataset,
    state: State,
    formula: Callable[[NDArray[np.float64]], NDArray[np.float64]],
    step: str,
) -> SpectralDataset:
    """``formula`` on X or y, whichever ``state`` was fitted on, checked against the state."""
    if state.values["target"] == "X":
        fitted_axis = Axis(state.arrays["axis"], cast(AxisUnit, state.values["axis_unit"]))
        check_axis("spectra", spectra.axis, fitted_axis)
        return spectra.with_X(formula(spectra.X), step=step)
    y = _y(spectra, cast(list[str], state.values["y_columns"]))
    return replace(spectra, y=formula(y), history=(*spectra.history, step))
