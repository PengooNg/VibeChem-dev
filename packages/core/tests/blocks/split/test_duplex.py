# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/split/test_duplex.py
"""Tests for ``split.duplex`` (docs/METHODS.md#duplex, Snee 1977)."""

from __future__ import annotations

import numpy as np
import pytest
from numpy.typing import NDArray

from vibechem_core.block import parse_params
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.split.duplex import Duplex, DuplexParams, duplex_order
from vibechem_core.blocks.split.kennard_stone import gram_rows
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning
from vibechem_core.testing import assert_reference


def _dataset(
    X: NDArray[np.float64],
    groups: list[str] | None = None,
) -> SpectralDataset:
    n, p = X.shape
    return SpectralDataset(
        X,
        Axis(np.arange(float(p)), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64) + 10,
        source_id="ds",
        group_ids=groups,
    )


def test_duplex_matches_hand_worked_8_point_example() -> None:
    """Reference test (METHODS.md#duplex): 8 points in 2-D, n_test = 4.

    P0=(0,0), P1=(10,0), P2=(0,8), P3=(10,8), P4=(5,4), P5=(5,0), P6=(5,8), P7=(2,4).
    - Step 2 (farthest pair -> cal): d(0,3) = d(1,2) = sqrt(164), tie -> (0, 3).
    - Step 3 (farthest remaining -> test): d(1,2) = sqrt(164) -> (1, 2).
    - Step 4 (alternate):
      * cal: d(4,{0,3})=sqrt(41)>5=d(5)=d(6)>sqrt(20)=d(7) -> 4 -> cal=[0,3,4].
      * test: d(5,{1,2})=5=d(6)>sqrt(20)=d(7), tie -> 5 -> test=[1,2,5].
      * cal: d(6,{0,3,4})=4 > 3=d(7) -> 6 -> cal=[0,3,4,6].
    - Step 5: cal full -> remaining {7} -> test=[1,2,5,7].
    """
    pts = np.array(
        [
            [0.0, 0.0],
            [10.0, 0.0],
            [0.0, 8.0],
            [10.0, 8.0],
            [5.0, 4.0],
            [5.0, 0.0],
            [5.0, 8.0],
            [2.0, 4.0],
        ]
    )
    rows, to_mean, _ = gram_rows(pts)
    order, test_idx = duplex_order(rows, to_mean, n_test=4, p=2)
    expected_order = [0, 3, 1, 2, 4, 5, 6, 7]
    expected_test = [1, 2, 5, 7]
    assert_reference(
        method="Duplex selection order (8-point 2-D)",
        dataset="hand calculation",
        actual=sum(int(a != b) for a, b in zip(order.tolist(), expected_order, strict=True)),
        expected=0,
        rtol=0.0,
        atol=0.0,
        source="Snee (1977) algorithm worked by hand on 8 points in 2-D",
    )
    assert test_idx.tolist() == expected_test

    ds = _dataset(pts)
    out = Duplex().apply(ds, parse_params(DuplexParams, {"size_by": "count", "n_test": 4}))
    assert out["folds"].scheme == "holdout"
    assert out["folds"].seed is None
    assert out["folds"].groups_respected is True
    assert out["train"].row_index.tolist() == [10, 13, 14, 16]
    assert out["test"].row_index.tolist() == [11, 12, 15, 17]


def test_duplex_unequal_sizes_and_single_slot_edge_cases() -> None:
    pts = np.array([[0.0, 0.0], [10.0, 0.0], [2.0, 0.0], [5.0, 0.0], [8.0, 0.0]])
    ds = _dataset(pts)
    # n_test = 1: cal gets farthest pair (0, 1); test gets 1 point from {2, 3, 4} maximizing
    # sum of distances inside {2, 3, 4}: d_sum(2)=9, d_sum(3)=6, d_sum(4)=9 -> tie -> 2
    out1 = Duplex().apply(ds, parse_params(DuplexParams, {"size_by": "count", "n_test": 1}))
    assert out1["test"].row_index.tolist() == [12]
    assert out1["train"].n_samples == 4

    # n_cal = 1 (n_test = 4): cal gets 1 point maximizing sum of distances (0 or 1, tie -> 0)
    out4 = Duplex().apply(ds, parse_params(DuplexParams, {"size_by": "count", "n_test": 4}))
    assert out4["train"].row_index.tolist() == [10]
    assert out4["test"].n_samples == 4


def test_duplex_keeps_groups_intact_when_group_aware() -> None:
    rng = np.random.default_rng(7)
    centers = rng.normal(size=(6, 4))
    X = np.repeat(centers, 3, axis=0) + 0.01 * rng.normal(size=(18, 4))
    groups = [f"g{i}" for i in range(6) for _ in range(3)]
    ds = _dataset(X, groups=groups)

    out = Duplex().apply(
        ds, parse_params(DuplexParams, {"size_by": "count", "n_test": 2, "group_aware": True})
    )
    assert out["folds"].groups_respected is True
    assert out["train"].n_samples == 12
    assert out["test"].n_samples == 6
    assert set(out["train"].group_ids or ()).isdisjoint(out["test"].group_ids or ())

    # group_aware = False flags groups_respected = False and warns (R25)
    with pytest.warns(VibeChemWarning, match="VALIDATION_GROUPS_IGNORED"):
        out_raw = Duplex().apply(
            ds, parse_params(DuplexParams, {"size_by": "count", "n_test": 5, "group_aware": False})
        )
    assert out_raw["folds"].groups_respected is False
    assert out_raw["test"].n_samples == 5


def test_duplex_pca_space_and_identical_spectra_and_errors() -> None:
    rng = np.random.default_rng(11)
    X = rng.normal(size=(10, 8))
    ds = _dataset(X)
    out = Duplex().apply(
        ds, parse_params(DuplexParams, {"space": "pca", "variance": 0.9, "test_fraction": 0.3})
    )
    assert out["test"].n_samples == 3
    assert out["train"].n_samples == 7

    # Identical spectra (all pairwise distances 0) still split deterministically
    flat = _dataset(np.ones((6, 3)))
    out_flat = Duplex().apply(flat, parse_params(DuplexParams, {"size_by": "count", "n_test": 2}))
    assert out_flat["train"].n_samples == 4
    assert out_flat["test"].n_samples == 2

    # NaN rejected
    bad = X.copy()
    bad[0, 0] = np.nan
    with pytest.raises(BlockInputError) as err:
        Duplex().apply(_dataset(bad), parse_params(DuplexParams, {}))
    assert err.value.code == BLOCK_MISSING_VALUES

    # Out-of-bounds n_test rejected
    with pytest.raises(ParamError):
        Duplex().apply(ds, parse_params(DuplexParams, {"size_by": "count", "n_test": 10}))
