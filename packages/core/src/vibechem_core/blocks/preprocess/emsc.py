# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/emsc.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/emsc.py
# (EMSC) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; basic polynomial + reference
# model only (no weights, bad/interferent spectra, or output_model); single least-squares
# solve for all spectra; invalid/non-positive scaling slopes raise a typed error.
"""
Block:          Extended Multiplicative Scatter Correction, basic form (EMSC)
Class:          preprocess
Ports:          in  -> spectra   : Spectra
                in  -> reference : Spectra (optional, axis_match: spectra)
                out -> spectra   : Spectra
                out -> transform : Transform
Reference:      Martens & Stark (1991), J. Pharm. Biomed. Anal. 9(8), 625-635;
                Afseth & Kohler (2012), Chemom. Intell. Lab. Syst. 117, 92-99
METHODS:        docs/METHODS.md#emsc
Implementation: port of Orange-Spectroscopy (GPL-3.0-or-later) ``EMSC`` (basic model: polynomial
                of the axis + the reference spectrum, one least-squares solve for all spectra;
                no weights, no interferent spectra) with the reference as in MSC
Fitted:         Yes (reference spectrum m learned in ``fit`` from training rows only)
Reviewer:       Quan

Model per spectrum: x = c_0 + c_1 u + ... + c_D u^D + b m + e, with u the real axis mapped to
[-1, 1]. Corrected spectrum: (x - polynomial) / b, or x - polynomial without ``scaling``.
Order 0 is MSC (the cross-check in the tests). osp's ``ranges`` weighting, bad (interferent)
spectra and ``output_model`` option are not ported (extended EMSC is P1).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, State, port
from vibechem_core.blocks.preprocess import (
    BLOCK_CONSTANT_SPECTRA,
    BLOCK_MSC_SLOPE_INVALID,
    check_axis,
)
from vibechem_core.data import Axis, AxisUnit, SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam, ParamError


@dataclass(frozen=True)
class EMSCParams:
    order: int = Param(2, min=0, essential=True, control="segmented", preview=True)
    scaling: bool = Param(True, essential=True, preview=True)


def _polynomial(axis: NDArray[np.float64], order: int) -> NDArray[np.float64]:
    """Columns [1, u, ..., u^order] (p x (order + 1)), u = the real axis mapped to [-1, 1]."""
    u = 2.0 * (axis - axis.min()) / (axis.max() - axis.min()) - 1.0
    return np.vander(u, order + 1, increasing=True)


class EMSC(Block):
    block_id = "preprocess.emsc"
    version = "1.0.0"
    icon = "glyph-emsc"
    references = ("martens1991emsc", "afseth2012emsc")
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
        # The model has order + 2 coefficients, which needs at least that many points
        if params.order + 2 > spectra.n_variables:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": "order", "reason": "constraint", "value": params.order},
            )

        # Step 1: Reference spectrum m: column mean of the training rows, or the user's
        # reference input (mean of its rows; one row = that spectrum)
        if reference is not None:
            check_axis("reference", reference.axis, spectra.axis)
        source = spectra if reference is None else reference
        m = source.X.mean(axis=0)
        kind = "mean" if reference is None else "input"

        # At a high order the powers of u are no longer independent in double precision: name the
        # order, not the reference (a constant reference is reported as such at any order)
        poly = _polynomial(spectra.axis.values, params.order)
        rank = int(np.linalg.matrix_rank(poly))
        if rank < params.order + 1 and np.ptp(m) > 0:
            highest = rank - 1
            while np.linalg.matrix_rank(np.column_stack([poly[:, : highest + 1], m])) < highest + 2:
                highest -= 1
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": "order",
                    "reason": "constraint",
                    "constraint": f"order <= {highest}",
                    "value": params.order,
                },
            )

        # A constant reference, or one that is a polynomial of degree <= order, lies in the span
        # of the baseline terms, so its coefficient b cannot be told from them
        design = np.column_stack([poly, m])
        if np.linalg.matrix_rank(design) < params.order + 2:
            raise BlockInputError(BLOCK_CONSTANT_SPECTRA, {"reference": kind})

        values = {
            "reference": kind,
            "n_reference_rows": source.n_samples,
            "order": params.order,
            "scaling": params.scaling,
            "axis_unit": spectra.axis.unit,
        }
        return State(values, {"m": m, "axis": spectra.axis.values})

    def apply(
        self,
        spectra: SpectralDataset,
        params: EMSCParams,  # noqa: ARG002  (order and scaling are read from the state)
        state: State,
        reference: SpectralDataset | None = None,  # noqa: ARG002  (used in fit only)
    ) -> SpectralDataset:
        X = spectra.X
        m = state.arrays["m"]
        order = cast(int, state.values["order"])
        scaling = cast(bool, state.values["scaling"])
        fitted_axis = Axis(state.arrays["axis"], cast(AxisUnit, state.values["axis_unit"]))
        check_axis("spectra", spectra.axis, fitted_axis)

        # Step 2: Least-squares fit x_i = sum_d c_id u^d + b_i m for all spectra in one solve
        poly = _polynomial(spectra.axis.values, order)
        coef, *_ = np.linalg.lstsq(np.column_stack([poly, m]), X.T)
        baseline = (poly @ coef[:-1]).T
        b = coef[-1]

        # Step 3: Remove the polynomial; with scaling also divide by b. A spectrum with b <= 0
        # (anti-correlated with m) or a constant spectrum (b = 0 up to rounding, so tested as
        # all values equal) cannot be divided
        corrected = X - baseline
        if scaling:
            bad_rows = np.flatnonzero((b <= 0) | (np.ptp(X, axis=1) == 0))
            if bad_rows.size > 0:
                rows: list[ErrorParam] = [int(r) for r in bad_rows]
                raise BlockInputError(BLOCK_MSC_SLOPE_INVALID, {"rows": rows})
            corrected = corrected / b[:, np.newaxis]

        v = state.values
        step = (
            f"EMSC(reference={v['reference']}, rows={v['n_reference_rows']}, "
            f"order={order}, scaling={scaling})"
        )
        return spectra.with_X(corrected, step=step)
