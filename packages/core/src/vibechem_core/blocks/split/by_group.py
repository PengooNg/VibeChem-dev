# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/split/by_group.py
"""
Block:          Hold-out split by group (named test groups or random group draw)
Class:          split
Ports:          in  -> spectra : Spectra
                out -> folds   : Folds
                out -> train   : Spectra
                out -> test    : Spectra
Reference:      Esbensen & Geladi (2010), J. Chemometrics 24, 168-187
METHODS:        docs/METHODS.md#split-by-group, #group-aware-split
Implementation: own NumPy code using shared split helpers
Fitted:         No (row selection is a design step; nothing is fitted on test rows)
Reviewer:       Quan

Keeps every group from ``group_by`` (``group_ids``, ``classes``, or a ``metadata`` column)
intact across training and test sets. Groups can be held out explicitly by comma-separated
names (``select_by = groups``) or drawn at random by fraction/count using the Generator.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    Block,
    Param,
    port,
)
from vibechem_core.blocks.split import (
    BLOCK_MISSING_VALUES,
    SPLIT_OUTPUTS,
    SplitOutputs,
    groups_intact,
    holdout_mask,
    metadata_label,
    n_test_units,
)
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError

GROUP_BY = ("group_ids", "classes", "metadata")
SELECT_BY = ("groups", "fraction", "count")


@dataclass(frozen=True)
class ByGroupParams:
    group_by: str = Param("group_ids", choices=GROUP_BY)
    group_column: str = Param("", visible_if=("group_by", ("metadata",)))
    select_by: str = Param("groups", choices=SELECT_BY)
    test_groups: str = Param("", visible_if=("select_by", ("groups",)))
    test_fraction: float = Param(0.25, min=0.0, max=1.0, visible_if=("select_by", ("fraction",)))
    n_test: int = Param(1, min=1, visible_if=("select_by", ("count",)))
    seed: int = Param(0, min=0, visible_if=("select_by", ("fraction", "count")))


@dataclass(frozen=True)
class _GroupSize:
    size_by: str
    test_fraction: float
    n_test: int


def _group_labels(spectra: SpectralDataset, params: ByGroupParams) -> list[str]:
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
    return [metadata_label(v, "group_column") for v in meta[params.group_column].tolist()]


class SplitByGroup(Block):
    block_id = "split.by_group"
    version = "1.0.0"
    icon = "glyph-split-group"
    references = ("esbensen2010validation",)
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = SPLIT_OUTPUTS
    params_type = ByGroupParams

    def apply(
        self,
        spectra: SpectralDataset,
        params: ByGroupParams,
        rng: np.random.Generator | None = None,
    ) -> SplitOutputs:
        if np.isnan(spectra.X).any() or (spectra.y is not None and np.isnan(spectra.y).any()):
            raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})

        # Step 1: Resolve group label per row and collect unique groups in first-appearance order
        labels = _group_labels(spectra, params)
        unique_groups = list(dict.fromkeys(labels))
        if len(unique_groups) < 2:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": "group_by",
                    "reason": "constraint",
                    "constraint": "at least 2 groups required",
                },
            )

        # Step 2: Choose whole test groups explicitly or by seeded random draw
        if params.select_by == "groups":
            listed = [g.strip() for g in params.test_groups.split(",") if g.strip()]
            if not listed:
                raise ParamError(
                    BLOCK_PARAM_INVALID,
                    {
                        "param_id": "test_groups",
                        "reason": "constraint",
                        "constraint": "at least one test group required",
                    },
                )
            present = set(unique_groups)
            for name in listed:
                if name not in present:
                    raise ParamError(
                        BLOCK_PARAM_INVALID,
                        {"param_id": "test_groups", "reason": "constraint", "value": name},
                    )
            chosen = set(listed)
            if len(chosen) >= len(unique_groups):
                raise ParamError(
                    BLOCK_PARAM_INVALID,
                    {
                        "param_id": "test_groups",
                        "reason": "constraint",
                        "constraint": "at least one training group must remain",
                    },
                )
            recorded_seed: int | None = None
        else:
            size = _GroupSize(params.select_by, params.test_fraction, params.n_test)
            n_test = n_test_units(size, len(unique_groups))
            generator = np.random.default_rng(params.seed) if rng is None else rng
            drawn = int(generator.integers(2**32))
            idx = np.random.default_rng(drawn).choice(
                len(unique_groups), size=n_test, replace=False
            )
            chosen = {unique_groups[int(i)] for i in idx}
            recorded_seed = params.seed if rng is None else drawn

        # Step 3: Expand selected groups to rows; record whether dataset group_ids remain intact
        is_test = np.array([lbl in chosen for lbl in labels], dtype=bool)
        respected = groups_intact(spectra, is_test)
        step = f"SplitByGroup(group_by={params.group_by}, select_by={params.select_by})"
        return holdout_mask(spectra, is_test, respected, recorded_seed, step)
