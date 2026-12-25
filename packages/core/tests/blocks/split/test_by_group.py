# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/split/test_by_group.py
"""Tests for ``split.by_group`` (docs/METHODS.md#split-by-group)."""

from __future__ import annotations

import numpy as np
import pytest

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.split.by_group import ByGroupParams, SplitByGroup
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning
from vibechem_core.testing import assert_reference


def _dataset(
    groups: list[str] | None = None,
    classes: list[str] | None = None,
    metadata: dict[str, np.ndarray] | None = None,
) -> SpectralDataset:
    n = 8
    return SpectralDataset(
        np.arange(float(n * 3)).reshape(n, 3),
        Axis(np.array([1000.0, 1100.0, 1200.0]), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64) + 100,
        source_id="ds",
        group_ids=groups,
        classes=classes,
        class_column="cls" if classes is not None else None,
        metadata=metadata,
    )


def test_split_by_explicit_group_names_matches_hand_assignment() -> None:
    ds = _dataset(groups=["b1", "b1", "b2", "b2", "b3", "b3", "b4", "b4"])
    out = SplitByGroup().apply(
        ds, parse_params(ByGroupParams, {"select_by": "groups", "test_groups": "b2, b4"})
    )
    assert out["folds"].scheme == "holdout"
    assert out["folds"].seed is None
    assert out["folds"].groups_respected is True
    assert_reference(
        method="Split by group (explicit test groups)",
        dataset="hand calculation",
        actual=sum(
            int(a != b)
            for a, b in zip(out["test"].row_index.tolist(), [102, 103, 106, 107], strict=True)
        ),
        expected=0,
        rtol=0.0,
        atol=0.0,
        source="Exact membership of groups b2 and b4",
    )
    assert out["train"].row_index.tolist() == [100, 101, 104, 105]
    assert set(out["train"].group_ids or ()).isdisjoint(out["test"].group_ids or ())


def test_split_by_group_random_draw_reproducible_and_intact() -> None:
    ds = _dataset(groups=["b1", "b1", "b2", "b2", "b3", "b3", "b4", "b4"])
    params = parse_params(ByGroupParams, {"select_by": "count", "n_test": 1, "seed": 42})
    a = SplitByGroup().apply(ds, params)
    b = SplitByGroup().apply(ds, params)
    assert a["test"].row_index.tolist() == b["test"].row_index.tolist()
    assert a["test"].n_samples == 2
    assert a["train"].n_samples == 6
    assert a["folds"].groups_respected is True
    assert a["folds"].seed == 42
    assert set(a["train"].group_ids or ()).isdisjoint(a["test"].group_ids or ())


def test_split_by_group_metadata_and_classes_and_group_respected_flag() -> None:
    # Metadata column "batch" splits along batch boundaries; dataset group_ids are NOT aligned
    ds = _dataset(
        groups=["g1", "g1", "g1", "g2", "g2", "g2", "g3", "g3"],
        classes=["A", "A", "A", "A", "B", "B", "B", "B"],
        metadata={"batch": np.array(["X", "X", "Y", "Y", "Z", "Z", "Z", "Z"])},
    )
    with pytest.warns(VibeChemWarning, match="VALIDATION_GROUPS_IGNORED"):
        out_meta = SplitByGroup().apply(
            ds,
            parse_params(
                ByGroupParams,
                {
                    "group_by": "metadata",
                    "group_column": "batch",
                    "select_by": "groups",
                    "test_groups": "Y",
                },
            ),
        )
    assert out_meta["test"].row_index.tolist() == [102, 103]
    # g1 is in train (100, 101) and test (102) -> groups_respected must be False
    assert out_meta["folds"].groups_respected is False

    with pytest.warns(VibeChemWarning, match="VALIDATION_GROUPS_IGNORED"):
        out_cls = SplitByGroup().apply(
            ds,
            parse_params(
                ByGroupParams,
                {"group_by": "classes", "select_by": "groups", "test_groups": "B"},
            ),
        )
    assert out_cls["test"].row_index.tolist() == [104, 105, 106, 107]


def test_split_by_group_error_cases() -> None:
    no_groups = _dataset(groups=None)
    with pytest.raises(BlockInputError) as err:
        SplitByGroup().apply(no_groups, parse_params(ByGroupParams, {"test_groups": "b1"}))
    assert err.value.code == BLOCK_INPUT_REQUIREMENT_MISSING

    ds = _dataset(groups=["b1", "b1", "b2", "b2", "b3", "b3", "b4", "b4"])
    for bad in (
        {"select_by": "groups", "test_groups": ""},
        {"select_by": "groups", "test_groups": "missing"},
        {"select_by": "groups", "test_groups": "b1,b2,b3,b4"},
        {"group_by": "metadata", "group_column": "missing", "test_groups": "x"},
    ):
        with pytest.raises(ParamError) as perr:
            SplitByGroup().apply(ds, parse_params(ByGroupParams, bad))
        assert perr.value.code == BLOCK_PARAM_INVALID

    nan_X = ds.X.copy()
    nan_X[0, 0] = np.nan
    with pytest.raises(BlockInputError) as berr:
        SplitByGroup().apply(ds.with_X(nan_X), parse_params(ByGroupParams, {"test_groups": "b1"}))
    assert berr.value.code == BLOCK_MISSING_VALUES
