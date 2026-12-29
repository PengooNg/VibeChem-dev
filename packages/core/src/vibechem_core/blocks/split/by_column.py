# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/split/by_column.py
"""
Block:          Hold-out split by a user metadata column
Class:          split
Ports:          in  -> spectra : Spectra
                out -> folds   : Folds
                out -> train   : Spectra
                out -> test    : Spectra
Reference:      Esbensen & Geladi (2010), J. Chemometrics 24, 168-187
METHODS:        docs/METHODS.md#split-by-column, #group-aware-split
Implementation: own NumPy code using shared split helpers
Fitted:         No (row selection is a design step; nothing is fitted on test rows)
Reviewer:       Quan

Assigns every row to ``train`` or ``test`` according to a user-provided metadata column
(for example ``split`` holding ``train`` / ``test``). Every row must match either
``train_value`` or ``test_value``; when ``group_aware`` is true and ``group_ids`` are
present, any split that breaks a group across train and test is rejected.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, port
from vibechem_core.blocks import group_codes
from vibechem_core.blocks.split import (
    BLOCK_MISSING_VALUES,
    SPLIT_OUTPUTS,
    SplitOutputs,
    groups_intact,
    holdout_mask,
    metadata_label,
)
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError


@dataclass(frozen=True)
class ByColumnParams:
    column: str = Param("", essential=True, control="column_picker", preview=True)
    train_value: str = Param("train", essential=True, preview=True)
    test_value: str = Param("test", essential=True, preview=True)
    group_aware: bool = Param(True, preview=True)


class SplitByColumn(Block):
    block_id = "split.by_column"
    version = "1.0.0"
    icon = "glyph-split-column"
    references = ("esbensen2010validation",)
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = SPLIT_OUTPUTS
    params_type = ByColumnParams

    def apply(self, spectra: SpectralDataset, params: ByColumnParams) -> SplitOutputs:
        if np.isnan(spectra.X).any() or (spectra.y is not None and np.isnan(spectra.y).any()):
            raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})

        # Step 1: Validate column existence and distinct non-empty train/test labels
        meta = spectra.label_columns()
        if not params.column or params.column not in meta:
            raise ParamError(BLOCK_PARAM_INVALID, {"param_id": "column", "reason": "constraint"})
        train_label = params.train_value.strip()
        test_label = params.test_value.strip()
        if not train_label:
            raise ParamError(
                BLOCK_PARAM_INVALID, {"param_id": "train_value", "reason": "constraint"}
            )
        if not test_label or test_label == train_label:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": "test_value",
                    "reason": "constraint",
                    "constraint": "test_value != train_value",
                },
            )

        # Step 2: Classify every row and reject unknown values or an empty side
        labels = [metadata_label(v, "column") for v in meta[params.column].tolist()]
        for lbl in labels:
            if lbl not in (train_label, test_label):
                raise ParamError(
                    BLOCK_PARAM_INVALID,
                    {
                        "param_id": "column",
                        "reason": "constraint",
                        "constraint": f"every row is {train_label!r} or {test_label!r}",
                        "value": lbl,
                    },
                )
        is_test = np.array([lbl == test_label for lbl in labels], dtype=bool)
        if not is_test.any() or is_test.all():
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": "column",
                    "reason": "constraint",
                    "constraint": "both train and test must be non-empty",
                },
            )

        # Step 3: Enforce group integrity when group_aware is on
        if spectra.group_ids is not None and params.group_aware:
            group_codes(spectra)  # rejects empty group labels with BLOCK_INPUT_REQUIREMENT_MISSING
        intact = groups_intact(spectra, is_test)
        if params.group_aware and not intact:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": "column",
                    "reason": "constraint",
                    "constraint": "groups must not span train and test",
                },
            )

        # Step 4: Build hold-out folds, train and test outputs
        step = f"SplitByColumn(column={params.column!r})"
        return holdout_mask(spectra, is_test, intact, None, step)
