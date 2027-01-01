# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/explore/correlation.py
# Ported from pengoo eda_spectra.py (_pearson_profile) (owner's code, relicensed
# GPL-3.0-or-later by the author).
# Changes: SpectralDataset input, multi-Y support, Pearson and Spearman options,
# sample-by-sample and variable-by-variable correlation matrices, Table output.
"""
Block:          Correlation spectrum and correlation matrix
Class:          explore
Ports:          in  -> spectra     : Spectra
                out -> correlation : Table
Reference:      Virtanen et al. (2020), Nat. Methods 17, 261-272 (SciPy rankdata)
METHODS:        docs/METHODS.md#correlation
Implementation: port of pengoo ``_pearson_profile`` for correlation spectrum and
                vectorised NumPy correlation matrices; Spearman via ``scipy.stats.rankdata``
Fitted:         No (descriptive correlation over the input spectra)
Reviewer:       Quan

Three modes:
- ``spectrum``: correlation between every spectral variable and each Y column
  (columns: ``wavelength``, ``r_<y_col>`` ...).
- ``samples``: sample-by-sample correlation matrix (columns: ``row_index``,
  ``sample_id``, then one column per sample).
- ``variables``: wavelength-by-wavelength correlation matrix (columns: ``wavelength``,
  then one column per axis point named by its float value).

A constant series has no correlation: its values are ``NaN``, with the warning
``BLOCK_CONSTANT_COLUMNS`` (wavelengths), ``METRIC_UNDEFINED`` (a Y column) or
``BLOCK_CONSTANT_SPECTRA`` (spectra, mode ``samples``). When every Y column is constant the
block raises ``BLOCK_CONSTANT_RESPONSE``. Values are clipped to ``[-1, 1]`` to prevent
floating-point overshoot.
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    Block,
    Param,
    port,
)
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_COLUMNS, BLOCK_CONSTANT_SPECTRA
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE, BLOCK_MISSING_VALUES
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam, ParamError, VibeChemWarning
from vibechem_core.metrics import METRIC_UNDEFINED

MODES = ("spectrum", "samples", "variables")
METHODS = ("pearson", "spearman")
_RESERVED_SAMPLE_COLS = frozenset({"row_index", "sample_id"})


@dataclass(frozen=True)
class CorrelationParams:
    mode: str = Param("spectrum", choices=MODES, essential=True, control="segmented")
    method: str = Param("pearson", choices=METHODS, essential=True, control="segmented")


def _rank(arr: NDArray[np.float64], *, axis: int) -> NDArray[np.float64]:
    """Average-tie ranks along ``axis`` via ``scipy.stats.rankdata``."""
    from scipy import stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

    return np.asarray(cast(Any, stats).rankdata(arr, axis=axis), dtype=np.float64)


def _warn_constant(code: str, key: str, constant: NDArray[np.bool_]) -> None:
    """Coded warning with the positions of the constant series, if there are any."""
    if constant.any():
        positions: list[ErrorParam] = [int(i) for i in np.flatnonzero(constant)]
        warnings.warn(VibeChemWarning(code, {key: positions}), stacklevel=3)


def _pearson_profile(X: NDArray[np.float64], y: NDArray[np.float64]) -> NDArray[np.float64]:
    """Pearson r between every column of ``X`` (n, p) and 1-D vector ``y`` (n,)."""
    Xc = X - X.mean(axis=0, keepdims=True)
    yc = y - y.mean()
    num = Xc.T @ yc
    den = np.sqrt((Xc**2).sum(axis=0)) * np.sqrt(float((yc**2).sum()))
    den[(np.ptp(X, axis=0) == 0) | (np.ptp(y) == 0)] = 0.0  # a rounded mean leaves den > 0
    with np.errstate(divide="ignore", invalid="ignore"):
        r = np.where(den > 0.0, np.clip(num / den, -1.0, 1.0), np.nan)
    return np.asarray(r, dtype=np.float64)


def _pearson_matrix(A: NDArray[np.float64]) -> NDArray[np.float64]:
    """Row-by-row Pearson correlation matrix of ``A`` (m, d) -> (m, m)."""
    Ac = A - A.mean(axis=1, keepdims=True)
    norms = np.sqrt((Ac**2).sum(axis=1))
    norms[np.ptp(A, axis=1) == 0] = 0.0  # a rounded mean leaves a norm > 0
    den = np.outer(norms, norms)
    with np.errstate(divide="ignore", invalid="ignore"):
        R = np.where(den > 0.0, np.clip((Ac @ Ac.T) / den, -1.0, 1.0), np.nan)
    valid = norms > 0.0
    R[valid, valid] = 1.0
    return np.asarray(R, dtype=np.float64)


def _unique_name(base: str, used: set[str]) -> str:
    """Return ``base`` if unused, else ``corr_<base>`` (with numeric suffix if still taken)."""
    if base not in used:
        used.add(base)
        return base
    candidate = f"corr_{base}"
    suffix = 2
    while candidate in used:
        candidate = f"corr_{base}_{suffix}"
        suffix += 1
    used.add(candidate)
    return candidate


class Correlation(Block):
    block_id = "explore.correlation"
    version = "1.0.1"
    icon = "glyph-correlation"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("correlation", "Table"),)
    params_type = CorrelationParams

    def apply(self, spectra: SpectralDataset, params: CorrelationParams) -> dict[str, NDArray[Any]]:
        X = spectra.X
        if np.isnan(X).any():
            raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
        n, p = spectra.n_samples, spectra.n_variables

        # Step 1: Validate mode requirements (Y present for spectrum; >= 2 observations)
        if params.mode == "spectrum":
            if spectra.y is None:
                raise BlockInputError(
                    BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "y"}
                )
            if np.isnan(spectra.y).any():
                raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
            if n < 2:
                raise ParamError(
                    BLOCK_PARAM_INVALID,
                    {"param_id": "mode", "reason": "constraint", "constraint": "n_samples >= 2"},
                )

            constant_y = np.ptp(spectra.y, axis=0) == 0
            if constant_y.all():
                raise BlockInputError(BLOCK_CONSTANT_RESPONSE, {"port_id": "spectra"})
            _warn_constant(BLOCK_CONSTANT_COLUMNS, "columns", np.ptp(X, axis=0) == 0)
            for k in np.flatnonzero(constant_y):
                warnings.warn(
                    VibeChemWarning(
                        METRIC_UNDEFINED,
                        {"metric": f"r_{spectra.y_columns[k]}", "reason": "constant_y"},
                    ),
                    stacklevel=2,
                )

            # Step 2: Rank-transform for Spearman, then compute r per wavelength and Y column
            X_work = _rank(X, axis=0) if params.method == "spearman" else X
            y_work = _rank(spectra.y, axis=0) if params.method == "spearman" else spectra.y
            table: dict[str, NDArray[Any]] = {"wavelength": spectra.axis.values.copy()}
            for k, col in enumerate(spectra.y_columns):
                table[f"r_{col}"] = _pearson_profile(X_work, y_work[:, k])
            return table

        if params.mode == "samples":
            if p < 2:
                raise ParamError(
                    BLOCK_PARAM_INVALID,
                    {
                        "param_id": "mode",
                        "reason": "constraint",
                        "constraint": "n_variables >= 2",
                    },
                )

            # Step 3: Sample-by-sample correlation matrix across wavelengths
            _warn_constant(BLOCK_CONSTANT_SPECTRA, "rows", np.ptp(X, axis=1) == 0)
            X_work = _rank(X, axis=1) if params.method == "spearman" else X
            corr = _pearson_matrix(X_work)
            table = {
                "row_index": spectra.row_index,
                "sample_id": np.array(spectra.sample_ids, dtype=np.str_),
            }
            used = set(_RESERVED_SAMPLE_COLS)
            for i, sid in enumerate(spectra.sample_ids):
                table[_unique_name(sid, used)] = corr[:, i]
            return table

        # params.mode == "variables"
        if n < 2:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": "mode", "reason": "constraint", "constraint": "n_samples >= 2"},
            )

        # Step 4: Variable-by-variable correlation matrix across samples
        _warn_constant(BLOCK_CONSTANT_COLUMNS, "columns", np.ptp(X, axis=0) == 0)
        X_work = _rank(X, axis=0) if params.method == "spearman" else X
        corr = _pearson_matrix(X_work.T)
        table = {"wavelength": spectra.axis.values.copy()}
        for j, wl in enumerate(spectra.axis.values):
            table[str(float(wl))] = corr[:, j]
        return table
