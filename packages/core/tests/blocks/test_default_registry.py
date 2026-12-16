# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/test_default_registry.py
"""``default_registry`` and the ``data.dataset`` block (T2.11, DATA_MODEL.md §2.3)."""

from __future__ import annotations

import pytest

from vibechem_core.blocks import default_registry
from vibechem_core.blocks.data.dataset import Dataset


def test_default_registry_holds_every_block_once_and_is_new_each_time() -> None:
    first, second = default_registry(), default_registry()
    assert first is not second
    assert len(first) == 60
    for block_id in (
        "data.dataset",
        "data.select",
        "data.interpolate",
        "data.average",
        "data.impute",
        "explore.pca",
        "explore.hierarchical",
        "explore.kmeans",
        "explore.correlation",
        "explore.snr",
        "explore.integrate",
        "preprocess.snv",
        "model.pls",
        "validate.cv",
        "validate.monte_carlo",
        "validate.nested_cv",
        "validate.permutation",
        "validate.test_set",
        "split.duplex",
        "split.by_group",
        "split.by_column",
        "select.vip",
        "select.selectivity_ratio",
        "select.jackknife",
        "select.ipls",
        "select.spa",
        "select.cars",
        "stats.describe",
        "stats.normality",
        "stats.group_tests",
        "stats.rank_tests",
        "stats.correlation",
    ):
        assert block_id in first


def test_dataset_block_is_a_source_with_a_dataset_id_param() -> None:
    meta = default_registry().meta("data.dataset")
    assert meta.block_class == "data"
    assert meta.inputs == ()
    assert [(p.port_id, p.port_type) for p in meta.outputs] == [("spectra", "Spectra")]
    assert [name for name, _ in meta.params] == ["dataset_id"]


def test_dataset_block_never_runs() -> None:
    with pytest.raises(RuntimeError, match="supplied by the engine"):
        Dataset().apply()
