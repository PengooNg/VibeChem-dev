# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/explore/test_snr.py
"""Tests for ``explore.snr`` (docs/METHODS.md#snr)."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    parse_params,
)
from vibechem_core.blocks.explore.snr import SNR, SNRParams
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning
from vibechem_core.testing import assert_close, assert_reference


def make_dataset(
    X: Any,
    *,
    group_ids: list[str] | None = None,
    classes: list[str] | None = None,
    metadata: dict[str, Any] | None = None,
) -> SpectralDataset:
    arr = np.asarray(X, dtype=np.float64)
    n, p = int(arr.shape[0]), int(arr.shape[1])
    return SpectralDataset(
        arr,
        Axis(np.arange(1000.0, 1000.0 + p), "cm-1"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        group_ids=group_ids,
        classes=classes,
        class_column="cls" if classes is not None else None,
        metadata=metadata,
    )


def test_snr_mean_and_std_match_hand_calculation() -> None:
    # Group A: wl0=[10,12,14] -> mean=12, sd(ddof=1)=2, snr(ddof=1)=6, sd(ddof=0)=sqrt(8/3)
    #          wl1=[5,5,5]    -> mean=5, sd=0, snr=NaN (never inf)
    # Group B (singleton): [8,4] -> mean=[8,4], sd(ddof=1)=[NaN,NaN], snr=[NaN,NaN]
    ds = make_dataset(
        [[10.0, 5.0], [12.0, 5.0], [14.0, 5.0], [8.0, 4.0]],
        group_ids=["A", "A", "A", "B"],
    )
    block = SNR()

    with pytest.warns(VibeChemWarning):
        snr1 = block.apply(ds, parse_params(SNRParams, {"output": "snr", "ddof": 1}))
    assert snr1.sample_ids == ("A", "B")
    assert snr1.signal_unit == "arbitrary"
    assert snr1.metadata is not None
    assert snr1.metadata["n_replicates"].tolist() == [3, 1]
    assert_reference(
        method="SNR per group (ddof=1)",
        dataset="hand calculation, 3 replicates [10, 12, 14]",
        actual=float(snr1.X[0, 0]),
        expected=6.0,
        rtol=1e-10,
        atol=1e-12,
        source="hand-calculated mean/sd = 12 / 2 = 6.0, METHODS.md#snr",
    )
    assert np.isnan(snr1.X[0, 1])  # zero SD -> NaN, not inf
    assert np.all(np.isnan(snr1.X[1]))  # 1 replicate with ddof=1 -> NaN

    # ddof=0 matches orange-spectroscopy owsnr (bottleneck.nanmean / nanstd)
    with pytest.warns(VibeChemWarning):
        snr0 = block.apply(ds, parse_params(SNRParams, {"output": "snr", "ddof": 0}))
    assert_close(snr0.X[0, 0], 12.0 / math.sqrt(8.0 / 3.0), rtol=1e-10, atol=1e-12)
    assert np.isnan(snr0.X[1, 0])  # singleton sd(ddof=0) == 0 -> NaN

    mean_out = block.apply(ds, parse_params(SNRParams, {"output": "mean"}))
    assert mean_out.signal_unit == "absorbance"
    assert_close(mean_out.X, [[12.0, 5.0], [8.0, 4.0]], rtol=1e-10, atol=1e-12)

    with pytest.warns(VibeChemWarning):
        std_out = block.apply(ds, parse_params(SNRParams, {"output": "std", "ddof": 1}))
    assert std_out.signal_unit == "absorbance"
    assert_close(std_out.X[0], [2.0, 0.0], rtol=1e-10, atol=1e-12)
    assert np.all(np.isnan(std_out.X[1]))


def test_snr_grouping_modes_classes_metadata_and_all() -> None:
    ds = make_dataset(
        [[1.0, 2.0], [3.0, 4.0], [10.0, 20.0], [14.0, 24.0]],
        classes=["c1", "c1", "c2", "c2"],
        metadata={"pos": np.array([1.0, 1.0, 2.0, 2.0])},
    )
    block = SNR()

    by_class = block.apply(ds, parse_params(SNRParams, {"group_by": "classes", "output": "mean"}))
    assert by_class.sample_ids == ("c1", "c2")
    assert_close(by_class.X, [[2.0, 3.0], [12.0, 22.0]], rtol=1e-10, atol=1e-12)

    by_meta = block.apply(
        ds,
        parse_params(SNRParams, {"group_by": "metadata", "group_column": "pos", "output": "mean"}),
    )
    assert by_meta.sample_ids == ("1", "2")
    assert_close(by_meta.X, [[2.0, 3.0], [12.0, 22.0]], rtol=1e-10, atol=1e-12)

    by_all = block.apply(ds, parse_params(SNRParams, {"group_by": "all", "output": "mean"}))
    assert by_all.sample_ids == ("all",)
    assert_close(by_all.X, [[7.0, 12.5]], rtol=1e-10, atol=1e-12)


def test_snr_errors() -> None:
    block = SNR()
    ds = make_dataset([[1.0, 2.0], [3.0, 4.0]])

    with pytest.raises(BlockInputError) as exc_grp:
        block.apply(ds, parse_params(SNRParams, {"group_by": "group_ids"}))
    assert exc_grp.value.code == BLOCK_INPUT_REQUIREMENT_MISSING

    with pytest.raises(BlockInputError) as exc_cls:
        block.apply(ds, parse_params(SNRParams, {"group_by": "classes"}))
    assert exc_cls.value.code == BLOCK_INPUT_REQUIREMENT_MISSING

    with pytest.raises(ParamError) as exc_meta:
        block.apply(
            ds, parse_params(SNRParams, {"group_by": "metadata", "group_column": "missing"})
        )
    assert exc_meta.value.code == BLOCK_PARAM_INVALID

    ds_bad_meta = make_dataset([[1.0, 2.0], [3.0, 4.0]], metadata={"m": np.array([1.0, np.nan])})
    with pytest.raises(ParamError) as exc_nan_meta:
        block.apply(
            ds_bad_meta, parse_params(SNRParams, {"group_by": "metadata", "group_column": "m"})
        )
    assert exc_nan_meta.value.code == BLOCK_PARAM_INVALID

    with pytest.raises(BlockInputError) as exc_nan:
        block.apply(
            make_dataset([[1.0, np.nan], [3.0, 4.0]], group_ids=["A", "A"]),
            parse_params(SNRParams, {}),
        )
    assert exc_nan.value.code == BLOCK_MISSING_VALUES
