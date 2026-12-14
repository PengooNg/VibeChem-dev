# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/data/average.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/widgets/owaverage.py
# (average_table) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; groups are the
# dataset's ``group_ids``; y is aggregated like X, classes only when unanimous.
"""
Block:          Average replicates by group
Class:          data
Ports:          in  -> spectra : Spectra (requires groups)
                out -> spectra : Spectra
Reference:      — (behaviour as orange-spectroscopy ``owaverage``)
METHODS:        docs/METHODS.md#average
Implementation: port of osp ``average_table`` logic on ``SpectralDataset``
Fitted:         No
Reviewer:       Quan

One output row per group, in first-appearance order: ``X`` and ``y`` aggregated
with ``method`` (NaN-aware), numeric metadata aggregated the same way, other
metadata from the first member, classes only when unanimous. ``row_index`` is
the first member's, ``sample_id`` the group label (DATA_MODEL.md §4.2).
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass, replace

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, Block, Param, port
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError


@dataclass(frozen=True)
class AverageParams:
    method: str = Param("mean", choices=("mean", "median"))


def _groups(spectra: SpectralDataset) -> list[tuple[str, list[int]]]:
    """``(group label, member positions)`` in first-appearance order."""
    if spectra.group_ids is None:
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "groups"}
        )
    order: list[str] = []
    members: dict[str, list[int]] = {}
    for i, group in enumerate(spectra.group_ids):
        if not group:
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "groups"}
            )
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
    inputs = (port("spectra", "Spectra", requires=("groups",)),)
    outputs = (port("spectra", "Spectra"),)
    params_type = AverageParams

    def apply(self, spectra: SpectralDataset, params: AverageParams) -> SpectralDataset:
        # Step 1: the groups (first-appearance order)
        groups = _groups(spectra)

        # Step 2: aggregate X and y; classes only when every group is unanimous
        X_avg = _aggregate(spectra.X, groups, params.method)
        y_avg = None if spectra.y is None else _aggregate(spectra.y, groups, params.method)
        classes_avg: tuple[str, ...] | None = None
        dropped = False
        if spectra.classes is not None:
            if all(len({spectra.classes[i] for i in idx}) == 1 for _, idx in groups):
                classes_avg = tuple(spectra.classes[idx[0]] for _, idx in groups)
            else:
                dropped = True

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
        step = f"Average(method={params.method}, groups={len(groups)}"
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
