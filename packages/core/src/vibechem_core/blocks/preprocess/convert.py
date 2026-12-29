# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/convert.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/transform.py
# (Absorbance, Transmittance) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c
# (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; the transmittance branch only
# (no single-channel reference); values <= 0 raise a typed error instead of inf -> NaN;
# log(1/R) and Kubelka-Munk added.
"""
Block:          Signal conversion (transmittance <-> absorbance, log(1/R), Kubelka-Munk)
Class:          preprocess
Ports:          in  -> spectra : Spectra
                out -> spectra : Spectra
Reference:      Kubelka & Munk (1931), Z. Tech. Phys. 12, 593-601
METHODS:        docs/METHODS.md#convert
Implementation: port of orange-spectroscopy Absorbance/Transmittance (one NumPy line each)
Fitted:         No (point-wise transform; safe inside CV without refitting)
Reviewer:       Quan

Transmittance T and reflectance R are fractions (1 = all light); percent data go through
``preprocess.shift_scale`` (scale 0.01) first. The output ``signal_unit`` names the result.
A conversion from T or R warns ``MODEL_SIGNAL_UNIT_MISMATCH`` when the input's ``signal_unit``
says it is already converted (absorbance, log(1/R), Kubelka-Munk); other units pass silently.
"""

from __future__ import annotations

import warnings
from collections.abc import Callable
from dataclasses import dataclass, replace

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param, port
from vibechem_core.blocks.preprocess import BLOCK_VALUES_NOT_POSITIVE
from vibechem_core.blocks.preprocess.shift_scale import require_finite
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam, VibeChemWarning

# Warning: the input's signal unit is not the one the conversion starts from.
MODEL_SIGNAL_UNIT_MISMATCH = "MODEL_SIGNAL_UNIT_MISMATCH"

type _Formula = Callable[[NDArray[np.float64]], NDArray[np.float64]]

# conversion -> (formula, output signal unit, needs values > 0)
CONVERSIONS: dict[str, tuple[_Formula, str, bool]] = {
    "transmittance_to_absorbance": (lambda t: -np.log10(t), "absorbance", True),
    "absorbance_to_transmittance": (lambda a: 10.0 ** (-a), "transmittance", False),
    "reflectance_to_log_inverse": (lambda r: -np.log10(r), "log(1/R)", True),
    "reflectance_to_kubelka_munk": (lambda r: (1.0 - r) ** 2 / (2.0 * r), "kubelka_munk", True),
}
_CONVERTED_UNITS = frozenset({"absorbance", "log(1/r)", "kubelka_munk"})  # lower case


@dataclass(frozen=True)
class ConvertParams:
    conversion: str = Param(
        "transmittance_to_absorbance",
        choices=tuple(CONVERSIONS),
        essential=True,
        control="segmented",
        preview=True,
    )


class Convert(Block):
    block_id = "preprocess.convert"
    version = "1.0.1"
    icon = "glyph-convert"
    references = ("kubelka1931",)
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)
    params_type = ConvertParams

    def apply(self, spectra: SpectralDataset, params: ConvertParams) -> SpectralDataset:
        formula, unit, positive_only = CONVERSIONS[params.conversion]
        X = spectra.X
        source = params.conversion.partition("_to_")[0]
        if source != "absorbance" and spectra.signal_unit.strip().lower() in _CONVERTED_UNITS:
            warnings.warn(
                VibeChemWarning(
                    MODEL_SIGNAL_UNIT_MISMATCH, {"expected": source, "found": spectra.signal_unit}
                ),
                stacklevel=2,
            )

        # Step 1: A logarithm or division by a value <= 0 is infinite or undefined.
        # Only reject rows where the problematic values would actually be used.
        if positive_only:
            # For point-wise transforms, check per element and reject rows that have
            # any non-positive value at a wavelength that would produce inf/NaN
            bad_rows = np.flatnonzero((X <= 0).any(axis=1))
            if bad_rows.size > 0:
                rows: list[ErrorParam] = [int(r) for r in bad_rows]
                raise BlockInputError(BLOCK_VALUES_NOT_POSITIVE, {"rows": rows})

        # Step 2: Apply the formula to every point; a result beyond the number range is refused
        with np.errstate(over="ignore"):
            X_new = formula(X)
        require_finite(X_new, "conversion", f"{params.conversion} must give finite numbers")

        # Step 3: Name the result's signal unit
        converted = spectra.with_X(X_new, step=f"Convert(conversion={params.conversion})")
        return replace(converted, signal_unit=unit)
