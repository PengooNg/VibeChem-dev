# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_pipeline.py
"""``vibechem.Pipeline`` on process pools: the worker count never changes a result (R69 c)."""

from __future__ import annotations

from typing import Any, cast

import numpy as np

from vibechem import Pipeline, results_of
from vibechem_core.block import parse_params
from vibechem_core.blocks.explore.kmeans import KMeans, KMeansParams
from vibechem_core.blocks.explore.pca import PCA, PCAParams
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_core.testing import assert_close

SNV: dict[str, Any] = {"block_id": "preprocess.snv", "params": {}}
MSC: dict[str, Any] = {"block_id": "preprocess.msc", "params": {}}


def _gasoline() -> SpectralDataset:
    data = load_reference_dataset("gasoline_nir")
    return SpectralDataset(
        data.spectra[:40],
        Axis(data.axis, "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(40)],
        row_index=np.arange(40),
        source_id="gasoline",
        y=data.target.astype(np.float64)[:40, None],
        y_columns=["octane"],
        y_units=["octane"],
    )


def _pipeline() -> Pipeline:
    """kfold -> nested_cv and grid_search over the same PLS, three preprocessing chains."""
    space = [[None, SNV, MSC]]
    nodes: list[dict[str, Any]] = [
        {"node_id": "src", "block_id": "data.dataset", "params": {"dataset_id": "gas"}},
        {"node_id": "folds", "block_id": "validate.kfold", "params": {"k": 4, "seed": 5}},
        {"node_id": "pls", "block_id": "model.pls", "params": {"n_components": 4}},
        {"node_id": "nest", "block_id": "validate.nested_cv", "params": {
            "search_space": space,
            "inner_folds": {"block_id": "validate.kfold", "params": {"k": 3}},
        }},
        {"node_id": "grid", "block_id": "validate.grid_search", "params": {"search_space": space}},
    ]  # fmt: skip
    wires = [("src", "spectra", "folds", "spectra"), ("src", "spectra", "pls", "spectra"),
             ("pls", "model", "nest", "model"), ("folds", "folds", "nest", "folds"),
             ("pls", "model", "grid", "model"), ("folds", "folds", "grid", "folds")]  # fmt: skip
    edges = [
        {"edge_id": f"e{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
        for i, (a, ap, b, bp) in enumerate(wires)
    ]
    return Pipeline({"nodes": nodes, "edges": edges})


def _arrays(results: Results) -> dict[str, Any]:
    tables = {**(results.predictions or {}), **(results.candidates or {})}
    return {"metrics": dict(results.metrics), **{k: np.asarray(v).tolist() for k, v in tables.items()}}  # fmt: skip


def test_one_and_four_workers_give_identical_nested_cv_and_grid_search_results() -> None:
    pipeline, data = _pipeline(), {"gas": _gasoline()}
    runs = [results_of(pipeline.run(data, seed=9, max_workers=w), pipeline) for w in (1, 4)]
    for node in ("nest", "grid"):
        assert _arrays(runs[0][node]) == _arrays(runs[1][node]), node  # bit for bit


def test_pca_node_fits_once_and_scores_every_row_with_its_state() -> None:
    nodes = [
        {"node_id": "src", "block_id": "data.dataset", "params": {"dataset_id": "gas"}},
        {"node_id": "pca", "block_id": "explore.pca", "params": {"n_components": 3}},
    ]
    edge = {"edge_id": "e0", "from_node": "src", "from_port": "spectra", "to_node": "pca", "to_port": "spectra"}  # fmt: skip
    data = _gasoline()
    run = Pipeline({"nodes": nodes, "edges": [edge]}).run({"gas": data})
    params = parse_params(PCAParams, {"n_components": 3})
    expected = PCA().apply(data, params, PCA().fit(data, params))
    scores = cast(dict[str, Any], run.outputs["pca:apply"].values["scores"])
    assert list(scores) == list(expected)
    for name in (
        "pc_1",
        "t2",
        "q",
        "leverage",
    ):  # BLAS may differ in the last bit between processes
        assert_close(scores[name], expected[name], rtol=1e-10, atol=1e-12, name=name)


def test_kmeans_gives_identical_labels_on_one_and_four_workers() -> None:
    nodes: list[dict[str, Any]] = [
        {"node_id": "src", "block_id": "data.dataset", "params": {"dataset_id": "gas"}},
        {
            "node_id": "km",
            "block_id": "explore.kmeans",
            "params": {"n_clusters": 3, "seed": 11},
        },
    ]
    edge = {
        "edge_id": "e0",
        "from_node": "src",
        "from_port": "spectra",
        "to_node": "km",
        "to_port": "spectra",
    }
    pipeline = Pipeline({"nodes": nodes, "edges": [edge]})
    data = {"gas": _gasoline()}
    r1 = pipeline.run(data, seed=9, max_workers=1)
    r4 = pipeline.run(data, seed=9, max_workers=4)
    c1 = cast(dict[str, Any], r1.outputs["km:apply"].values["clusters"])
    c4 = cast(dict[str, Any], r4.outputs["km:apply"].values["clusters"])
    np.testing.assert_array_equal(c1["cluster"], c4["cluster"])
    assert_close(c1["distance"], c4["distance"], rtol=1e-12, atol=1e-12, name="distance")
    # Also verify direct core KMeans fit/apply matches the shape and cluster count
    params = parse_params(KMeansParams, {"n_clusters": 3, "seed": 11})
    direct = KMeans().apply(data["gas"], params, KMeans().fit(data["gas"], params))
    assert set(direct["cluster"].tolist()).issubset({0, 1, 2})


def test_vip_selection_then_cv_feeds_only_selected_columns_to_pls() -> None:
    nodes: list[dict[str, Any]] = [
        {"node_id": "src", "block_id": "data.dataset", "params": {"dataset_id": "gas"}},
        {"node_id": "folds", "block_id": "validate.kfold", "params": {"k": 4, "seed": 5}},
        {
            "node_id": "vip",
            "block_id": "select.vip",
            "params": {"n_components": 1, "n_components_mode": "fixed", "threshold": 1.0},
        },
        {
            "node_id": "pls",
            "block_id": "model.pls",
            "params": {"n_components": 2, "n_components_mode": "fixed"},
        },
        {"node_id": "cv", "block_id": "validate.cv", "params": {}},
    ]
    wires = [
        ("src", "spectra", "folds", "spectra"),
        ("src", "spectra", "vip", "spectra"),
        ("folds", "folds", "cv", "folds"),
        ("vip", "spectra", "pls", "spectra"),
        ("pls", "model", "cv", "model"),
    ]
    edges = [
        {"edge_id": f"e{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
        for i, (a, ap, b, bp) in enumerate(wires)
    ]
    pipeline = Pipeline({"nodes": nodes, "edges": edges})
    data = _gasoline()
    run = pipeline.run({"gas": data}, seed=9, max_workers=1)
    assert run.status == "succeeded", dict(run.errors)
    results = results_of(run, pipeline)
    assert "cv" in results
    assert "rmsecv" in results["cv"].metrics
    selected_out = run.outputs["vip:apply"].values
    selected = cast(SpectralDataset, selected_out["spectra"])
    selected_scores = cast(dict[str, Any], selected_out["scores"])
    keep = np.flatnonzero(np.asarray(selected_scores["selected"], dtype=bool))
    assert 0 < keep.size < data.n_variables
    np.testing.assert_array_equal(selected.axis.values, data.axis.values[keep])
    assert selected.n_variables == keep.size
    pls_state = cast(Any, run.outputs["pls:fit"].values["state"])
    assert pls_state.arrays["loadings"].shape[0] == keep.size
