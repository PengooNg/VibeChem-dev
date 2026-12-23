# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/data/transform_columns.py
"""
Block:          Transform Y or metadata columns (log10, ln, square root, power, inverse)
Class:          data
Ports:          in  -> spectra : Spectra
                out -> spectra : Spectra
Reference:      — (elementary functions)
METHODS:        docs/METHODS.md#transform-columns
Implementation: own NumPy code (one ufunc per method)
Fitted:         No (point-wise with fixed constants; safe inside CV without refitting)
Reviewer:       Quan

Each value v of the chosen columns becomes f(v + offset); the spectra X never change. NaN
stays NaN; a value outside the domain of f is an error, never a new NaN or inf. A replaced
or added Y column has no unit (``""``): log10(mg/kg) is not in mg/kg.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import Any

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    Block,
    Param,
    port,
)
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam, ParamError


@dataclass(frozen=True)
class TransformColumnsParams:
    target: str = Param(
        "y", choices=("y", "metadata"), essential=True, control="segmented", preview=True
    )
    # shortcut: no names with a comma, until the ``list`` type (R134)
    columns: str = Param("", essential=True, control="column_picker", preview=True)
    method: str = Param(
        "log10",
        choices=("log10", "ln", "sqrt", "power", "inverse"),
        essential=True,
        control="segmented",
        preview=True,
    )
    exponent: float = Param(
        2.0, visible_if=("method", ("power",)), essential=True, control="slider", preview=True
    )
    offset: float = Param(0.0, preview=True)
    overwrite: bool = Param(True, preview=True)


class TransformColumns(Block):
    block_id = "data.transform_columns"
    version = "1.0.0"
    icon = "glyph-transform"
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)
    params_type = TransformColumnsParams

    def apply(self, spectra: SpectralDataset, params: TransformColumnsParams) -> SpectralDataset:
        # Step 1: resolve the listed columns (none listed: every Y column)
        source = _numeric_columns(spectra, params.target)
        listed = [name.strip() for name in params.columns.split(",") if name.strip()]
        names = list(dict.fromkeys(listed)) or (list(source) if params.target == "y" else [])
        if not set(names) <= set(source) or (params.target == "metadata" and not names):
            raise _invalid("columns")

        # Step 2: transform the values of each column (domain checked first)
        new = {
            name if params.overwrite else f"{name}_{params.method}": _transform(
                source[name], params
            )
            for name in names
        }

        # Step 3: replace the columns, or append them under names that are still free
        metadata = dict(spectra.metadata or {})
        taken = {"sample_id", "group_id", spectra.class_column, *spectra.y_columns, *metadata}
        if not params.overwrite and taken & set(new):
            raise _invalid("overwrite")
        step = (
            f"TransformColumns(target={params.target}, columns={','.join(names)}, "
            f"method={params.method}, "
            + (f"exponent={params.exponent}, " if params.method == "power" else "")
            + f"offset={params.offset}, overwrite={params.overwrite})"
        )
        history = (*spectra.history, step)
        if params.target == "metadata":
            return replace(spectra, metadata=metadata | new, history=history)
        columns = source | new
        units = dict(zip(spectra.y_columns, spectra.y_units, strict=True)) | dict.fromkeys(new, "")
        return replace(
            spectra,
            y=np.column_stack(list(columns.values())) if columns else spectra.y,
            y_columns=tuple(columns),
            y_units=tuple(units.values()),
            history=history,
        )


def _numeric_columns(spectra: SpectralDataset, target: str) -> dict[str, NDArray[Any]]:
    if target == "metadata":
        return {k: v for k, v in (spectra.metadata or {}).items() if v.dtype.kind in "iuf"}
    if spectra.y is None:
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "y"}
        )
    return dict(zip(spectra.y_columns, spectra.y.T, strict=True))


def _transform(values: NDArray[Any], params: TransformColumnsParams) -> NDArray[np.float64]:
    missing = np.isnan(values)
    with np.errstate(all="ignore"):  # every value that is not finite is rejected below
        v = values.astype(np.float64) + params.offset
        if params.method in ("log10", "ln"):
            if (v <= 0).any():
                raise _invalid("method", "values + offset must be > 0")
            out = np.log10(v) if params.method == "log10" else np.log(v)
        elif params.method == "sqrt":
            if (v < 0).any():
                raise _invalid("method", "values + offset must be >= 0")
            out = np.sqrt(v)
        elif params.method == "inverse":
            if (v == 0).any():
                raise _invalid("method", "values + offset must be != 0")
            out = 1.0 / v
        else:
            out = np.power(v, params.exponent)
    if not (np.isfinite(v) & np.isfinite(out))[~missing].all():
        raise _invalid("exponent" if params.method == "power" else "method")
    out[missing] = np.nan  # NumPy gives nan ** 0 = 1
    return out


def _invalid(param_id: str, constraint: str | None = None) -> ParamError:
    params: dict[str, ErrorParam] = {"param_id": param_id, "reason": "constraint"}
    if constraint is not None:
        params["constraint"] = constraint
    return ParamError(BLOCK_PARAM_INVALID, params)
