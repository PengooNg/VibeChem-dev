# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/split/test_by_column.py
"""Tests for ``split.by_column`` (docs/METHODS.md#split-by-column)."""

from __future__ import annotations

import numpy as np
import pytest

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.split.by_column import ByColumnParams, SplitByColumn
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning
from vibechem_core.testing import assert_reference


def _dataset(
    col: np.ndarray,
    col_name: str = "split",
    groups: list[str] | None = None,
) -> SpectralDataset:
    n = col.size
    return SpectralDataset(
        np.arange(float(n * 3)).reshape(n, 3),
        Axis(np.array([1000.0, 1100.0, 1200.0]), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64) + 50,
        source_id="ds",
        group_ids=groups,
        metadata={col_name: col},
    )


def test_split_by_column_matches_exact_labels_and_numeric_column() -> None:
    ds = _dataset(
        np.array(["train", "train", "test", "train", "test", "train"]),
        groups=["g1", "g1", "g2", "g3", "g2", "g3"],
    )
    out = SplitByColumn().apply(ds, parse_params(ByColumnParams, {"column": "split"}))
    assert out["folds"].scheme == "holdout"
    assert out["folds"].seed is None
    assert out["folds"].groups_respected is True
    assert_reference(
        method="Split by user column",
        dataset="hand calculation",
        actual=sum(
            int(a != b) for a, b in zip(out["test"].row_index.tolist(), [52, 54], strict=True)
        ),
        expected=0,
        rtol=0.0,
        atol=0.0,
        source="Exact match against metadata column 'split'",
    )
    assert out["train"].row_index.tolist() == [50, 51, 53, 55]

    # Numeric column (0 = cal, 1 = test)
    num_ds = _dataset(np.array([0, 0, 1, 1]), col_name="is_test")
    out_num = SplitByColumn().apply(
        num_ds,
        parse_params(ByColumnParams, {"column": "is_test", "train_value": "0", "test_value": "1"}),
    )
    assert out_num["train"].row_index.tolist() == [50, 51]
    assert out_num["test"].row_index.tolist() == [52, 53]


def test_split_by_column_enforces_group_aware_constraint() -> None:
    # g1 is assigned both "train" and "test"
    ds = _dataset(
        np.array(["train", "test", "train", "test"]),
        groups=["g1", "g1", "g2", "g3"],
    )
    with pytest.raises(ParamError) as err:
        SplitByColumn().apply(
            ds, parse_params(ByColumnParams, {"column": "split", "group_aware": True})
        )
    assert err.value.code == BLOCK_PARAM_INVALID

    # group_aware = False allows the split, flags groups_respected = False and warns (R25)
    with pytest.warns(VibeChemWarning, match="VALIDATION_GROUPS_IGNORED"):
        out = SplitByColumn().apply(
            ds, parse_params(ByColumnParams, {"column": "split", "group_aware": False})
        )
    assert out["folds"].groups_respected is False
    assert out["test"].row_index.tolist() == [51, 53]

    # Empty group label with group_aware = True raises BLOCK_INPUT_REQUIREMENT_MISSING
    bad_g = _dataset(np.array(["train", "test"]), groups=["g1", ""])
    with pytest.raises(BlockInputError) as berr:
        SplitByColumn().apply(
            bad_g, parse_params(ByColumnParams, {"column": "split", "group_aware": True})
        )
    assert berr.value.code == BLOCK_INPUT_REQUIREMENT_MISSING


def test_split_by_column_rejects_bad_columns_labels_and_nans() -> None:
    ds = _dataset(np.array(["train", "test", "other"]))
    with pytest.raises(ParamError) as err:
        SplitByColumn().apply(ds, parse_params(ByColumnParams, {"column": "split"}))
    assert err.value.code == BLOCK_PARAM_INVALID
    assert err.value.params["value"] == "other"

    for bad in (
        {"column": "missing"},
        {"column": "split", "train_value": "same", "test_value": "same"},
        {"column": "split", "train_value": ""},
    ):
        with pytest.raises(ParamError) as perr:
            SplitByColumn().apply(ds, parse_params(ByColumnParams, bad))
        assert perr.value.code == BLOCK_PARAM_INVALID

    all_train = _dataset(np.array(["train", "train"]))
    with pytest.raises(ParamError):
        SplitByColumn().apply(all_train, parse_params(ByColumnParams, {"column": "split"}))

    nan_X = all_train.X.copy()
    nan_X[0, 0] = np.nan
    with pytest.raises(BlockInputError) as berr:
        SplitByColumn().apply(
            all_train.with_X(nan_X), parse_params(ByColumnParams, {"column": "split"})
        )
    assert berr.value.code == BLOCK_MISSING_VALUES
