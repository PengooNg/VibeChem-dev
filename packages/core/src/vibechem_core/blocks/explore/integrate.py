# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/explore/integrate.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/integrate.py
# (Integrate, IntegrateFeature*) and preprocess/utils.py (edge_baseline) at commit
# df9246d7d6d7537b18ef5852e30c6ce212ebc92c (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table/Qt/bottleneck plumbing replaced by SpectralDataset, NumPy,
# SciPy trapezoid and a Table output; NaN interpolation dropped (METHODS.md N1);
# empty band ranges raise BLOCK_PARAM_INVALID instead of returning NaN; so do an area over a
# single point and a value_at outside the axis. Areas leave out the gap of a cut.
"""
Block:          Band integration (area, peak height, peak position, value at x)
Class:          explore
Ports:          in  -> spectra  : Spectra
                out -> features : Table
Reference:      Virtanen et al. (2020), Nat. Methods 17, 261-272 (SciPy trapezoid)
METHODS:        docs/METHODS.md#integrate
Implementation: port of Orange-Spectroscopy (GPL-3.0-or-later) ``Integrate`` on
                ``scipy.integrate.trapezoid`` and NumPy (THIRD_PARTY.md)
Fitted:         No (row-wise feature extraction per spectrum; safe inside CV)
Reviewer:       Quan

Computes one scalar feature per spectrum for each ``(low, high)`` band in ``ranges``:
- ``area_baseline``: trapezoidal area above the linear edge-to-edge baseline
- ``area_baseline_abs``: trapezoidal area of ``|y - baseline|``
- ``area_separate_baseline``: trapezoidal area above a straight baseline anchored at ``baseline_ranges``
- ``area_zero``: trapezoidal area above ``y = 0``
- ``peak_height_baseline`` / ``peak_height_zero``: maximum height above baseline / zero
- ``peak_position_baseline`` / ``peak_position_zero``: axis value at that maximum
- ``value_at``: intensity at the axis point closest to the midpoint of ``(low, high)``, cut to
  the axis first; a band outside the axis may lie at most one axis step away

Descending axes (e.g. wavenumbers in cm^-1) are sorted ascending before slicing and
integration so areas are positive regardless of axis direction.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, WavelengthRanges, port
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import SpectralDataset
from vibechem_core.data.axis import gap_steps
from vibechem_core.errors import BlockInputError, ParamError

METHODS = (
    "area_baseline",
    "area_baseline_abs",
    "area_separate_baseline",
    "area_zero",
    "peak_height_baseline",
    "peak_height_zero",
    "peak_position_baseline",
    "peak_position_zero",
    "value_at",
)
_BASELINE_METHODS = frozenset(
    {"area_baseline", "area_baseline_abs", "peak_height_baseline", "peak_position_baseline"}
)


_AREA_METHODS = frozenset(
    {"area_baseline", "area_baseline_abs", "area_separate_baseline", "area_zero"}
)


@dataclass(frozen=True)
class IntegrateParams:
    method: str = Param("area_baseline", choices=METHODS, essential=True)
    ranges: WavelengthRanges = Param(  # noqa: RUF009
        ((-1e9, 1e9),), essential=True, control="range_on_spectrum"
    )
    baseline_ranges: WavelengthRanges = Param(  # noqa: RUF009
        ((-1e9, 1e9),),
        visible_if=("method", ("area_separate_baseline",)),
        essential=True,
        control="range_on_spectrum",
    )


def nearest_point(axis: NDArray[np.float64], target: float, param_id: str) -> int:
    """Position of the axis point closest to ``target`` (also used by the ``stats.*`` blocks).

    ``BLOCK_PARAM_INVALID`` when ``target`` lies more than one axis step outside the axis (the
    step at that end; a one-point axis has none) or inside a region that was cut out (the step
    next to it), relative tolerance 1e-9 as in ``check_axis``.
    """
    idx = int(np.argmin(np.abs(axis - target)))
    first, last = float(axis.min()), float(axis.max())
    if not first <= target <= last:  # so idx is the end next to it
        step = abs(axis[idx] - axis[1 if idx == 0 else idx - 1]) if axis.size > 1 else 0.0
        if not abs(axis[idx] - target) <= step + 1e-9 * abs(axis[idx]):
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": param_id,
                    "reason": "constraint",
                    "constraint": f"{first:.10g} <= wavelength <= {last:.10g}",
                },
            )
        return idx
    x = np.sort(axis)
    steps = np.diff(x)
    at = int(np.searchsorted(x, target, side="right")) - 1  # x[at] <= target < x[at + 1]
    if at < steps.size and gap_steps(steps)[at]:
        near = 1.0 + 1e-9
        if target - x[at] > near * steps[at - 1] and x[at + 1] - target > near * steps[at + 1]:
            limits = f"wavelength <= {x[at]:.10g} or >= {x[at + 1]:.10g}"
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": param_id, "reason": "constraint", "constraint": limits},
            )
    return idx


def _area(
    y: NDArray[np.float64], x: NDArray[np.float64], gaps: NDArray[np.bool_]
) -> NDArray[np.float64]:
    """Trapezoid rule over every row of ``y``; a step across a gap has no signal under it."""
    from scipy import integrate as sp_integrate  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

    if not gaps.any():
        return np.asarray(cast(Any, sp_integrate).trapezoid(y, x, axis=1), dtype=np.float64)
    steps = np.where(gaps, 0.0, np.diff(x))
    return (0.5 * (y[:, 1:] + y[:, :-1]) * steps).sum(axis=1)


def _edge_baseline(x: NDArray[np.float64], y: NDArray[np.float64]) -> NDArray[np.float64]:
    """Straight line through ``(x[0], y[:, 0])`` and ``(x[-1], y[:, -1])`` (osp ``edge_baseline``)."""
    if x.size < 2:
        return y.copy()
    fraction = (x - x[0]) / (x[-1] - x[0])
    return y[:, :1] + (y[:, -1:] - y[:, :1]) * fraction[np.newaxis, :]


def _interp_at(
    x_sorted: NDArray[np.float64], X_sorted: NDArray[np.float64], target: float
) -> NDArray[np.float64]:
    """Linearly interpolate every row of ``X_sorted`` at scalar ``target`` within ``x_sorted``."""
    if x_sorted.size == 1 or target <= x_sorted[0]:
        return X_sorted[:, 0]
    if target >= x_sorted[-1]:
        return X_sorted[:, -1]
    hi = int(np.searchsorted(x_sorted, target, side="left"))
    if x_sorted[hi] == target:
        return X_sorted[:, hi]
    lo = hi - 1
    weight = (target - x_sorted[lo]) / (x_sorted[hi] - x_sorted[lo])
    return X_sorted[:, lo] + (X_sorted[:, hi] - X_sorted[:, lo]) * weight


def _separate_baseline(
    x_sorted: NDArray[np.float64],
    X_sorted: NDArray[np.float64],
    x_s: NDArray[np.float64],
    base_lo: float,
    base_hi: float,
) -> NDArray[np.float64]:
    """Straight baseline anchored at ``(base_lo, base_hi)`` evaluated on ``x_s`` (osp ``linear_baseline``)."""
    b_start = int(np.searchsorted(x_sorted, base_lo, side="left"))
    b_stop = int(np.searchsorted(x_sorted, base_hi, side="right"))
    if b_stop <= b_start:
        raise ParamError(
            BLOCK_PARAM_INVALID,
            {
                "param_id": "baseline_ranges",
                "reason": "constraint",
                "constraint": "every baseline range must contain at least one axis point",
            },
        )
    anchor_lo = max(base_lo, float(x_sorted[0]))
    anchor_hi = min(base_hi, float(x_sorted[-1]))
    y_lo = _interp_at(x_sorted, X_sorted, anchor_lo)[:, np.newaxis]
    if anchor_lo == anchor_hi:
        return np.broadcast_to(y_lo, (X_sorted.shape[0], x_s.size)).copy()
    y_hi = _interp_at(x_sorted, X_sorted, anchor_hi)[:, np.newaxis]
    fraction = (x_s - anchor_lo) / (anchor_hi - anchor_lo)
    return y_lo + (y_hi - y_lo) * fraction[np.newaxis, :]


def _column_name(method: str, lo: float, hi: float, used: set[str]) -> str:
    """Unique feature column name for one band."""
    base = f"{method}_{lo:g}" if lo == hi else f"{method}_{lo:g}_{hi:g}"
    name = base
    suffix = 2
    while name in used:
        name = f"{base}_{suffix}"
        suffix += 1
    used.add(name)
    return name


class BandIntegration(Block):
    block_id = "explore.integrate"
    version = "1.1.0"
    icon = "glyph-integrate"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("features", "Table"),)
    params_type = IntegrateParams
    implementation = ("scipy", "scipy.integrate.trapezoid")

    def apply(self, spectra: SpectralDataset, params: IntegrateParams) -> dict[str, NDArray[Any]]:
        X = spectra.X
        if np.isnan(X).any():
            raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})

        # Step 1: Sort axis ascending so descending wavenumber axes give positive areas
        axis = spectra.axis.values
        if axis.size > 1 and axis[0] > axis[-1]:
            x_sorted = axis[::-1]
            X_sorted = X[:, ::-1]
        else:
            x_sorted = axis
            X_sorted = X

        axis_gaps = gap_steps(np.diff(x_sorted))

        table: dict[str, NDArray[Any]] = {
            "row_index": spectra.row_index,
            "sample_id": np.array(spectra.sample_ids, dtype=np.str_),
        }
        used = {"row_index", "sample_id"}

        baseline_pairs: tuple[tuple[float, float], ...] | None = None
        if params.method == "area_separate_baseline":
            if params.baseline_ranges == IntegrateParams().baseline_ranges:  # not given: whole axis
                baseline_pairs = params.baseline_ranges * len(params.ranges)
            elif len(params.baseline_ranges) == len(params.ranges):
                baseline_pairs = params.baseline_ranges
            else:
                raise ParamError(
                    BLOCK_PARAM_INVALID,
                    {
                        "param_id": "baseline_ranges",
                        "reason": "constraint",
                        "constraint": f"one baseline range per range ({len(params.ranges)})",
                    },
                )

        for band_idx, (lo, hi) in enumerate(params.ranges):
            col = _column_name(params.method, lo, hi, used)
            if params.method == "value_at":
                # Step 2 (value_at): Pick nearest axis point to the midpoint of the band on the axis
                # (ties -> lowest x); reject a band outside the axis
                first, last = float(x_sorted[0]), float(x_sorted[-1])
                if lo <= last and hi >= first:
                    lo, hi = max(lo, first), min(hi, last)  # noqa: PLW2901  (as spectral_map)
                idx = nearest_point(x_sorted, 0.5 * (lo + hi), "ranges")
                table[col] = X_sorted[:, idx].astype(np.float64, copy=True)
                continue

            # Step 2: Inclusive slice [lo, hi] on the ascending axis; reject an empty band, and
            # for an area a band of one point (it has no width)
            start = int(np.searchsorted(x_sorted, lo, side="left"))
            stop = int(np.searchsorted(x_sorted, hi, side="right"))
            gaps = axis_gaps[start : max(start, stop - 1)]
            needs_area = params.method in _AREA_METHODS
            if stop - start < 1 or (needs_area and gaps.all()):  # a gap has no width either
                at_least = "two axis points" if needs_area else "one axis point"
                raise ParamError(
                    BLOCK_PARAM_INVALID,
                    {
                        "param_id": "ranges",
                        "reason": "constraint",
                        "constraint": f"every range must contain at least {at_least}",
                    },
                )
            x_s = x_sorted[start:stop]
            y_s = X_sorted[:, start:stop]

            # Step 3: Subtract edge-to-edge or separate linear baseline when required by method
            if params.method == "area_separate_baseline":
                assert baseline_pairs is not None
                base_lo, base_hi = baseline_pairs[band_idx]
                signal = y_s - _separate_baseline(x_sorted, X_sorted, x_s, base_lo, base_hi)
            elif params.method in _BASELINE_METHODS:
                signal = y_s - _edge_baseline(x_s, y_s)
            else:
                signal = y_s

            # Step 4: Compute trapezoidal area, peak height or peak position
            if params.method in ("area_baseline", "area_separate_baseline", "area_zero"):
                values = _area(signal, x_s, gaps)
            elif params.method == "area_baseline_abs":
                values = _area(np.abs(signal), x_s, gaps)
            elif params.method in ("peak_height_baseline", "peak_height_zero"):
                values = np.max(signal, axis=1).astype(np.float64, copy=False)
            else:  # peak_position_baseline / peak_position_zero
                values = x_s[np.argmax(signal, axis=1)].astype(np.float64, copy=False)

            # Step 5: Store feature column
            table[col] = values

        return table
