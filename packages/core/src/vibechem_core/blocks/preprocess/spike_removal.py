# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/spike_removal.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/__init__.py
# (Despike) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c
# (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; second method using
# scipy.signal.find_peaks (Coca-Lopez 2024) added as alternative.
"""
Block:          Spike / cosmic-ray removal
Class:          preprocess
Ports:          in  -> spectra : Spectra
                out -> spectra : Spectra
Reference:      Whitaker & Hayes (2018), Anal. Chem. 90(1), 549-555
                Coca-Lopez et al. (2024), Talanta 268, 125150
METHODS:        docs/METHODS.md#spike_removal
Implementation: port of orange-spectroscopy Despike + wrap scipy.signal.find_peaks
Fitted:         No (row-wise transform; safe inside CV without refitting)
Reviewer:       Quan

Methods (METHODS.md#spike_removal):
- despike: Modified z-score of first differences (Whitaker-Hayes 2018)
  with linear/spline interpolation of detected spikes
- find_peaks: Peak detection using scipy.signal.find_peaks on first differences
  with configurable prominence and minimum distance
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.interpolate import interp1d  # type: ignore[import-untyped]
from scipy.signal import find_peaks  # type: ignore[import-untyped]

from vibechem_core.block import Block, Param, port
from vibechem_core.data import SpectralDataset

METHODS = ("despike", "find_peaks")


@dataclass(frozen=True)
class SpikeRemovalParams:
    method: str = Param("despike", choices=METHODS)
    # Despike parameters (Whitaker-Hayes)
    window: int = Param(5, min=3, odd_only=True, unit="points", visible_if=("method", ("despike",)))
    threshold: float = Param(3.0, min=0.1, unit="mad", visible_if=("method", ("despike",)))
    # Find peaks parameters (Coca-Lopez)
    prominence: float = Param(0.1, min=0.0, unit="signal", visible_if=("method", ("find_peaks",)))
    distance: int = Param(3, min=1, unit="points", visible_if=("method", ("find_peaks",)))
    # Interpolation for both methods
    interpolation: str = Param("linear", choices=("linear", "cubic"))


class SpikeRemoval(Block):
    block_id = "preprocess.spike_removal"
    version = "1.0.0"
    icon = "glyph-spike-removal"
    references = ("whitaker2018despike", "cocalopez2024spike")
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)
    params_type = SpikeRemovalParams

    def apply(self, spectra: SpectralDataset, params: SpikeRemovalParams) -> SpectralDataset:
        X = spectra.X
        n, _p = X.shape
        lam = spectra.axis.values

        if params.method == "despike":
            # Step 1: Compute first differences
            diff = np.diff(X, axis=1)
            # Step 2: Modified z-score using MAD (median absolute deviation)
            mad = np.median(
                np.abs(diff - np.median(diff, axis=1, keepdims=True)), axis=1, keepdims=True
            )
            # Avoid division by zero
            mad = np.where(mad == 0, 1e-10, mad)
            z_scores = 0.6745 * (diff - np.median(diff, axis=1, keepdims=True)) / mad
            # Step 3: Detect spikes where |z| > threshold
            spike_mask = np.abs(z_scores) > params.threshold
            # Pad to match X shape (diff has p-1 columns)
            spike_mask = np.pad(
                spike_mask, ((0, 0), (1, 0)), mode="constant", constant_values=False
            )
        else:  # find_peaks
            # Step 1: Compute first differences
            diff = np.diff(X, axis=1)
            # Step 2: Find peaks in absolute differences for each spectrum
            spike_mask = np.zeros_like(X, dtype=bool)
            for i in range(n):
                peaks, _ = find_peaks(  # type: ignore[assignment, call-overload]
                    np.abs(diff[i]),
                    prominence=params.prominence,
                    distance=params.distance,
                )
                if len(peaks) > 0:  # type: ignore[arg-type]
                    spike_mask[i, peaks] = True
            # Also check the first point (diff[0] corresponds to X[1] - X[0])
            # Pad to match X shape
            spike_mask = np.pad(
                spike_mask[:, :-1], ((0, 0), (1, 0)), mode="constant", constant_values=False
            )

        # Step 4: Interpolate spikes
        X_corrected = X.copy()
        for i in range(n):
            spike_indices = np.flatnonzero(spike_mask[i])
            if len(spike_indices) == 0:
                continue
            # Find good (non-spike) indices
            good_indices = np.flatnonzero(~spike_mask[i])
            if len(good_indices) < 2:
                # Not enough good points to interpolate
                continue
            # Interpolate
            if params.interpolation == "linear":
                interp = interp1d(
                    lam[good_indices],
                    X[i, good_indices],
                    kind="linear",
                    bounds_error=False,
                    fill_value="extrapolate",  # type: ignore[arg-type]
                )
            else:  # cubic
                interp = interp1d(
                    lam[good_indices],
                    X[i, good_indices],
                    kind="cubic",
                    bounds_error=False,
                    fill_value="extrapolate",  # type: ignore[arg-type]
                )
            X_corrected[i, spike_indices] = interp(lam[spike_indices])

        step = f"SpikeRemoval(method={params.method})"
        return spectra.with_X(X_corrected, step=step)
