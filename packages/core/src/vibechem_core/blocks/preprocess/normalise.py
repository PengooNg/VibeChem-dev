# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/normalise.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/__init__.py
# (Normalize, NormalizeReference) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c
# (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; sklearn/Integrate replaced by
# plain NumPy; MinMax is (x - min) / (max - min) and zero/invalid divisors raise typed errors
# instead of returning NaN.
"""
Block:          Normalisation (vector, min-max, area, by attribute) and by reference
Class:          preprocess
Ports:          normalise            in  -> spectra   : Spectra
                                     out -> spectra   : Spectra
                normalise_reference  in  -> spectra   : Spectra
                                     in  -> reference : Spectra (axis_match: spectra)
                                     out -> spectra   : Spectra
Reference:      none (textbook formulas); Orange-Spectroscopy ``Normalize`` and
                ``NormalizeReference`` for the options and the reference input
METHODS:        docs/METHODS.md#normalise, #normalise-reference
Implementation: port of Orange-Spectroscopy (GPL-3.0-or-later) ``Normalize`` (vector, area,
                attribute, min-max) and ``NormalizeReference``, rewritten in plain NumPy:
                osp's ``sklearn.preprocessing.normalize``, ``Integrate`` and Orange ``Table``
                transformations are replaced by one NumPy line each (THIRD_PARTY.md)
Fitted:         No (each spectrum is divided by a number taken from itself, a metadata column
                or the reference input; nothing is learned from the training rows)
Reviewer:       Quan

osp divides by the range in its ``MinMax`` option and replaces the infinities that a zero
divisor gives with NaN. Here min-max is (x - min) / (max - min) and a zero divisor is a coded
error that names the rows (METHODS.md#normalise).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, Block, NoParams, Param, port
from vibechem_core.blocks.preprocess import (
    BLOCK_CONSTANT_SPECTRA,
    BLOCK_DIVISOR_INVALID,
    check_axis,
)
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam

METHODS = ("vector", "min_max", "area", "attribute")
# Area: a step this many times wider than the typical step around it is a gap, and "around" is
# this many steps on each side (METHODS.md#normalise).
GAP_FACTOR = 10.0
GAP_NEIGHBOURS = 3


@dataclass(frozen=True)
class NormaliseParams:
    method: str = Param(
        "vector", choices=METHODS, essential=True, control="segmented", preview=True
    )
    attribute: str = Param(
        "",
        visible_if=("method", ("attribute",)),
        essential=True,
        control="column_picker",
        preview=True,
    )


def _positions(mask: NDArray[np.bool_]) -> list[ErrorParam]:
    return [int(i) for i in np.flatnonzero(mask)]


def _gaps(steps: NDArray[np.float64]) -> NDArray[np.bool_]:
    """Steps across a removed region: far wider than the median of the steps next to them.

    Compared with the steps near it, not with the whole axis: on wavelengths converted from
    wavenumbers the steps grow smoothly, up to a hundredfold.
    """
    if steps.size < 2:
        return np.zeros(steps.shape, dtype=bool)
    k = GAP_NEIGHBOURS
    around = np.lib.stride_tricks.sliding_window_view(
        np.pad(steps, k, constant_values=np.nan), 2 * k + 1
    )
    return steps > GAP_FACTOR * np.nanmedian(np.delete(around, k, axis=1), axis=1)


class Normalise(Block):
    block_id = "preprocess.normalise"
    version = "1.1.0"
    icon = "glyph-normalise"
    references = ()
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)
    params_type = NormaliseParams

    def apply(self, spectra: SpectralDataset, params: NormaliseParams) -> SpectralDataset:
        X = spectra.X
        method = params.method
        step = f"Normalise(method={method})"

        # Step 1: The offset (min-max only) and the divisor of every spectrum
        offset = np.zeros((X.shape[0], 1))
        if method == "vector":
            divisor = np.sqrt((X**2).sum(axis=1, keepdims=True))
            self._reject(divisor.ravel() == 0, BLOCK_CONSTANT_SPECTRA)
        elif method == "min_max":
            offset = X.min(axis=1, keepdims=True)
            divisor = X.max(axis=1, keepdims=True) - offset
            self._reject(divisor.ravel() == 0, BLOCK_CONSTANT_SPECTRA)
        elif method == "area":
            # Trapezoid rule: area = Σ 0.5 * (y[i] + y[i+1]) * |x[i+1] - x[i]|
            # Using |step| ensures a descending axis (negative steps) gives the same
            # positive area as an ascending axis. A step across a gap (a range that was cut
            # out) has no signal under it and does not count.
            steps = np.abs(np.diff(spectra.axis.values))
            steps[_gaps(steps)] = 0.0
            divisor = (0.5 * (X[:, 1:] + X[:, :-1]) * steps).sum(axis=1, keepdims=True)
            self._reject(~(divisor.ravel() > 0), BLOCK_DIVISOR_INVALID)
        else:
            values = self._attribute(spectra, params.attribute)
            self._reject(~(np.isfinite(values) & (values > 0)), BLOCK_DIVISOR_INVALID)
            divisor = values.reshape(-1, 1)
            step = f"Normalise(method=attribute, attribute={params.attribute})"

        # Step 2: (x - offset) / divisor
        return spectra.with_X((X - offset) / divisor, step=step)

    @staticmethod
    def _reject(bad: NDArray[np.bool_], code: str) -> None:
        # Steps 1-2: Rows that cannot be divided stop the block; no +1e-10 guard, no NaN
        if bad.any():
            raise BlockInputError(code, {"rows": _positions(bad)})

    @staticmethod
    def _attribute(spectra: SpectralDataset, name: str) -> NDArray[np.float64]:
        column = None if spectra.metadata is None else spectra.metadata.get(name)
        if column is None or column.dtype.kind not in "fiu":
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING,
                {"port_id": "spectra", "requirement": f"metadata:{name}"},
            )
        return column.astype(np.float64)


class NormaliseReference(Block):
    block_id = "preprocess.normalise_reference"
    version = "1.0.0"
    icon = "glyph-normalise-reference"
    references = ()
    fitted = False
    inputs = (port("spectra", "Spectra"), port("reference", "Spectra", axis_match="spectra"))
    outputs = (port("spectra", "Spectra"),)

    def apply(
        self,
        spectra: SpectralDataset,
        params: NoParams,  # noqa: ARG002
        reference: SpectralDataset,
    ) -> SpectralDataset:
        check_axis("reference", reference.axis, spectra.axis)

        # Step 1: Reference spectrum r: the mean of the reference rows (one row = that spectrum)
        r = reference.X.mean(axis=0)

        # Step 2: Reject points where r is 0 or not finite
        bad = ~np.isfinite(r) | (r == 0)
        if bad.any():
            raise BlockInputError(BLOCK_DIVISOR_INVALID, {"points": _positions(bad)})

        # Step 3: Point-wise ratio x / r
        return spectra.with_X(spectra.X / r, step=f"NormaliseReference(rows={reference.n_samples})")
