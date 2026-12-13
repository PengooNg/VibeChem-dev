# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/normalisation.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/__init__.py
# (Normalize: Vector, Area, Attribute, MinMax, Reference) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c
# (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; SNV mode is preprocess.snv block;
# attribute mode uses a metadata column; reference mode uses second input port.
"""
Block:          Normalisation (vector, area, min-max, by attribute, by reference)
Class:          preprocess
Ports:          in  -> spectra   : Spectra
                in  -> reference : Spectra (optional, axis_match: spectra, for method=reference)
                out -> spectra   : Spectra
Reference:      Rinnan, van den Berg & Engelsen (2009), TrAC 28(10), 1201-1222
METHODS:        docs/METHODS.md#normalisation
Implementation: port of orange-spectroscopy Normalize (Vector, Area, Attribute, MinMax, Reference)
Fitted:         No (row-wise transform; reference method uses fitted reference mean)
Reviewer:       Quan

Methods (METHODS.md#normalisation):
- vector:   x_i / ||x_i||_2  (unit norm per spectrum)
- area:     x_i / ∫ x_i dλ  (integral over axis; axis unit used for trapezoidal rule)
- minmax:   (x_i - min(x_i)) / (max(x_i) - min(x_i))  -> [0, 1] per spectrum
- attribute: x_i / attr_i  (attr from metadata column, one value per spectrum)
- reference: x_i / m  (m = column mean of reference spectra; fitted in fit)
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import cast

import numpy as np

from vibechem_core.block import Block, NoParams, Param, State, port
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_SPECTRA, check_axis
from vibechem_core.data import Axis, AxisUnit, SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam

METHODS = ("vector", "area", "minmax", "attribute", "reference")


@dataclass(frozen=True)
class NormalisationParams:
    method: str = Param("vector", choices=METHODS)
    # Attribute column name (for method=attribute)
    attribute_column: str = Param("", visible_if=("method", ("attribute",)))
    # Integration assumes axis is the spectral axis; trapezoidal rule


class Normalisation(Block):
    block_id = "preprocess.normalisation"
    version = "1.0.0"
    icon = "glyph-normalisation"
    references = ("rinnan2009review",)
    fitted = False  # reference method would need a fitted variant; handled separately
    inputs = (
        port("spectra", "Spectra"),
        port("reference", "Spectra", required=False, axis_match="spectra"),
    )
    outputs = (port("spectra", "Spectra"),)
    params_type = NormalisationParams

    def apply(
        self,
        spectra: SpectralDataset,
        params: NormalisationParams,
        reference: SpectralDataset | None = None,
    ) -> SpectralDataset:
        X = spectra.X
        n, _p = X.shape

        if params.method == "vector":
            # Step 1: Vector norm (L2) per spectrum
            norms = np.linalg.norm(X, axis=1, keepdims=True)
            # Step 2: Reject zero-norm spectra
            zero_norm = np.flatnonzero(norms.ravel() == 0)
            if zero_norm.size > 0:
                rows: list[ErrorParam] = [int(r) for r in zero_norm]
                raise BlockInputError(BLOCK_CONSTANT_SPECTRA, {"rows": rows})
            X_norm = X / norms
            step = "Normalisation(method=vector)"

        elif params.method == "area":
            # Step 1: Trapezoidal integration over the spectral axis
            lam = spectra.axis.values
            x_area = X
            if not np.all(np.diff(lam) > 0):
                # If axis is descending, flip for integration only;
                # X_norm below keeps the original column order.
                lam = lam[::-1]
                x_area = X[:, ::-1]
            areas = np.trapezoid(x_area, x=lam, axis=1).reshape(-1, 1)
            # Step 2: Reject zero-area spectra
            zero_area = np.flatnonzero(areas.ravel() == 0)
            if zero_area.size > 0:
                rows: list[ErrorParam] = [int(r) for r in zero_area]
                raise BlockInputError(BLOCK_CONSTANT_SPECTRA, {"rows": rows})
            X_norm = X / areas
            step = "Normalisation(method=area)"

        elif params.method == "minmax":
            # Step 1: Per-spectrum min and max
            row_min = X.min(axis=1, keepdims=True)
            row_max = X.max(axis=1, keepdims=True)
            row_range = row_max - row_min
            # Step 2: Reject constant spectra (range = 0)
            const = np.flatnonzero(row_range.ravel() == 0)
            if const.size > 0:
                rows: list[ErrorParam] = [int(r) for r in const]
                raise BlockInputError(BLOCK_CONSTANT_SPECTRA, {"rows": rows})
            X_norm = (X - row_min) / row_range
            step = "Normalisation(method=minmax)"

        elif params.method == "attribute":
            # Step 1: Get the attribute column from metadata
            if spectra.metadata is None:
                raise BlockInputError(
                    "BLOCK_INPUT_REQUIREMENT_MISSING",
                    {"port_id": "spectra", "requirement": "metadata"},
                )
            attr_col = params.attribute_column
            if attr_col not in spectra.metadata:
                raise BlockInputError(
                    "BLOCK_PARAM_INVALID",
                    {
                        "param_id": "attribute_column",
                        "reason": "constraint",
                        "value": attr_col,
                    },
                )
            attrs = np.asarray(spectra.metadata[attr_col], dtype=np.float64)
            if attrs.ndim != 1 or attrs.size != n:
                raise BlockInputError(
                    "BLOCK_PARAM_INVALID",
                    {"param_id": "attribute_column", "reason": "constraint"},
                )
            # Step 2: Reject zero/negative attribute values
            bad = np.flatnonzero(attrs <= 0)
            if bad.size > 0:
                rows: list[ErrorParam] = [int(r) for r in bad]
                raise BlockInputError("BLOCK_VALUES_NOT_POSITIVE", {"rows": rows})
            X_norm = X / attrs[:, np.newaxis]
            step = f"Normalisation(method=attribute, column={attr_col})"

        elif params.method == "reference":
            # Step 1: Reference spectrum (fitted mean or user input)
            if reference is not None:
                check_axis("reference", reference.axis, spectra.axis)
                m = reference.X.mean(axis=0)
            else:
                m = X.mean(axis=0)
            # Step 2: Reject zero reference (constant spectrum)
            if np.ptp(m) == 0:
                raise BlockInputError(BLOCK_CONSTANT_SPECTRA, {"reference": "mean"})
            # Step 3: Normalise each spectrum by the reference
            X_norm = X / m[np.newaxis, :]
            step = "Normalisation(method=reference)"
        else:
            # Should not happen: parse_params validates choices
            raise ValueError(f"Unknown normalisation method: {params.method}")

        return spectra.with_X(X_norm, step=step)


# Fitted variant for reference method (MSC-like: reference learned in fit)
# This is a separate block to keep the simple stateless version above
class NormalisationReference(Block):
    block_id = "preprocess.normalisation_reference"
    version = "1.0.0"
    icon = "glyph-normalisation-ref"
    references = ("rinnan2009review",)
    fitted = True
    inputs = (
        port("spectra", "Spectra"),
        port("reference", "Spectra", required=False, axis_match="spectra"),
    )
    outputs = (port("spectra", "Spectra"), port("transform", "Transform"))
    params_type = NoParams

    def fit(
        self,
        spectra: SpectralDataset,
        params: NoParams,  # noqa: ARG002
        reference: SpectralDataset | None = None,
    ) -> State:
        # Step 1: Reference spectrum m: column mean of training rows or user input
        if reference is not None:
            check_axis("reference", reference.axis, spectra.axis)
        source = spectra if reference is None else reference
        m = source.X.mean(axis=0)
        kind = "mean" if reference is None else "input"

        if np.any(m == 0):
            raise BlockInputError("BLOCK_VALUES_NOT_POSITIVE", {"reference": kind})

        return State(
            {
                "reference": kind,
                "n_reference_rows": source.n_samples,
                "axis_unit": spectra.axis.unit,
            },
            {"m": m, "axis": spectra.axis.values},
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: NoParams,  # noqa: ARG002
        state: State,
        reference: SpectralDataset | None = None,  # noqa: ARG002
    ) -> SpectralDataset:
        X = spectra.X
        m = state.arrays["m"]
        fitted_axis = Axis(state.arrays["axis"], cast(AxisUnit, state.values["axis_unit"]))
        check_axis("spectra", spectra.axis, fitted_axis)

        # Step 2: Normalise by the fitted reference
        X_norm = X / m[np.newaxis, :]

        step = f"NormalisationReference(reference={state.values['reference']}, rows={state.values['n_reference_rows']})"
        return spectra.with_X(X_norm, step=step)
