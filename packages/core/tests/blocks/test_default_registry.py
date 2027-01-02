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
    assert len(first) == 88
    for block_id in (
        "data.dataset",
        "data.select",
        "data.interpolate",
        "data.average",
        "data.impute",
        "data.transform_columns",
        "explore.pca",
        "explore.hierarchical",
        "explore.kmeans",
        "explore.correlation",
        "explore.snr",
        "explore.integrate",
        "preprocess.snv",
        "preprocess.scale",
        "model.pls",
        "model.pcr",
        "model.mlr",
        "model.ridge",
        "model.lasso",
        "model.elastic_net",
        "model.lda",
        "model.qda",
        "model.pca_lda",
        "model.knn",
        "model.simca",
        "validate.cv",
        "validate.monte_carlo",
        "validate.nested_cv",
        "validate.permutation",
        "validate.test_set",
        "validate.validation",
        "validate.compare",
        "validate.iso12099",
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
        "stats.ttest",
        "stats.anova",
        "stats.group_tests",
        "stats.rank_tests",
        "stats.correlation",
        "plot.spectra",
        "plot.scatter",
        "plot.box",
        "plot.violin",
        "plot.distribution",
        "plot.bar",
        "plot.line",
        "plot.heatmap",
        "plot.spectral_map",
        "plot.linear_projection",
        "plot.combine",
    ):
        assert block_id in first


def test_dataset_block_is_a_source_with_a_dataset_id_param() -> None:
    meta = default_registry().meta("data.dataset")
    assert meta.block_class == "data"
    assert meta.inputs == ()
    assert [(p.port_id, p.port_type) for p in meta.outputs] == [("spectra", "Spectra")]
    assert [name for name, _ in meta.params] == ["dataset_id", "output_ports"]


def test_dataset_block_never_runs() -> None:
    with pytest.raises(RuntimeError, match="supplied by the engine"):
        Dataset().apply()


def test_every_predictive_model_block_declares_its_tuning_parameter() -> None:
    # Engine runners read ``tuning_param`` with a None default; a block that forgot it would
    # silently count as "no tuning parameter" in grid search and permutation (METHODS #cv-any-model)
    models = [b for b in default_registry() if b.block_id.startswith("model.")]
    assert {b.block_id for b in models} >= {
        "model.pls",
        "model.plsda",
        "model.pcr",
        "model.mlr",
        "model.ridge",
        "model.lasso",
        "model.elastic_net",
    }
    for block in models:
        assert "tuning_param" in {k for c in block.__mro__ for k in vars(c)}, block.block_id
        tuning: str | None = getattr(block, "tuning_param")  # noqa: B009
        assert tuning is None or hasattr(block.params_type(), tuning), block.block_id
