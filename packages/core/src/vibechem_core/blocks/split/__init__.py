# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/split/__init__.py
"""Hold-out split blocks (docs/METHODS.md §4) and what they share.

Every split block selects whole sampling units: with ``group_aware`` and
``group_ids`` a unit is one group (METHODS.md#group-aware-split), otherwise one row.
``apply`` returns a dict keyed by output port: ``folds`` (one ``holdout`` fold),
``train`` and ``test`` spectra.
"""

from __future__ import annotations

import math
import warnings
from dataclasses import dataclass, replace
from typing import Protocol, TypedDict, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    Param,
    port,
)
from vibechem_core.block import BLOCK_MISSING_VALUES as BLOCK_MISSING_VALUES  # re-exported
from vibechem_core.blocks import group_codes
from vibechem_core.data import Fold, FoldSet, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning

# SPXY: all responses are equal, so the y term of the distance is undefined (METHODS.md N13).
BLOCK_CONSTANT_RESPONSE = "BLOCK_CONSTANT_RESPONSE"
# Warning: stratified random split found strata with fewer than 2 units; they go to
# training (METHODS.md#random-split).
BLOCK_SPLIT_STRATUM_TOO_SMALL = "BLOCK_SPLIT_STRATUM_TOO_SMALL"
# Warning: a hold-out split put spectra of one sample group on both sides (DATA_MODEL.md §7, R25).
VALIDATION_GROUPS_IGNORED = "VALIDATION_GROUPS_IGNORED"

# ``group_column`` items that name ``spectra.group_ids`` (a metadata column of that name wins).
REPLICATE_COLUMNS = ("__replicate__", "group_ids")

SPLIT_OUTPUTS = (port("folds", "Folds"), port("train", "Spectra"), port("test", "Spectra"))


class SplitOutputs(TypedDict):
    """What ``apply`` returns, keyed by output ``port_id``."""

    folds: FoldSet
    train: SpectralDataset
    test: SpectralDataset


@dataclass(frozen=True)
class SplitParams:
    size_by: str = Param("fraction", choices=("fraction", "count"))
    test_fraction: float = Param(0.25, min=0.0, max=1.0, visible_if=("size_by", ("fraction",)))
    n_test: int = Param(1, min=1, visible_if=("size_by", ("count",)))
    group_aware: bool = Param(True)


class SizeParams(Protocol):
    """Parameter objects with ``size_by``, ``test_fraction`` and ``n_test``."""

    @property
    def size_by(self) -> str: ...
    @property
    def test_fraction(self) -> float: ...
    @property
    def n_test(self) -> int: ...


def n_test_units(
    params: SizeParams, n_units: int, n_pool: int | None = None, n_strata: int = 1
) -> int:
    """Number of test units (``ceil(f * n_units)`` or ``n_test``).

    ``BLOCK_PARAM_INVALID`` unless both sets get at least ``n_strata`` units of the
    ``n_pool`` units that can be drawn (default: all ``n_units``).
    """
    if params.size_by == "count":
        param_id, n_test = "n_test", params.n_test
    else:
        # round first: 0.3 * 10 is 3.0000000000000004 and must not become 4
        param_id, n_test = "test_fraction", math.ceil(round(params.test_fraction * n_units, 9))
    high = (n_units if n_pool is None else n_pool) - n_strata
    if not n_strata <= n_test <= high:
        raise ParamError(
            BLOCK_PARAM_INVALID,
            {
                "param_id": param_id,
                "reason": "constraint",
                "constraint": f"{n_strata} <= n_test <= {high}",
            },
        )
    return n_test


def sampling_units(spectra: SpectralDataset, group_aware: bool) -> NDArray[np.intp]:
    """Unit number of each row: groups numbered by first appearance, or one unit per row.

    Raises ``BLOCK_MISSING_VALUES`` when X or y holds NaN (distances and strata would be
    silently wrong), ``BLOCK_INPUT_REQUIREMENT_MISSING`` for an empty group label.
    """
    if np.isnan(spectra.X).any() or (spectra.y is not None and np.isnan(spectra.y).any()):
        raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
    if spectra.group_ids is None or not group_aware:
        return np.arange(spectra.n_samples)
    codes = group_codes(spectra)
    first = np.unique(codes, return_index=True)[1]
    return np.argsort(np.argsort(first))[codes]


def require_two_groups(n_units: int, grouped: bool) -> None:
    """``BLOCK_PARAM_INVALID`` when a group-aware split has one group: it cannot fill both sets."""
    if grouped and n_units < 2:
        raise ParamError(
            BLOCK_PARAM_INVALID,
            {"param_id": "group_aware", "reason": "constraint", "constraint": "at least 2 groups"},
        )


