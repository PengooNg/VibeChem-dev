# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/explore/snr.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/widgets/owsnr.py
# (calc_table_np) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table/Qt widget plumbing and bottleneck replaced by SpectralDataset
# and plain NumPy; grouping supports group_ids, classes, a metadata column or all rows;
# ddof defaults to 1 (METHODS.md §1, option 0 matches osp); zero-SD or insufficient
# replicate counts yield NaN instead of inf, with a coded warning.
"""
Block:          Signal-to-noise ratio (SNR), mean or SD per group
Class:          explore
Ports:          in  -> spectra : Spectra
                out -> spectra : Spectra
Reference:      — (behaviour as orange-spectroscopy ``owsnr``)
METHODS:        docs/METHODS.md#snr
Implementation: port of osp ``owsnr.calc_table_np`` in plain NumPy on ``SpectralDataset``
                (THIRD_PARTY.md)
Fitted:         No (per-group summary across replicates)
Reviewer:       Quan

Outputs one spectrum per group in first-appearance order: ``mean / std`` (``snr``),
``mean``, or ``std`` per wavelength, with ``sample_id`` and ``group_id`` set to the
group label, ``row_index`` from the first member, and metadata column ``n_replicates``.
Undefined values are ``NaN`` with a warning: ``METRIC_UNDEFINED`` (``n_lt_2``, the groups in
``class``) for groups of one spectrum, ``BLOCK_CONSTANT_COLUMNS`` for wavelengths where the
replicates of a group are all equal (SD 0, so no SNR).
"""

from __future__ import annotations

import math
import warnings
from dataclasses import dataclass
from typing import cast

import numpy as np

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    Block,
    Param,
    port,
)
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_COLUMNS
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam, ParamError, VibeChemWarning
from vibechem_core.metrics import METRIC_UNDEFINED

OUTPUTS = ("snr", "mean", "std")
GROUP_BY = ("group_ids", "classes", "metadata", "all")


@dataclass(frozen=True)
class SNRParams:
    output: str = Param("snr", choices=OUTPUTS)
    group_by: str = Param("group_ids", choices=GROUP_BY)
    group_column: str = Param("", visible_if=("group_by", ("metadata",)))
    ddof: int = Param(1, choices=(0, 1), visible_if=("output", ("snr", "std")))


def _metadata_label(value: object) -> str:
    """Format one metadata cell as a non-empty group label (matching ``data.average``)."""
    if isinstance(value, np.generic):
        value = cast(object, value.item())
    if isinstance(value, bool | int):
        return str(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ParamError(
                BLOCK_PARAM_INVALID, {"param_id": "group_column", "reason": "constraint"}
            )
        return str(int(value)) if value.is_integer() and abs(value) < 2**53 else repr(value)
    label = str(value)
    if not label.strip():
        raise ParamError(BLOCK_PARAM_INVALID, {"param_id": "group_column", "reason": "constraint"})
    return label


def _labels(spectra: SpectralDataset, params: SNRParams) -> list[str]:
    """Resolve per-row group labels according to ``params.group_by``."""
    if params.group_by == "all":
        return ["all"] * spectra.n_samples
    if params.group_by == "group_ids":
        if spectra.group_ids is None or any(not g for g in spectra.group_ids):
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "groups"}
            )
        return list(spectra.group_ids)
    if params.group_by == "classes":
        if spectra.classes is None or any(not c for c in spectra.classes):
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "classes"}
            )
        return list(spectra.classes)
    meta = spectra.metadata or {}
    if not params.group_column or params.group_column not in meta:
        raise ParamError(BLOCK_PARAM_INVALID, {"param_id": "group_column", "reason": "constraint"})
    return [_metadata_label(v) for v in meta[params.group_column].tolist()]


def _groups(spectra: SpectralDataset, params: SNRParams) -> list[tuple[str, list[int]]]:
    """``(group label, member positions)`` in first-appearance order."""
    order: list[str] = []
    members: dict[str, list[int]] = {}
    for i, label in enumerate(_labels(spectra, params)):
        if label not in members:
            members[label] = []
            order.append(label)
        members[label].append(i)
    return [(label, members[label]) for label in order]


class SNR(Block):
    block_id = "explore.snr"
    version = "1.0.0"
    icon = "glyph-snr"
    references = ()
    fitted = False
    cost = "light"
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)
    params_type = SNRParams

    def apply(self, spectra: SpectralDataset, params: SNRParams) -> SpectralDataset:
        X = spectra.X
        if np.isnan(X).any():
            raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})

        # Step 1: Partition rows into groups in first-appearance order
        groups = _groups(spectra, params)
        n_groups, p = len(groups), spectra.n_variables
        out = np.full((n_groups, p), np.nan, dtype=np.float64)
        single: list[str] = []
        flat = np.zeros(p, dtype=bool)

        # Step 2: Per group compute mean, std (ddof) or mean / std (NaN where count <= ddof or std == 0)
        for r, (label, idx) in enumerate(groups):
            subset = X[idx]
            mean = subset.mean(axis=0)
            if params.output == "mean":
                out[r] = mean
                continue
            if len(idx) <= params.ddof:
                single.append(label)
                continue
            sd = subset.std(axis=0, ddof=params.ddof)
            sd[np.ptp(subset, axis=0) == 0] = 0.0  # a rounded mean leaves an SD > 0
            if params.output == "std":
                out[r] = sd
            else:
                if len(idx) < 2:
                    single.append(label)
                else:
                    flat |= sd == 0.0
                with np.errstate(divide="ignore", invalid="ignore"):
                    out[r] = np.where(sd > 0.0, mean / sd, np.nan)

        if single:
            warnings.warn(
                VibeChemWarning(
                    METRIC_UNDEFINED,
                    {"metric": params.output, "reason": "n_lt_2", "class": ", ".join(single)},
                ),
                stacklevel=2,
            )
        if flat.any():
            columns: list[ErrorParam] = [int(j) for j in np.flatnonzero(flat)]
            warnings.warn(
                VibeChemWarning(BLOCK_CONSTANT_COLUMNS, {"columns": columns}), stacklevel=2
            )

        # Step 3: Build one output spectrum per group on the same spectral axis
        labels = [label for label, _ in groups]
        first_rows = np.array([spectra.row_index[idx[0]] for _, idx in groups], dtype=np.int64)
        counts = np.array([len(idx) for _, idx in groups], dtype=np.int64)
        group_desc = (
            f"metadata:{params.group_column}" if params.group_by == "metadata" else params.group_by
        )
        step = f"SNR(output={params.output}, group_by={group_desc}, ddof={params.ddof})"
        return SpectralDataset(
            out,
            spectra.axis,
            signal_unit="arbitrary" if params.output == "snr" else spectra.signal_unit,
            sample_ids=labels,
            row_index=first_rows,
            source_id=spectra.source_id,
            group_ids=labels,
            metadata={"n_replicates": counts},
            history=(*spectra.history, step),
        )
