# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/data/axis.py
"""Spectral axis and pixel layout of a ``SpectralDataset`` (DATA_MODEL.md §4.2).

``Axis`` is the ``axis`` field of the ``Spectra`` port type; ``Spatial`` is its
``spatial`` field (rows unfolded from an ``ImageCube``). Both are immutable: the
arrays are private read-only copies.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, get_args

import numpy as np
from numpy.typing import ArrayLike, NDArray

from vibechem_core.data._validate import index_array, real_array, text

AxisUnit = Literal[
    "index", "cm-1", "ppm", "raman_cm-1", "nm", "um", "min", "s", "mz", "2theta", "degC", "eV"
]
"""Units allowed for a spectral axis (DATA_MODEL.md §4.2)."""

AXIS_UNITS: tuple[AxisUnit, ...] = get_args(AxisUnit)

DESCENDING_UNITS: frozenset[str] = frozenset({"cm-1", "ppm"})
"""Units drawn from high to low by IUPAC convention: IR wavenumber and NMR chemical shift."""


def draws_descending(unit: str, values: NDArray[np.float64]) -> bool:
    """Whether a plot draws this axis from high to low by default (DATA_MODEL.md §4.2).

    The unit decides; an axis without one (``index``) keeps the order of its values.
    """
    if unit == "index":
        return bool(values[0] > values[-1])
    return unit in DESCENDING_UNITS


GAP_FACTOR = 10.0
GAP_NEIGHBOURS = 3


def gap_steps(steps: NDArray[np.float64]) -> NDArray[np.bool_]:
    """Which of the axis steps (their sizes, in axis order) cross a removed region.

    A gap is more than ``GAP_FACTOR`` times wider than the smallest of the ``GAP_NEIGHBOURS``
    steps before it and than the smallest of those after it (METHODS.md#normalise). Steps that
    grow in one direction, as on wavelengths converted from wavenumbers, are no gaps, and
    neither are the first and the last step.
    """
    k = GAP_NEIGHBOURS
    padded = np.pad(np.asarray(steps, dtype=np.float64), k, constant_values=np.inf)
    smallest = np.lib.stride_tricks.sliding_window_view(padded, k).min(axis=1)
    return steps > GAP_FACTOR * np.maximum(smallest[: steps.size], smallest[k + 1 :])


@dataclass(frozen=True, eq=False)
class Axis:
    """Spectral axis: one value per variable, strictly monotonic, with a unit.

    Parameters
    ----------
    values : array_like, shape (p,)
        Axis positions (e.g. wavelengths). Strictly increasing or strictly
        decreasing, finite, at least one value.
    unit : AxisUnit
        Unit of ``values``, one of ``AXIS_UNITS``.
    """

    values: NDArray[np.float64]
    unit: AxisUnit

    def __init__(self, values: ArrayLike, unit: AxisUnit) -> None:
        array = np.asarray(values)
        if array.ndim != 1 or array.size == 0:
            raise ValueError(f"axis values must be a non-empty 1-D array, got shape {array.shape}")
        frozen = real_array("axis values", array)
        if not np.isfinite(frozen).all():
            raise ValueError("axis values must be finite")
        steps = np.diff(frozen)
        if not ((steps > 0).all() or (steps < 0).all()):
            raise ValueError("axis values must be strictly monotonic")
        if unit not in AXIS_UNITS:
            raise ValueError(f"axis unit must be one of {AXIS_UNITS}, got {unit!r}")
        object.__setattr__(self, "values", frozen)
        object.__setattr__(self, "unit", unit)

    @property
    def p(self) -> int:
        """Number of variables."""
        return int(self.values.size)

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, Axis):
            return NotImplemented
        return self.unit == other.unit and np.array_equal(self.values, other.values)

    __hash__ = None  # type: ignore[assignment]  # mutable-looking arrays; not hashable


@dataclass(frozen=True, eq=False)
class Spatial:
    """Pixel positions of rows unfolded from an ``ImageCube`` (P2).

    Parameters
    ----------
    height, width : int
        Image size in pixels (both >= 1).
    pixel : array_like of int, shape (n,)
        Row-major pixel index of each row; unique, in ``[0, height * width)``.
    cube_id : str
        ``cube_id`` of the source ``ImageCube``.
    """

    height: int
    width: int
    pixel: NDArray[np.int64]
    cube_id: str

    def __init__(self, height: int, width: int, pixel: ArrayLike, cube_id: str) -> None:
        sizes = (height, width)  # run-time check: sizes may come from files
        if any(isinstance(v, bool) or not isinstance(v, int | np.integer) for v in sizes):  # pyright: ignore[reportUnnecessaryIsInstance]
            raise TypeError(
                f"spatial height and width must be integers, got {height!r} x {width!r}"
            )
        height, width = int(height), int(width)
        if height < 1 or width < 1:
            raise ValueError(f"spatial height and width must be >= 1, got {height} x {width}")
        frozen = index_array("spatial pixel", pixel)
        if frozen.size and (frozen.min() < 0 or frozen.max() >= height * width):
            raise ValueError(f"spatial pixel must lie in [0, {height * width})")
        if np.unique(frozen).size != frozen.size:
            raise ValueError("spatial pixel values must be unique")
        object.__setattr__(self, "height", height)
        object.__setattr__(self, "width", width)
        object.__setattr__(self, "pixel", frozen)
        object.__setattr__(self, "cube_id", text("spatial cube_id", cube_id))

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, Spatial):
            return NotImplemented
        return (self.height, self.width, self.cube_id) == (
            other.height,
            other.width,
            other.cube_id,
        ) and np.array_equal(self.pixel, other.pixel)

    __hash__ = None  # type: ignore[assignment]