def unit_means(values: NDArray[np.float64], units: NDArray[np.intp]) -> NDArray[np.float64]:
    """Mean of ``values`` rows per unit (rows of the result in unit order)."""
    n_units = int(units.max()) + 1
    sums = np.zeros((n_units, values.shape[1]))
    np.add.at(sums, units, values)
    return sums / np.bincount(units, minlength=n_units)[:, None]


def metadata_label(value: object, param_id: str) -> str:
    """Format one metadata cell as a non-empty label (shared by every grouping block)."""
    if isinstance(value, np.generic):
        value = cast(object, value.item())
    if isinstance(value, bool | int):
        return str(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ParamError(BLOCK_PARAM_INVALID, {"param_id": param_id, "reason": "constraint"})
        return str(int(value)) if value.is_integer() and abs(value) < 2**53 else repr(value)
    label = str(value).strip()
    if not label:
        raise ParamError(BLOCK_PARAM_INVALID, {"param_id": param_id, "reason": "constraint"})
    return label


def combined_group_labels(spectra: SpectralDataset, group_column: str) -> list[str]:
    """Label of each row from the comma-separated columns in ``group_column``.

    An item is a metadata column or the class column, else ``__replicate__`` /
    ``group_ids`` for ``spectra.group_ids``. The labels of several columns are joined with a spaced
    multiplication sign (DATA_MODEL.md §4.2).
    """
    invalid = ParamError(BLOCK_PARAM_INVALID, {"param_id": "group_column", "reason": "constraint"})
    meta = spectra.label_columns()
    names = [name.strip() for name in group_column.split(",") if name.strip()]
    if names and group_column in meta:
        names = [group_column]  # one column whose own name holds a comma ("Dose, mg/L")
    if not names or len(set(names)) < len(names):
        raise invalid
    columns: list[list[str]] = []
    for name in names:
        if name in meta:
            columns.append([metadata_label(v, "group_column") for v in meta[name].tolist()])
        elif name in REPLICATE_COLUMNS:
            columns.append(row_group_labels(spectra, "group_ids", ""))
        else:
            raise invalid
    return [" \u00d7 ".join(row) for row in zip(*columns, strict=True)]


def row_group_labels(spectra: SpectralDataset, group_by: str, group_column: str) -> list[str]:
    """Group label of each row for ``group_by`` ``group_ids``, ``classes`` or ``metadata``.

    Absent or empty groups / classes raise ``BLOCK_INPUT_REQUIREMENT_MISSING``.
    """
    if group_by == "metadata":
        return combined_group_labels(spectra, group_column)
    labels, requirement = (
        (spectra.classes, "classes") if group_by == "classes" else (spectra.group_ids, "groups")
    )
    if labels is None or any(not label.strip() for label in labels):
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": requirement}
        )
    return list(labels)


def groups_intact(spectra: SpectralDataset, is_test: NDArray[np.bool_]) -> bool:
    """True when ``spectra`` has no ``group_ids`` or no group spans both train and test."""
    if spectra.group_ids is None:
        return True
    ids = np.asarray(spectra.group_ids)
    return np.intersect1d(ids[~is_test], ids[is_test]).size == 0


def holdout_mask(
    spectra: SpectralDataset,
    is_test: NDArray[np.bool_],
    groups_respected: bool,
    seed: int | None,
    step: str,
) -> SplitOutputs:
    """Build the three hold-out outputs from a per-row boolean ``is_test`` mask."""
    train_pos, test_pos = np.flatnonzero(~is_test), np.flatnonzero(is_test)
    fold = Fold(0, 0, spectra.row_index[train_pos], spectra.row_index[test_pos])
    folds = FoldSet(
        "holdout",
        spectra.source_id,
        spectra.n_samples,
        (fold,),
        groups_respected=groups_respected,
        seed=seed,
    )
    # Only when a group really is on both sides: one spectrum per sample cannot leak
    if not groups_respected and not groups_intact(spectra, is_test):
        warnings.warn(
            VibeChemWarning(
                VALIDATION_GROUPS_IGNORED, {"n_groups": len(set(spectra.group_ids or ()))}
            ),
            stacklevel=3,
        )

    def part(positions: NDArray[np.intp], name: str) -> SpectralDataset:
        sub = spectra.subset(positions)
        return replace(sub, history=(*sub.history, f"{step}[{name}]"))

    return {"folds": folds, "train": part(train_pos, "train"), "test": part(test_pos, "test")}


def holdout(
    spectra: SpectralDataset,
    test_units: NDArray[np.bool_],
    units: NDArray[np.intp],
    group_aware: bool,
    seed: int | None,
    step: str,
) -> SplitOutputs:
    """Expand selected units to rows and build the three outputs."""
    is_test = test_units[units]
    return holdout_mask(spectra, is_test, spectra.group_ids is None or group_aware, seed, step)
