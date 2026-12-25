# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage1_7_graph_validation.py
"""Problems ``Pipeline.validate`` finds before a run (stage 1.7): an unsupervised model wired
into a validation block (T8, RISKS R131) and a dataset without the Y or classes a block needs
(F-06)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from vibechem import Pipeline
from vibechem_core.blocks import default_registry
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import VibeChemError
from vibechem_engine.pipeline import PipelineInvalid
from vibechem_engine.ports import refuses_unsupervised_model

REGISTRY = default_registry()
MISSING = "BLOCK_INPUT_REQUIREMENT_MISSING"
UNSUPERVISED = ("explore.pca", "explore.kmeans")
FOLD_VALIDATORS = (
    "validate.cv",
    "validate.grid_search",
    "validate.nested_cv",
    "validate.permutation",
)
VALIDATORS = (*FOLD_VALIDATORS, "validate.test_set")
MODELS = sorted(m.block_id for m in REGISTRY.metadata() if m.block_class == "model")


def _doc(nodes: dict[str, str], *wires: str, **params: dict[str, Any]) -> dict[str, Any]:
    """Nodes ``id: block_id`` and ``"a.port -> b.port"`` wires as a pipeline document."""
    edges: list[dict[str, Any]] = []
    for i, wire in enumerate(wires):
        (a, ap), (b, bp) = (side.strip().split(".") for side in wire.split("->"))
        edges.append(
            {"edge_id": f"e{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
        )
    return {
        "nodes": [
            {"node_id": n, "block_id": b, "params": params.get(n, {})} for n, b in nodes.items()
        ],
        "edges": edges,
    }


def _validated(model: str, validator: str) -> dict[str, Any]:
    """``model`` wired into ``validator``, with everything else the validator needs."""
    if validator == "validate.test_set":
        return _doc(
            {"src": "data.dataset", "split": "split.random", "mdl": model, "val": validator},
            "src.spectra -> split.spectra",
            "split.train -> mdl.spectra",
            "mdl.model -> val.model",
            "split.test -> val.spectra",
        )
    return _doc(
        {"src": "data.dataset", "folds": "validate.kfold", "mdl": model, "val": validator},
        "src.spectra -> folds.spectra",
        "src.spectra -> mdl.spectra",
        "mdl.model -> val.model",
        "folds.folds -> val.folds",
    )


def _issues(doc: dict[str, Any], contents: dict[str, set[str]] | None = None) -> list[Any]:
    return [
        (i.code, i.severity, i.node_id, i.port_id, dict(i.params))
        for i in Pipeline(doc).validate(contents)
    ]


def _dataset(*, y: bool = False, classes: bool = False) -> SpectralDataset:
    n = 12
    return SpectralDataset(
        np.random.default_rng(0).normal(size=(n, 6)),
        Axis(np.arange(6.0) + 1000.0, "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="dataset",
        y=np.arange(n, dtype=float)[:, None] if y else None,
        y_columns=["c"] if y else [],
        y_units=["%"] if y else [],
        classes=["a", "b"] * (n // 2) if classes else None,
        class_column="kind" if classes else None,
    )


def _missing(node_id: str, requirement: str) -> tuple[Any, ...]:
    params = {"port_id": "spectra", "requirement": requirement}
    return (MISSING, "error", node_id, "spectra", params)


# ---- T8: unsupervised model into a validation block ---------------------------------


@pytest.mark.parametrize("validator", VALIDATORS)
@pytest.mark.parametrize("model", UNSUPERVISED)
def test_unsupervised_model_into_validation_is_an_issue(model: str, validator: str) -> None:
    params = {"port_id": "model", "requirement": "predictive_model"}
    assert _issues(_validated(model, validator)) == [(MISSING, "error", "val", "model", params)]


@pytest.mark.parametrize("validator", VALIDATORS)
@pytest.mark.parametrize("model", MODELS)
def test_every_supervised_model_into_validation_stays_valid(model: str, validator: str) -> None:
    assert _issues(_validated(model, validator)) == []


def test_run_refuses_an_unsupervised_model_before_anything_runs() -> None:
    pipeline = Pipeline(_validated("explore.pca", "validate.cv"))
    with pytest.raises(PipelineInvalid, match=MISSING):
        pipeline.run({"dataset": _dataset(y=True)}, max_workers=1)


def test_unsupervised_model_check_for_one_edge() -> None:
    cv = REGISTRY.meta("validate.cv")
    for block_id in UNSUPERVISED:
        assert refuses_unsupervised_model(REGISTRY.meta(block_id), "model", cv, "model")
    assert not refuses_unsupervised_model(REGISTRY.meta("model.pls"), "model", cv, "model")
    # validate.cv passes a checked model on; it has no Spectra input to judge it by
    test_set = REGISTRY.meta("validate.test_set")
    assert not refuses_unsupervised_model(cv, "model", test_set, "model")
    # not a Model edge: a type mismatch or an unknown port, reported by the graph rules
    pca = REGISTRY.meta("explore.pca")
    assert not refuses_unsupervised_model(pca, "scores", cv, "model")
    assert not refuses_unsupervised_model(pca, "nope", cv, "model")


# ---- F-06: dataset without the Y or classes a block needs ---------------------------


def _chain(model: str) -> dict[str, Any]:
    return _doc(
        {"src": "data.dataset", "snv": "preprocess.snv", "mdl": model},
        "src.spectra -> snv.spectra",
        "snv.spectra -> mdl.spectra",
    )


@pytest.mark.parametrize("model", MODELS)
def test_missing_target_is_an_issue_through_preprocessing(model: str) -> None:
    [requirement] = REGISTRY.meta(model).inputs[0].requires
    other = {"y": "classes", "classes": "y"}[requirement]
    doc = _chain(model)
    assert _issues(doc, {"dataset": set()}) == [_missing("mdl", requirement)]
    assert _issues(doc, {"dataset": {other}}) == [_missing("mdl", requirement)]
    assert _issues(doc, {"dataset": {requirement}}) == []


def test_target_is_not_judged_without_dataset_metadata() -> None:
    assert _issues(_chain("model.pls")) == []
    assert _issues(_chain("model.pls"), {"another_dataset": set()}) == []


def test_unsupervised_block_needs_no_target() -> None:
    assert _issues(_chain("explore.pca"), {"dataset": set()}) == []


def test_each_dataset_is_judged_on_its_own() -> None:
    doc = _doc(
        {"a": "data.dataset", "b": "data.dataset", "pa": "model.pls", "pb": "model.pls"},
        "a.spectra -> pa.spectra",
        "b.spectra -> pb.spectra",
        a={"dataset_id": "with_y"},
        b={"dataset_id": "without_y"},
    )
    assert _issues(doc, {"with_y": {"y"}, "without_y": set()}) == [_missing("pb", "y")]


def test_groups_a_block_creates_are_not_reported_missing() -> None:
    doc = _doc(
        {"src": "data.dataset", "snr": "explore.snr", "folds": "validate.group_kfold"},
        "src.spectra -> snr.spectra",
        "snr.spectra -> folds.spectra",
        snr={"group_by": "classes"},
    )
    assert _issues(doc, {"dataset": {"classes"}}) == []


def test_missing_input_edge_is_an_issue() -> None:
    doc = _doc({"src": "data.dataset", "pls": "model.pls"})
    assert _issues(doc, {"dataset": set()}) == [
        ("PIPELINE_REQUIRED_INPUT_MISSING", "error", "pls", "spectra", {})
    ]


def test_a_cycle_is_reported_and_does_not_hang_the_target_check() -> None:
    doc = _doc(
        {"src": "data.dataset", "x": "preprocess.snv", "y": "preprocess.snv"},
        "x.spectra -> y.spectra",
        "y.spectra -> x.spectra",
    )
    assert [i[0] for i in _issues(doc, {"dataset": set()})] == ["PIPELINE_CYCLE"]


@pytest.mark.parametrize(("model", "requirement"), [("model.pls", "y"), ("model.plsda", "classes")])
def test_run_refuses_a_dataset_without_the_target(model: str, requirement: str) -> None:
    data = _dataset(y=requirement != "y", classes=requirement != "classes")
    with pytest.raises(PipelineInvalid, match=MISSING) as raised:
        Pipeline(_chain(model)).run({"dataset": data}, max_workers=1)
    # Coded, so callers that report VibeChemError (model export) keep a typed error
    assert isinstance(raised.value, VibeChemError)
    assert (raised.value.code, dict(raised.value.params)) == (
        MISSING,
        {"port_id": "spectra", "requirement": requirement},
    )


# ---- DC-18: a searched LV count that nothing chooses -------------------------------------

SEARCHED: dict[str, Any] = {"n_components": 8, "n_components_mode": "search_max"}
UNCHOSEN = {"port_id": "model", "requirement": "validated_n_components", "n_components": 8}


def _with_params(doc: dict[str, Any], node_id: str, params: dict[str, Any]) -> dict[str, Any]:
    nodes = [{**n, "params": params} if n["node_id"] == node_id else n for n in doc["nodes"]]
    return {**doc, "nodes": nodes}


def test_a_searched_lv_count_without_validation_warns() -> None:
    alone = _doc({"src": "data.dataset", "mdl": "model.pls"}, "src.spectra -> mdl.spectra")
    assert _issues(alone) == []  # the default is a fixed count
    searched = _with_params(alone, "mdl", SEARCHED)
    assert _issues(searched) == [(MISSING, "warning", "mdl", None, UNCHOSEN)]
    # a test set scores the model as it is: it chooses nothing
    held_out = _with_params(_validated("model.pls", "validate.test_set"), "mdl", SEARCHED)
    assert _issues(held_out) == [(MISSING, "warning", "mdl", None, UNCHOSEN)]


@pytest.mark.parametrize("validator", FOLD_VALIDATORS)
def test_a_searched_lv_count_that_folds_choose_is_no_issue(validator: str) -> None:
    assert _issues(_with_params(_validated("model.pls", validator), "mdl", SEARCHED)) == []


def test_a_searched_lv_count_in_a_validation_node_is_no_issue() -> None:
    doc = _doc(
        {"src": "data.dataset", "mdl": "model.pls", "val": "validate.validation"},
        "src.spectra -> mdl.spectra",
        "mdl.model -> val.model",
        mdl=SEARCHED,
    )
    assert _issues(doc) == []
    # a member of a Best of group needs no wire of its own: the group's result is validated
    group: dict[str, Any] = {"group_id": "g1", "kind": "one_of", "members": ["mdl", "rdg"]}
    nodes: list[dict[str, Any]] = [
        *doc["nodes"],
        {"node_id": "rdg", "block_id": "model.ridge", "params": {}},
    ]
    edges = [
        {**doc["edges"][0], "to_node": "g1"},
        {**doc["edges"][1], "from_node": "g1"},
    ]
    grouped: dict[str, Any] = {**doc, "nodes": nodes, "edges": edges, "groups": [group]}
    assert [i for i in _issues(grouped) if i[0] == MISSING] == []
