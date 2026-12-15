# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/despike.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/__init__.py
# (Despike) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; Whitaker-Hayes modified z-score
# and window-mean replacement rewritten in plain NumPy; Coca-Lopez method added.
# Ported in part from pengoo preprocessing.py (owner's code, relicensed GPL-3.0-or-later by the author).
"""
Block:          Spike (cosmic ray) removal
Class:          preprocess
Ports:          in  -> spectra : Spectra
                out -> spectra : Spectra
Reference:      Whitaker & Hayes (2018), Chemom. Intell. Lab. Syst. 179, 82-84;
                Coca-Lopez (2024), Anal. Chim. Acta, doi 10.1016/j.aca.2024.342312
METHODS:        docs/METHODS.md#despike
Implementation: method ``whitaker_hayes``: modified z-score of the first differences and the
                window-mean replacement of Orange-Spectroscopy (GPL-3.0-or-later) ``Despike``,
                rewritten in NumPy; method ``coca_lopez``: port of pengoo ``spike_removal``
                (owner's code) on ``scipy.signal.find_peaks`` and ``peak_widths``
Fitted:         No (each spectrum is repaired from its own values)
Reviewer:       Quan

Only the points a method flags change; every other point is returned exactly as it came in.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from scipy.signal import find_peaks, peak_widths  # type: ignore[attr-defined]

from vibechem_core.block import Block, Param, port
from vibechem_core.data import SpectralDataset

METHODS = ("whitaker_hayes", "coca_lopez")
_MAD_SCALE = 0.6745  # modified z-score: 0.6745 (d - median) / MAD (Iglewicz & Hoaglin)
_EXTENT_REL_HEIGHT = 0.8  # Coca-Lopez: the spike covers its peak down to 80 % of its height


@dataclass(frozen=True)
class DespikeParams:
    method: str = Param("whitaker_hayes", choices=METHODS)
    threshold: float = Param(
        7.0, min=0.1, visible_if=("method", ("whitaker_hayes",)), unit="modified z"
    )
    window: int = Param(5, min=1, visible_if=("method", ("whitaker_hayes",)), unit="points")
    width: float = Param(5.0, min=0.0, visible_if=("method", ("coca_lopez",)), unit="axis units")
    prominence: float = Param(0.0, min=0.0, visible_if=("method", ("coca_lopez",)))


class Despike(Block):
    block_id = "preprocess.despike"
    version = "1.0.0"
    icon = "glyph-despike"
    references = ("whitaker2018despike", "cocalopez2024spike")
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)
    params_type = DespikeParams

    def apply(self, spectra: SpectralDataset, params: DespikeParams) -> SpectralDataset:
        X = spectra.X
        out = X.copy()
        n_spikes = 0
        for i, row in enumerate(X):
            if params.method == "whitaker_hayes":
                flagged = _whitaker_hayes_flags(row, params.threshold)
            else:
                flagged = _coca_lopez_flags(row, spectra.axis.values, params)
            if flagged.any():
                n_spikes += int(flagged.sum())
                out[i] = _replace(
                    row, flagged, params.window if params.method == "whitaker_hayes" else None
                )
        return spectra.with_X(out, step=_step(params, n_spikes))


def _step(params: DespikeParams, n_spikes: int) -> str:
    if params.method == "whitaker_hayes":
        options = f"threshold={params.threshold:g}, window={params.window}"
    else:
        options = f"width={params.width:g}, prominence={params.prominence:g}"
    return f"Despike(method={params.method}, {options}, points={n_spikes})"


def _whitaker_hayes_flags(row: NDArray[np.float64], threshold: float) -> NDArray[np.bool_]:
    """Interior points whose two neighbouring differences are both outliers of opposite sign."""
    flagged = np.zeros(row.size, dtype=bool)
    if row.size < 3:
        return flagged

    # Step 1: Modified z-score of the first differences d_k = x_{k+1} - x_k. With MAD = 0 every
    # difference other than the median counts as an outlier (z = inf)
    d = np.diff(row)
    centre = np.median(d)
    mad = np.median(np.abs(d - centre))
    with np.errstate(divide="ignore", invalid="ignore"):
        z = np.where(d == centre, 0.0, _MAD_SCALE * (d - centre) / (mad if mad > 0 else 0.0))
    outlier = np.abs(z) > threshold

    # Step 2: Point j is a spike when both d_{j-1} and d_j are outliers and they point in
    # opposite directions (up and down again, or the reverse). A step edge or a steep band flank
    # has same-sign differences and is left alone; the first and last point are never flagged
    opposite = np.sign(d[:-1]) * np.sign(d[1:]) < 0
    flagged[1:-1] = outlier[:-1] & outlier[1:] & opposite
    return flagged


def _coca_lopez_flags(
    row: NDArray[np.float64], axis: NDArray[np.float64], params: DespikeParams
) -> NDArray[np.bool_]:
    flagged = np.zeros(row.size, dtype=bool)
    # Step 1: Peaks (local maxima), optionally with a minimum prominence
    peaks: NDArray[np.intp]
    peaks, _ = find_peaks(row, prominence=params.prominence if params.prominence > 0 else None)  # type: ignore[assignment, call-overload]
    if peaks.size == 0:  # type: ignore[attr-defined]
        return flagged

    # Step 2: Peak width at half prominence in axis units (the fractional crossing points are
    # mapped through the real axis, so non-uniform and descending axes are measured correctly)
    positions = np.arange(row.size, dtype=np.float64)
    _, _, half_left, half_right = peak_widths(row, peaks, rel_height=0.5)  # type: ignore[misc, call-overload]
    width = np.abs(np.interp(half_right, positions, axis) - np.interp(half_left, positions, axis))  # type: ignore[call-overload]

    # Step 3: A peak narrower than ``width`` is a spike; flag it from one point before its left
    # to one point after its right crossing at 80 % of its height
    _, _, left, right = peak_widths(row, peaks, rel_height=_EXTENT_REL_HEIGHT)  # type: ignore[misc, call-overload]
    for w, a, b in zip(width, left, right, strict=True):  # type: ignore[call-overload]
        if w < params.width:
            flagged[max(int(a) - 1, 0) : min(int(b) + 2, row.size)] = True  # type: ignore[call-overload]
    return flagged


def _replace(
    row: NDArray[np.float64], flagged: NDArray[np.bool_], window: int | None
) -> NDArray[np.float64]:
    """``row`` with the flagged points replaced from the points that were not flagged.

    With a ``window`` (Whitaker-Hayes): the mean of the clean points within ``window`` points on
    either side, or the nearest clean point(s) when there are none. Without one (Coca-Lopez):
    linear interpolation between the nearest clean points, the nearest clean value at an edge.
    """
    clean = np.flatnonzero(~flagged)
    if clean.size == 0:  # every point flagged: nothing to repair from
        return row.copy()
    out = row.copy()
    for i in np.flatnonzero(flagged):
        if window is None:
            out[i] = np.interp(i, clean, row[clean])
            continue
        near = clean[np.abs(clean - i) <= window]
        if near.size == 0:
            distance = np.abs(clean - i)
            near = clean[distance == distance.min()]
        out[i] = row[near].mean()
    return out
