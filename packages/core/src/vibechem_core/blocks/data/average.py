# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/data/average.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/widgets/owaverage.py
# (average_table) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; grouping supports
# ``group_ids``, ``classes``, a metadata column, ``sample_id``, or ``all``; y is
# aggregated like X, and mixed classes follow ``class_conflict``.
"""
Block:          Average replicates by group
Class:          data
Ports:          in  -> spectra : Spectra
                out -> spectra : Spectra
Reference:      — (behaviour as orange-spectroscopy ``owaverage``)
METHODS:        docs/METHODS.md#average
Implementation: port of osp ``average_table`` logic on ``SpectralDataset``
Fitted:         No
Reviewer:       Quan

One output row per group, in first-appearance order: ``X`` and ``y`` aggregated
with ``method`` (NaN-aware), numeric metadata aggregated the same way, other
metadata from the first member, classes resolved via ``class_conflict`` when a
group is mixed. ``row_index`` is the first member's, ``sample_id`` and
``group_ids`` are the group labels (DATA_MODEL.md §4.2).
"""

from __future__ import annotations

import math
import warnings
from collections import Counter
from dataclasses import dataclass, replace
from typing import cast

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
from vibechem_core.errors import BlockInputError, ParamError


@dataclass(frozen=True)
class AverageParams:
    method: str = Param("mean", choices=("mean", "median"))
    group_by: str = Param(
        "group_ids", choices=("group_ids", "classes", "metadata", "sample_id", "all")
    )
    group_column: str = Param("", visible_if=("group_by", ("metadata",)))
    class_conflict: str = Param("drop", choices=("drop", "majority", "first", "error"))


def _metadata_label(value: object) -> str:
    """Format one metadata cell as a non-empty group label."""
    if isinstance(value, np.generic):
        value = cast(object, value.item())
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, int):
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


def _labels(spectra: SpectralDataset, params: AverageParams) -> list[str]:
    """Resolve the per-row group labels according to ``params.group_by``."""
    if params.group_by == "all":
        return ["all"] * spectra.n_samples
    if params.group_by == "sample_id":
        return list(spectra.sample_ids)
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
    # params.group_by == "metadata"
    meta = spectra.metadata or {}
    if not params.group_column or params.group_column not in meta:
        raise ParamError(BLOCK_PARAM_INVALID, {"param_id": "group_column", "reason": "constraint"})
    return [_metadata_label(v) for v in meta[params.group_column].tolist()]


def _groups(spectra: SpectralDataset, params: AverageParams) -> list[tuple[str, list[int]]]:
    """``(group label, member positions)`` in first-appearance order."""
    order: list[str] = []
    members: dict[str, list[int]] = {}
    for i, group in enumerate(_labels(spectra, params)):
        if group not in members:
            members[group] = []
            order.append(group)
        members[group].append(i)
    return [(group, members[group]) for group in order]


def _aggregate(
    values: NDArray[np.float64], groups: list[tuple[str, list[int]]], method: str
) -> NDArray[np.float64]:
    """Aggregate each group's rows (NaN-aware; an all-NaN group column stays NaN)."""
    out = np.empty((len(groups), values.shape[1]), dtype=np.float64)
    reduce = np.nanmean if method == "mean" else np.nanmedian
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)  # all-NaN slice -> NaN, intended
        for r, (_, idx) in enumerate(groups):
            out[r] = reduce(values[idx], axis=0)
    return out


class Average(Block):
    block_id = "data.average"
    version = "1.0.0"
    icon = "glyph-average"
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)
    params_type = AverageParams

    def apply(self, spectra: SpectralDataset, params: AverageParams) -> SpectralDataset:
        # Step 1: the groups (first-appearance order)
        groups = _groups(spectra, params)

        # Step 2: aggregate X and y; resolve classes via class_conflict when mixed
        X_avg = _aggregate(spectra.X, groups, params.method)
        y_avg = None if spectra.y is None else _aggregate(spectra.y, groups, params.method)
        classes_avg: tuple[str, ...] | None = None
        dropped = False
        if spectra.classes is not None:
            unanimous = all(len({spectra.classes[i] for i in idx}) == 1 for _, idx in groups)
            if unanimous or params.class_conflict == "first":
                classes_avg = tuple(spectra.classes[idx[0]] for _, idx in groups)
            elif params.class_conflict == "majority":
                classes_avg = tuple(
                    Counter(spectra.classes[i] for i in idx).most_common(1)[0][0]
                    for _, idx in groups
                )
            elif params.class_conflict == "drop":
                dropped = True
            else:  # params.class_conflict == "error"
                raise ParamError(
                    BLOCK_PARAM_INVALID, {"param_id": "class_conflict", "reason": "constraint"}
                )

        # Step 3: metadata — numeric aggregated, the rest from the first member
        metadata_avg = None
        if spectra.metadata is not None:
            metadata_avg = {}
            for name, column in spectra.metadata.items():
                if column.dtype.kind in "iuf":
                    agg = _aggregate(column.astype(np.float64)[:, None], groups, params.method)
                    metadata_avg[name] = agg[:, 0]
                else:
                    firsts = np.empty(len(groups), dtype=column.dtype)
                    for r, (_, idx) in enumerate(groups):
                        firsts[r] = column[idx[0]]
                    metadata_avg[name] = firsts

        # Step 4: one row per group — row_index of the first member, sample_id the
        # group label, no spatial layout (averaged pixels have no position)
        group_desc = (
            f"metadata:{params.group_column}" if params.group_by == "metadata" else params.group_by
        )
        step = (
            f"Average(method={params.method}, group_by={group_desc}, "
            f"class_conflict={params.class_conflict}, groups={len(groups)}"
        )
        step += "; classes=dropped" if dropped else ""
        step += ")"
        return replace(
            spectra,
            X=X_avg,
            sample_ids=tuple(group for group, _ in groups),
            row_index=np.array([spectra.row_index[idx[0]] for _, idx in groups], dtype=np.int64),
            group_ids=tuple(group for group, _ in groups),
            y=y_avg,
            classes=classes_avg,
            class_column=None if dropped else spectra.class_column,
            metadata=metadata_avg,
            spatial=None,
            history=(*spectra.history, step),
        )
