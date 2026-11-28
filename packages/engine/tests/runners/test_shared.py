# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/runners/test_shared.py
"""Datasets and folds by reference (T2.15): pack once per run, rebuild in the worker, release."""

from __future__ import annotations

import pickle
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path

import numpy as np
import pytest

from vibechem_core.data import Axis, Fold, SpectralDataset
from vibechem_engine.executor import ProcessExecutor
from vibechem_engine.runners.shared import Sharer, unpack


def dataset(n: int = 200, p: int = 300) -> SpectralDataset:
    rng = np.random.default_rng(0)
    return SpectralDataset(
        rng.normal(size=(n, p)),
        Axis(np.linspace(1000.0, 2000.0, p), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"sample{i}" for i in range(n)],
        row_index=np.arange(n) + 5,
        source_id="src",
        group_ids=[f"g{i % 7}" for i in range(n)],
        y=rng.normal(size=(n, 2)),
        y_columns=["a", "b"],
        y_units=["%", "%"],
        metadata={"temp": rng.normal(size=n), "note": np.array([str(i) for i in range(n)], dtype=str)},
        history=["load"],
    )  # fmt: skip


@pytest.fixture
def executor(tmp_path: Path) -> Iterator[ProcessExecutor]:
    with ProcessExecutor(1, tmp_path / "spill") as pool:
        yield pool


def test_a_dataset_travels_as_a_few_kb_and_comes_back_equal(executor: ProcessExecutor) -> None:
    data = dataset()
    sharer = Sharer(executor)
    packed = sharer.pack(data)
    assert len(pickle.dumps(packed)) < 3_000  # paths and small fields only (X alone is 480 kB)
    back = unpack(packed)
    assert isinstance(back, SpectralDataset)
    for name in ("X", "row_index", "y"):
        np.testing.assert_array_equal(getattr(back, name), getattr(data, name))
        assert not isinstance(getattr(back, name), np.memmap)  # copied: no map stays open
    np.testing.assert_array_equal(back.axis.values, data.axis.values)
    assert (back.sample_ids, back.group_ids, back.history) == (data.sample_ids, data.group_ids, data.history)  # fmt: skip
    assert back.metadata is not None
    assert data.metadata is not None
    np.testing.assert_array_equal(back.metadata["temp"], data.metadata["temp"])
    assert list(back.metadata["note"]) == list(data.metadata["note"])


def test_each_array_is_saved_once_and_release_empties_the_spill_folder(
    executor: ProcessExecutor, tmp_path: Path
) -> None:
    data = dataset()
    sharer = Sharer(executor)
    first = sharer.pack(data)
    files = sorted((tmp_path / "spill").iterdir())
    assert sharer.pack(data) is first
    sharer.pack(data.X)  # the same array object, also alone
    assert sorted((tmp_path / "spill").iterdir()) == files
    sharer.release()
    assert list((tmp_path / "spill").iterdir()) == []


def test_a_fold_comes_back_equal(executor: ProcessExecutor) -> None:
    fold = Fold(2, 1, np.arange(1000), np.arange(1000, 1100))
    sharer = Sharer(executor)
    back = unpack(sharer.pack(fold))
    assert isinstance(back, Fold)
    assert (back.fold, back.repeat) == (2, 1)
    np.testing.assert_array_equal(back.train, fold.train)
    np.testing.assert_array_equal(back.validation, fold.validation)
    sharer.release()


def test_other_values_pass_unchanged(executor: ProcessExecutor) -> None:
    sharer = Sharer(executor)
    value = {"k": [1, 2]}
    assert sharer.pack(value) is value
    assert unpack(value) is value
    small = np.arange(3)
    assert sharer.pack(small) is small


def test_strings_ending_in_nul_stay_unchanged(executor: ProcessExecutor) -> None:
    data = dataset(n=100)
    ids = (*data.sample_ids[:-1], "last\x00")  # NumPy string arrays would drop the NUL
    back = unpack(Sharer(executor).pack(replace(data, sample_ids=ids)))
    assert isinstance(back, SpectralDataset)
    assert back.sample_ids == ids
