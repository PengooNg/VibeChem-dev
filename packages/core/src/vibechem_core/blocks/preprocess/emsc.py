# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/emsc.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/emsc.py
# (EMSC) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c
# (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; pengoo D1 fix (one least-squares
# solve for a + b*m + polynomial); reference/bad spectra as second input port.
"""
Block:          Extended Multiplicative Scatter Correction (EMSC)
Class:          preprocess
Ports:          in  -> spectra   : Spectra
                in  -> reference : Spectra (optional, axis_match: spectra)
                out -> spectra   : Spectra
                out -> transform : Transform
Reference:      Martens, Stark & Martens (2003), J. Pharm. Biomed. Anal. 30(1), 95-109
METHODS:        docs/METHODS.md#emsc
Implementation: port of orange-spectroscopy EMSC + pengoo emsc (D1 fix)
Fitted:         Yes (reference spectrum and polynomial coefficients learned in ``fit``)
Reviewer:       Quan

Orders (METHODS.md#emsc):
- order 0: MSC equivalent: x_i = a_i + b_i * m
- order 1: EMSC: x_i = a_i + b_i * m + c_i * (m - mean(m))  (adds reference variation)
- order 2: EMSC + polynomial: x_i = a_i + b_i * m + Σ_d c_{i,d} * λ^d  (d = 1..D)
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import cast

import numpy as np

from vibechem_core.block import Block, Param, State, port
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_SPECTRA, check_axis
from vibechem_core.data import Axis, AxisUnit, SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam


@dataclass(frozen=True)
class EMSCParams:
    order: int = Param(1, choices=(0, 1, 2))
    polynomial_degree: int = Param(2, min=1, max=5, visible_if=("order", (2,)))


class EMSC(Block):
    block_id = "preprocess.emsc"
    version = "1.0.0"
    icon = "glyph-emsc"
    references = ("martens2003emsc",)
    fitted = True
    inputs = (
        port("spectra", "Spectra"),
        port("reference", "Spectra", required=False, axis_match="spectra"),
    )
    outputs = (port("spectra", "Spectra"), port("transform", "Transform"))
    params_type = EMSCParams

    def fit(
        self,
        spectra: SpectralDataset,
        params: EMSCParams,
        reference: SpectralDataset | None = None,
    ) -> State:
        # Step 1: Reference spectrum m: column mean of training rows or user input
        if reference is not None:
            check_axis("reference", reference.axis, spectra.axis)
        source = spectra if reference is None else reference
        m = source.X.mean(axis=0)
        kind = "mean" if reference is None else "input"

        if np.ptp(m) == 0:
            raise BlockInputError(BLOCK_CONSTANT_SPECTRA, {"reference": kind})

        # Step 2: Build the design matrix for the EMSC model
        # Order 0: [1, m]  (MSC: offset + multiplicative)
        # Order 1: [1, m, m - mean(m)]  (EMSC: adds reference variation)
        # Order 2: [1, m, λ, λ^2, ..., λ^D]  (EMSC + polynomial in axis)
        lam = spectra.axis.values
        if params.order == 0:
            design = np.column_stack([np.ones_like(m), m])
        elif params.order == 1:
            design = np.column_stack([np.ones_like(m), m, m - m.mean()])
        else:  # order == 2
            # Map axis to [-1, 1] for better conditioning (like detrend)
            u = 2.0 * (lam - lam.min()) / (lam.max() - lam.min()) - 1.0
            poly = np.vander(u, params.polynomial_degree + 1, increasing=True)[
                :, 1:
            ]  # drop constant (already have 1)
            design = np.column_stack([np.ones_like(m), m, poly])

        # Step 3: Fit coefficients for all training spectra at once
        # X_train = design @ coef.T  ->  coef = (design^+ @ X_train.T).T
        coef, *_ = np.linalg.lstsq(design, spectra.X.T)

        # Store fitted state
        values = {
            "order": params.order,
            "polynomial_degree": params.polynomial_degree if params.order == 2 else 0,
            "reference": kind,
            "n_reference_rows": source.n_samples,
            "axis_unit": spectra.axis.unit,
        }
        arrays = {
            "m": m,
            "axis": spectra.axis.values,
            "design": design,
            "coef": coef,
        }
        return State(values, arrays)

    def apply(
        self,
        spectra: SpectralDataset,
        params: EMSCParams,  # noqa: ARG002 (order/polynomial_degree read from state)
        state: State,
        reference: SpectralDataset | None = None,  # noqa: ARG002 (used in fit only)
    ) -> SpectralDataset:
        X = spectra.X
        design = state.arrays["design"]
        fitted_axis = Axis(state.arrays["axis"], cast(AxisUnit, state.values["axis_unit"]))
        check_axis("spectra", spectra.axis, fitted_axis)

        # Step 4: Fit coefficients for the new spectra using the same design matrix
        # (D1: one least-squares solve, never cov/var with mixed ddof)
        coef_new, *_ = np.linalg.lstsq(design, X.T)

        # Step 5: Reconstruct the corrected spectra: remove offset, multiplicative, and polynomial parts
        # The fitted model is X = design @ coef.T
        # For EMSC correction, we want the "pure" absorbance: (X - offset - polynomial) / multiplicative
        # This is: x_corrected = (X - a - Σ c_d p_d) / b
        # Where design = [1, m, p_1, ..., p_D] and coef = [a, b, c_1, ..., c_D]
        order = state.values["order"]
        if order == 0:
            a = coef_new[0, :]
            b = coef_new[1, :]
            # MSC: (x - a) / b
            X_corrected = (X - a[:, np.newaxis]) / b[:, np.newaxis]
        elif order == 1:
            a = coef_new[0, :]
            b = coef_new[1, :]
            # EMSC: (x - a - c*(m - mean(m))) / b
            c = coef_new[2, :]
            m = state.arrays["m"]
            X_corrected = (
                X - a[:, np.newaxis] - c[:, np.newaxis] * (m - m.mean())[np.newaxis, :]
            ) / b[:, np.newaxis]
        else:  # order == 2
            a = coef_new[0, :]
            b = coef_new[1, :]
            c_poly = coef_new[2:, :]
            # Reconstruct polynomial part
            poly_part = (design[:, 2:] @ c_poly).T  # (n_spectra, n_variables)
            X_corrected = (X - a[:, np.newaxis] - poly_part) / b[:, np.newaxis]

        # Step 6: Reject invalid slopes (b <= 0) and constant spectra
        bad_rows = np.flatnonzero((b <= 0) | (np.ptp(X, axis=1) == 0))
        if bad_rows.size > 0:
            rows: list[ErrorParam] = [int(r) for r in bad_rows]
            raise BlockInputError("BLOCK_EMSC_SLOPE_INVALID", {"rows": rows})

        step = f"EMSC(order={order}, reference={state.values['reference']}, rows={state.values['n_reference_rows']})"
        return spectra.with_X(X_corrected, step=step)
