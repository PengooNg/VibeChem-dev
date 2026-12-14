# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/data/interpolate.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/__init__.py
# (Interpolate, InterpolateToDomain) and preprocess/utils.py (interp1d_with_unknowns_*)
# at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; the target axis is the
# axis of a second Spectra input or a linspace; descending axes are sorted for the
# interpolation and the target order is kept.
"""
Block:          Interpolate / resample spectra to a new axis
Class:          data
Ports:          in  -> spectra     : Spectra
                in  -> target_axis : Spectra (optional, axis only)
                out -> spectra     : Spectra
Reference:      — (behaviour as orange-spectroscopy ``Interpolate``)
METHODS:        docs/METHODS.md#interpolate
Implementation: port of osp Interpolate on SciPy ``interp1d``
Fitted:         No
Reviewer:       Quan

NaN source points split a spectrum into valid segments (the osp behaviour):
target points are only interpolated inside a segment; points outside every
segment follow ``fill_mode`` (see METHODS.md#interpolate).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from scipy.interpolate import interp1d  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import BLOCK_INPUT_AXIS_MISMATCH, BLOCK_PARAM_INVALID, Block, Param, port
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError


@dataclass(frozen=True)
class InterpolateParams:
    target: str = Param("second_input", choices=("second_input", "linspace"))
    start: float = Param(0.0, visible_if=("target", ("linspace",)))
    stop: float = Param(1.0, visible_if=("target", ("linspace",)))
    n_points: int = Param(2, min=2, visible_if=("target", ("linspace",)))
    kind: str = Param("linear", choices=("linear", "nearest", "cubic"))
    fill_mode: str = Param("nan", choices=("extrapolate", "nan", "edge"))


def _describe(axis: Axis) -> str:
    values = axis.values
    return f"{axis.p} points, {values[0]:g} to {values[-1]:g} {axis.unit}"


def _segments(
    x: NDArray[np.float64], y: NDArray[np.float64]
) -> list[tuple[NDArray[np.float64], NDArray[np.float64]]]:
    """Contiguous runs of non-NaN points of one spectrum (``x`` already sorted)."""
    segments: list[tuple[NDArray[np.float64], NDArray[np.float64]]] = []
    start: int | None = None
    for i, ok in enumerate(~np.isnan(y)):
        if ok and start is None:
            start = i
        elif not ok and start is not None:
            segments.append((x[start:i], y[start:i]))
            start = None
    if start is not None:
        segments.append((x[start:], y[start:]))
    return segments


def _seg_kind(kind: str, n_points: int) -> str:
    """A segment of 2-3 points cannot carry a cubic: fall back to linear there."""
    return "linear" if kind == "cubic" and n_points < 4 else kind


def _interp_row(
    x: NDArray[np.float64],
    y: NDArray[np.float64],
    x_new: NDArray[np.float64],
    kind: str,
    fill_mode: str,
) -> NDArray[np.float64]:
    """Interpolate one spectrum at ``x_new`` (both axes sorted ascending)."""
    segments = _segments(x, y)
    result = np.full(x_new.shape, np.nan)
    if not segments:
        return result
    assigned = np.zeros(x_new.shape, dtype=bool)
    fitted: list[tuple[NDArray[np.float64], NDArray[np.float64], object, object]] = []
    for sx, sy in segments:
        if sx.size == 1:
            hit = x_new == sx[0]
            result[hit] = sy[0]
            assigned |= hit
            fitted.append((sx, sy, None, None))
            continue
        seg_kind = _seg_kind(kind, sx.size)
        inside_fn = interp1d(
            sx, sy, kind=seg_kind, bounds_error=False, fill_value=np.nan, assume_sorted=True
        )
        extrap_fn = interp1d(
            sx,
            sy,
            kind=seg_kind,
            bounds_error=False,
            fill_value="extrapolate",  # pyright: ignore[reportArgumentType]  (stub: fill_value is float)
            assume_sorted=True,
        )
        inside = (x_new >= sx[0]) & (x_new <= sx[-1])
        result[inside] = inside_fn(x_new[inside])
        assigned |= inside
        fitted.append((sx, sy, inside_fn, extrap_fn))
    if fill_mode == "nan" or assigned.all():
        return result
    # Outside every segment: the nearest segment (by interval distance) decides.
    for idx in np.flatnonzero(~assigned):
        xt = float(x_new[idx])
        sx, sy, _, extrap_fn = min(
            fitted,
            key=lambda s: (
                0.0 if s[0][0] <= xt <= s[0][-1] else min(abs(xt - s[0][0]), abs(xt - s[0][-1]))
            ),
        )
        if fill_mode == "edge":
            result[idx] = sy[0] if xt < sx[0] else sy[-1]
        elif extrap_fn is not None:
            result[idx] = extrap_fn(xt)  # type: ignore[operator]
        else:  # a lone known point extrapolates as a constant
            result[idx] = sy[0]
    return result


class Interpolate(Block):
    block_id = "data.interpolate"
    version = "1.0.0"
    icon = "glyph-interpolate"
    fitted = False
    inputs = (
        port("spectra", "Spectra"),
        port("target_axis", "Spectra", required=False),
    )
    outputs = (port("spectra", "Spectra"),)
    params_type = InterpolateParams

    def apply(
        self,
        spectra: SpectralDataset,
        params: InterpolateParams,
        target_axis: SpectralDataset | None = None,
    ) -> SpectralDataset:
        # Step 1: the target axis — from the second input, or a linspace
        if params.target == "second_input":
            if target_axis is None:
                raise ParamError(
                    BLOCK_PARAM_INVALID, {"param_id": "target", "reason": "constraint"}
                )
            if target_axis.axis.unit != spectra.axis.unit:
                raise BlockInputError(
                    BLOCK_INPUT_AXIS_MISMATCH,
                    {
                        "port_id": "target_axis",
                        "expected": _describe(spectra.axis),
                        "found": _describe(target_axis.axis),
                    },
                )
            new_axis = target_axis.axis.values
        else:
            new_axis = np.linspace(params.start, params.stop, params.n_points)
        steps = np.diff(new_axis)
        if not ((steps > 0).all() or (steps < 0).all()):
            raise ParamError(BLOCK_PARAM_INVALID, {"param_id": "target", "reason": "constraint"})
        if spectra.axis.p < 2:
            raise ParamError(BLOCK_PARAM_INVALID, {"param_id": "spectra", "reason": "constraint"})

        # Step 2: sort both axes ascending, interpolate row by row, keep target order
        order = np.argsort(spectra.axis.values)
        x_sorted = spectra.axis.values[order]
        target_order = np.argsort(new_axis)
        target_sorted = new_axis[target_order]
        X_new = np.empty((spectra.n_samples, target_sorted.size), dtype=np.float64)
        for i in range(spectra.n_samples):
            X_new[i] = _interp_row(
                x_sorted,
                spectra.X[i][order],
                target_sorted,
                params.kind,
                params.fill_mode,
            )
        X_new = X_new[:, np.argsort(target_order)]

        # Step 3: return on the target axis (unit of the input / second input)
        step = (
            f"Interpolate(target={params.target}, kind={params.kind}, "
            f"fill={params.fill_mode}, points={new_axis.size})"
        )
        return spectra.with_X(X_new, axis=Axis(new_axis, spectra.axis.unit), step=step)
