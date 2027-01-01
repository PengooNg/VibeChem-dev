# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/despike.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/__init__.py
# (Despike) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; Whitaker-Hayes modified z-score
# and window-mean replacement rewritten in plain NumPy; Coca-Lopez method added;
# Whitaker-Hayes extended from one-channel spikes to spikes of up to ``max_width`` channels.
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

``whitaker_hayes`` removes spikes of 1 to ``max_width`` channels. A spike has sharp edges: the
signal jumps at both ends and is quiet just outside, while the flanks of a real band keep
rising. A band only about 3 channels wide at half height can still look like a 5-channel
spike; ``max_width = 3`` keeps it.

``coca_lopez`` with ``prominence = 0`` (automatic) takes only peaks that stand out by at least 7
times the noise of their own spectrum; a typed prominence is used as it is. In values rounded so
coarsely that no noise can be measured, a peak of one or two rounding steps is not a spike.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, port
from vibechem_core.data import SpectralDataset

METHODS = ("whitaker_hayes", "coca_lopez")
_MAD_SCALE = 0.6745  # modified z-score: 0.6745 (d - median) / MAD (Iglewicz & Hoaglin)
_EDGE_RATIO = 1 / 3  # a spike edge is at least 3 times steeper than the step just outside it
_EXTENT_REL_HEIGHT = 0.8  # Coca-Lopez: the spike covers its peak down to 80 % of its height
_AUTO_PROMINENCE = 7.0  # Coca-Lopez, prominence = 0: this many noise SDs of the spectrum


@dataclass(frozen=True)
class DespikeParams:
    method: str = Param(
        "whitaker_hayes", choices=METHODS, essential=True, control="segmented", preview=True
    )
    threshold: float = Param(
        7.0,
        min=0.1,
        visible_if=("method", ("whitaker_hayes",)),
        essential=True,
        control="slider",
        preview=True,
    )
    max_width: int = Param(
        5,
        min=1,
        visible_if=("method", ("whitaker_hayes",)),
        unit="points",
        control="slider",
        preview=True,
    )
    window: int = Param(
        5,
        min=1,
        visible_if=("method", ("whitaker_hayes",)),
        unit="points",
        essential=True,
        control="slider",
        preview=True,
    )
    width: float = Param(
        5.0,
        min=0.0,
        visible_if=("method", ("coca_lopez",)),
        unit="axis units",
        essential=True,
        control="slider",
        preview=True,
    )
    prominence: float = Param(
        0.0,
        min=0.0,
        visible_if=("method", ("coca_lopez",)),
        essential=True,
        control="slider",
        preview=True,
    )


class Despike(Block):
    block_id = "preprocess.despike"
    version = "1.2.0"  # Coca-Lopez default prominence=0 uses 7 * per-spectrum noise SD (audit 2)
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
                flagged = _whitaker_hayes_flags(row, params.threshold, params.max_width)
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
        if params.max_width != DespikeParams().max_width:
            options += f", max_width={params.max_width}"
    else:
        options = f"width={params.width:g}, prominence={params.prominence:g}"
    return f"Despike(method={params.method}, {options}, points={n_spikes})"


def _whitaker_hayes_flags(
    row: NDArray[np.float64], threshold: float, max_width: int
) -> NDArray[np.bool_]:
    """Interior runs of at most ``max_width`` points between two sharp, opposite outlier jumps."""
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

    # Step 2: Points a..b (at most max_width) are a spike when the jumps d_{a-1} into and d_b out
    # of them are outliers of opposite sign, every point lies beyond both outer neighbours, and
    # both edges are sharp: the next step outwards in the same direction is at most a third of
    # the jump (a band flank keeps rising). The first and last point are never flagged
    e = np.concatenate([[0.0], d - centre, [0.0]])  # e[k + 1] belongs to d[k]; 0 past the ends
    runs: list[tuple[float, int, int]] = []
    for sign in (1.0, -1.0):
        rise, fall = sign * e, -sign * e
        starts = np.flatnonzero(outlier & (sign * d > 0) & (rise[:-2] <= _EDGE_RATIO * rise[1:-1]))
        ends = np.flatnonzero(outlier & (sign * d < 0) & (fall[2:] <= _EDGE_RATIO * fall[1:-1]))
        for k in starts:
            for b in ends[(ends > k) & (ends <= k + max_width)]:
                inside = sign * row[k + 1 : b + 1]
                if inside.min() > max(sign * row[k], sign * row[b + 1]):
                    reach = 2 * max_width
                    around = np.median(row[max(k + 1 - reach, 0) : b + 1 + reach])
                    height = abs(float(inside.mean()) - sign * float(around))
                    runs.append((height, int(k) + 1, int(b)))

    # Step 3: Flag the runs that stand out most first; the clean gap between two spikes also looks
    # like a (reversed) spike, so a run next to a flagged point is skipped
    for _, a, b in sorted(runs, key=lambda run: -run[0]):
        if not (flagged[a - 1] or flagged[b + 1]):
            flagged[a : b + 1] = True
    return flagged


def _noise_sd(row: NDArray[np.float64]) -> float:
    """1.4826 MAD(second differences) / sqrt(6): bands and slopes nearly cancel in second
    differences, and white noise of SD s gives them the SD sqrt(1 + 4 + 1) s."""
    if row.size < 3:
        return 0.0
    d = np.diff(row, 2)
    return 1.4826 * float(np.median(np.abs(d - np.median(d)))) / 6.0**0.5


def _auto_prominence(row: NDArray[np.float64]) -> float:
    """7 times the noise; without measurable noise 2.5 rounding steps (Quan 2026-12-25): rounded
    noise goes one step up and one down, so its peaks are up to two steps high, and 7 times the
    largest noise that rounding hides (0.36 steps) is 2.5 steps.

    The step is the smallest change between neighbours, when it occurs more often than a few
    spikes on an otherwise flat line would make it."""
    if noise := _noise_sd(row):
        return _AUTO_PROMINENCE * noise
    change = np.abs(np.diff(row))
    change = change[change > 1e-9 * np.ptp(row)]  # not the last digit of a float
    if change.size == 0:
        return 0.0
    step = float(change.min())
    return 2.5 * step if np.count_nonzero(change < 1.5 * step) > 4 else 0.0


def _coca_lopez_flags(
    row: NDArray[np.float64], axis: NDArray[np.float64], params: DespikeParams
) -> NDArray[np.bool_]:
    from scipy.signal import find_peaks, peak_widths  # noqa: PLC0415  # type: ignore[attr-defined]

    flagged = np.zeros(row.size, dtype=bool)
    # Step 1: Peaks (local maxima) with a minimum prominence: the typed one, or at 0 automatically
    # from the noise of this spectrum
    min_prominence = params.prominence or _auto_prominence(row)
    peaks: NDArray[np.intp]
    peaks, _ = find_peaks(row, prominence=min_prominence)  # type: ignore[assignment, call-overload]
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
