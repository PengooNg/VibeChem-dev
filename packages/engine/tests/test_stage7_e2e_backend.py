# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage7_e2e_backend.py
"""Stage 7 from the pipeline document to the result: tests on the node, groups and values to
try, a wired y, the Compare models rows and the model package (plan_phase7.md §6, §9).

The reference numbers come from pipelines without the new parts: hand-built chains,
``validate.nested_cv`` and ``validate.compare``. Shuffled folds follow the node ids, so the
reference nodes are named as the validation node names its own (``val.<test id>``).
"""

from __future__ import annotations

import itertools
import json
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import replace
from pathlib import Path
from typing import Any, cast

import numpy as np
import numpy.typing as npt
import pytest
from fastapi.testclient import TestClient

from vibechem_core.block import State
from vibechem_core.blocks import default_registry
from vibechem_core.blocks.preprocess.msc import MSC
from vibechem_core.blocks.validate import ValidationBlock
from vibechem_core.blocks.validate.compare import ModelComparison, ModelComparisonParams
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.errors import ParamError, VibeChemError
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_engine import runners
from vibechem_engine.api import create_app
from vibechem_engine.api.records import Producer, cut, fingerprint
from vibechem_engine.api.results import summary
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import PIPELINE_LEAKAGE, compile_pipeline
from vibechem_engine.formats import PipelineFile
from vibechem_engine.formats.package import PackageError, build_package, check_exportable, predict
from vibechem_engine.graph import GraphIssue
from vibechem_engine.pipeline import PIPELINE_CONVERSION_UNSUPPORTED, Pipeline
from vibechem_engine.runners import PipelineRun, run_pipeline

from .api.test_datasets import Project
from .api.test_pipelines import Pipelines, _set  # pyright: ignore[reportPrivateUsage]
from .runners.test_runners import ThreadExecutor
from .test_stage2_1_warm_pool import AUTH
from .test_stage2_1_warm_pool import run as run_and_wait

TOL = 1e-9
STAMP = "2026-12-24T00:00:00Z"
Node = dict[str, Any]
Spec = tuple[str, dict[str, Any]]  # block, parameters
K4: dict[str, Any] = {"id": "t", "type": "contiguous", "params": {"k": 4}}
INNER: dict[str, Any] = {"type": "kfold", "params": {"k": 3, "seed": 9}}
NESTED: dict[str, Any] = {"id": "n", "type": "kfold", "params": {"k": 4, "seed": 4}, "inner": INNER}
SPLIT: dict[str, Any] = {"block_id": "split.random", "params": {"test_fraction": 0.3, "seed": 2}}
HELD: dict[str, Any] = {"id": "ts", "type": "test_set", "params": {"split": SPLIT}, "inner": INNER}
PERM: dict[str, Any] = {
    "id": "p", "type": "permutation", "params": {"n_permutations": 19, "seed": 1, "folds": INNER},
}  # fmt: skip
PLS: dict[str, Any] = {"n_components": 4}


def _data(n: int = 40) -> SpectralDataset:
    raw = load_reference_dataset("gasoline_nir")
    y = raw.target.astype(np.float64)[:n, None]
    return SpectralDataset(
        raw.spectra[:n, ::8],
        Axis(raw.axis[::8], "nm"),
        signal_unit="absorbance",
        sample_ids=[f"g{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="gas",
        y=y,
        y_columns=["octane"],
        y_units=["RON"],
        classes=["hi" if v > np.median(y) else "lo" for v in y[:, 0]],
        class_column="grade",
    )


def _node(node_id: str, block_id: str, params: Mapping[str, Any] | None = None, **more: Any) -> Node:  # fmt: skip
    return {
        "node_id": node_id, "block_id": block_id, "block_version": default_registry().meta(block_id).version,
        "params": dict(params or {}), "position": {"x": 0.0, "y": 0.0}, "label": None, **more,
    }  # fmt: skip


def _doc(nodes: Sequence[Node], wires: Sequence[str], *groups: dict[str, Any]) -> dict[str, Any]:
    """A format 3 file; a wire is ``"a b"`` or ``"a.port b.port"`` (ports default to what fits)."""
    blocks = {n["node_id"]: n["block_id"] for n in nodes}

    def end(text: str, other: str) -> tuple[str, str]:
        node_id, _, port = text.partition(".")
        fold = "folds" in (other.partition(".")[2], port)
        return node_id, port or ("folds" if fold else "model" if blocks[node_id].startswith("validate.") else "spectra")  # fmt: skip

    edges: list[dict[str, Any]] = []
    for i, wire in enumerate(wires):
        a, b = wire.split()
        (dst, to_port), (src, from_port) = end(b, ""), end(a, b)
        from_port = "model" if to_port == "model" else from_port
        edges.append({"edge_id": f"eg_{i}", "from_node": src, "from_port": from_port, "to_node": dst, "to_port": to_port})  # fmt: skip
    doc = {
        "format_version": 3, "pipeline_id": "ppl_1", "name": "p", "revision": 0,
        "nodes": list(nodes), "edges": edges, "groups": list(groups), "frames": [],
        "annotations": [], "created_at": STAMP, "updated_at": STAMP,
    }  # fmt: skip
    return PipelineFile.model_validate_json(json.dumps(doc)).model_dump(mode="json")


SRC = _node("nd_src", "data.dataset", {"dataset_id": "gas"})


def _val(*tests: dict[str, Any], node_id: str = "nd_val") -> Node:
    return _node(node_id, "validate.validation", tests=list(tests))


def _run(
    doc: dict[str, Any], data: dict[str, SpectralDataset] | None = None, **kwargs: Any
) -> PipelineRun:
    """Through ``Pipeline.run``: validated first, as the app does."""
    given = {"gas": _data()} | (data or {})
    return Pipeline(doc).run(given, seed=11, executor=kwargs.pop("executor", None) or ThreadExecutor())  # fmt: skip


def _results(run: PipelineRun, node_id: str = "nd_val") -> Results:
    assert run.status == "succeeded", dict(run.errors)
    return cast(Results, run.output(node_id, "results"))


def _close(got: Mapping[str, float], want: Mapping[str, float]) -> None:
    assert got.keys() == want.keys()
    for name, value in want.items():
        np.testing.assert_allclose(got[name], value, rtol=TOL, atol=TOL, err_msg=name)


def _entry(results: Results, test: str, model: int = 0) -> dict[str, Any]:
    return next(t for t in results.details["models"][model]["tests"] if t["id"] == test)


# ---- 1. The block and its tests ------------------------------------------------------------


def test_the_node_is_built_in_and_runs_the_tests_of_format_3() -> None:
    assert ValidationBlock.block_id in default_registry()
    chain = [SRC, _node("nd_pls", "model.pls", PLS)]
    wires = ["nd_src nd_pls", "nd_pls nd_val"]
    results = _results(_run(_doc([*chain, _val(K4)], wires)))
    assert set(cast(Any, results.predictions)["fold"].tolist()) == {0, 1, 2, 3}  # not the default 5
    assert [t["id"] for t in results.details["tests"]] == ["t"]
    old = _doc([*chain, _node("nd_val", "validate.validation", {"tests": json.dumps([K4])})], wires)
    _close(results.metrics, _results(_run(old)).metrics)


def test_tests_on_the_node_never_fall_back_to_the_default() -> None:
    doc = _doc([SRC, _node("nd_pls", "model.pls", PLS), _val(K4)], ["nd_src nd_pls", "nd_pls nd_val"])  # fmt: skip
    for tests in ([], [{"id": "t", "type": "nope"}]):
        doc["nodes"][-1]["tests"] = tests
        run = _run(doc)
        assert run.status == "failed"
        assert isinstance(run.errors["nd_val:run"], ParamError)


# ---- 2. Groups and values to try -----------------------------------------------------------

STEPS = [
    _node("nd_snv", "preprocess.snv"),
    _node("nd_sg", "preprocess.savgol", {"window": 7}, **{"try": {"deriv": [1, 2]}}),
    _node("nd_auto", "preprocess.autoscale"),
]
IDS = [s["node_id"] for s in STEPS]
AROUND = ["nd_src nd_snv", "nd_auto nd_pls", "nd_pls nd_val"]


def _group(kind: str, members: Sequence[str] = IDS, group_id: str = "grp_1", **options: Any) -> dict[str, Any]:  # fmt: skip
    return {"group_id": group_id, "kind": kind, "members": list(members), "folded": False, **options}  # fmt: skip


def _search_doc(group: dict[str, Any], *tests: dict[str, Any]) -> dict[str, Any]:
    return _doc([SRC, *STEPS, _node("nd_pls", "model.pls", PLS), _val(*tests)], AROUND, group)


def _by_hand(steps: Sequence[Spec], test: dict[str, Any]) -> PipelineRun:
    """The pipeline of one combination, as a user would build it."""
    nodes = [_node(f"nd_{i}", b, p) for i, (b, p) in enumerate(steps)]
    ids = ["nd_src", *(n["node_id"] for n in nodes), "nd_val"]
    return _run(_doc([SRC, *nodes, _val(test)], [f"{a} {b}" for a, b in itertools.pairwise(ids)]))


def _combinations(kind: str) -> list[list[Spec]]:
    """Every combination, listed here without the engine's own expansion."""
    snv: Spec = ("preprocess.snv", {})
    auto: Spec = ("preprocess.autoscale", {})
    model: Spec = ("model.pls", PLS)
    found: list[list[Spec]] = []
    for deriv in (1, 2):
        sg: Spec = ("preprocess.savgol", {"window": 7, "deriv": deriv})
        if kind == "all_of":
            found.append([snv, sg, auto, model])
        elif kind == "one_of":
            found.extend([s, model] for s in (snv, sg, auto))
        else:
            orders = [o for n in range(4) for o in itertools.permutations((snv, sg, auto), n)]
            found.extend([*o, model] for o in orders if auto not in o or o[-1] == auto)
    return list({json.dumps(c): c for c in found}.values())


@pytest.mark.parametrize("kind", ["best_of", "one_of", "all_of"])
def test_a_group_gives_the_best_of_the_pipelines_built_by_hand(kind: str) -> None:
    run = _run(_search_doc(_group(kind), K4))
    results = _results(run)
    combinations = _combinations(kind)
    want = {json.dumps(c): _results(_by_hand(c, K4)) for c in combinations}
    curve = np.sort([r.metrics["rmsecv"] for r in want.values()])
    np.testing.assert_allclose(np.sort(cast(Any, results.candidates)["rmsecv"]), curve, rtol=TOL)
    [model] = results.details["models"]
    assert results.details["comparison"][0]["n_combinations"] == len(combinations)
    chosen = [(s["block_id"], s["params"]) for s in model["steps"]]
    _close(results.metrics, want[json.dumps(chosen)].metrics)
    assert results.metrics["rmsecv"] == pytest.approx(curve[0], rel=TOL)

    # the winner is refitted on all rows, in the place of the group
    hand = _by_hand(chosen, K4)
    last = f"nd_{len(chosen) - 1}"
    for name in ("coefficients", "x_mean"):
        fitted = cast(State, run.output("nd_val", "model")).arrays[name]
        np.testing.assert_allclose(fitted, cast(State, hand.output("nd_val", "model")).arrays[name], rtol=TOL)  # fmt: skip
        np.testing.assert_allclose(run.state("nd_pls").arrays[name], hand.state(last).arrays[name], rtol=TOL)  # fmt: skip


def _slot(options: list[str | None]) -> list[dict[str, Any] | None]:
    return [None if o is None else {"block_id": o, "params": {}} for o in options]


def _one_of_doc(*tests: dict[str, Any], node_id: str = "nd_val") -> dict[str, Any]:
    """(SNV, MSC or nothing), then PLS with or without scaling."""
    nodes = [
        SRC, _node("nd_snv", "preprocess.snv"), _node("nd_msc", "preprocess.msc"),
        _node("nd_pls", "model.pls", PLS, **{"try": {"scale": [False, True]}}), _val(*tests, node_id=node_id),
    ]  # fmt: skip
    group = _group("one_of", ["nd_snv", "nd_msc"], allow_none=True)
    return _doc(nodes, ["nd_src nd_snv", "nd_msc nd_pls", f"nd_pls {node_id}"], group)


def test_nested_choice_equals_validate_nested_cv() -> None:
    """The inner test chooses in every outer fold, the outer one judges: the old block's
    numbers for the same combinations, folds and seeds."""
    scale = [{"block_id": "model.pls", "params": {"scale": s}} for s in (False, True)]
    old: dict[str, Any] = {
        "nodes": [
            SRC, _node("nd_pls", "model.pls", PLS),
            _node("nd_val.n.folds", "validate.kfold", NESTED["params"]),
            _node("nd_val.n", "validate.nested_cv", {
                "search_space": [_slot(["preprocess.snv", "preprocess.msc", None]), scale],
                "inner_folds": {"block_id": "validate.kfold", "params": INNER["params"]},
            }),
        ],
        "edges": [
            {"from_node": a, "from_port": p, "to_node": b, "to_port": q}
            for a, p, b, q in (
                ("nd_src", "spectra", "nd_pls", "spectra"),
                ("nd_src", "spectra", "nd_val.n.folds", "spectra"),
                ("nd_pls", "model", "nd_val.n", "model"),
                ("nd_val.n.folds", "folds", "nd_val.n", "folds"),
            )
        ],
    }  # fmt: skip
    got, want = _results(_run(_one_of_doc(NESTED))), _results(_run(old), "nd_val.n")
    assert got.kind == "nested_cv"
    _close(got.metrics, want.metrics)
    assert got.details["outer"] == want.details["outer"]
    assert len({o["chain"] for o in got.details["outer"]}) >= 1


def test_the_choice_of_an_outer_fold_never_sees_its_validation_rows() -> None:
    data = _data()
    first = _results(_run(_one_of_doc(NESTED)))
    table = cast(Mapping[str, Any], first.predictions)
    held = np.isin(data.row_index, table["row_index"][table["fold"] == 0])
    X, y = data.X.copy(), cast(Any, data.y).copy()
    X[held] += 0.3 * X[held] ** 2 + np.random.default_rng(5).normal(0.0, 0.02, X[held].shape)
    y[held] += 40.0
    other = _results(_run(_one_of_doc(NESTED), {"gas": replace(data, X=X, y=y)}))
    assert other.details["outer"][0] == first.details["outer"][0]
    assert other.details["outer"][1:] != first.details["outer"][1:]  # there they are training rows


def test_every_kind_of_test_on_a_choice() -> None:
    run = _run(_one_of_doc(NESTED, HELD, PERM))
    results = _results(run)
    held = set(_entry(results, "ts")["predictions"]["row_index"])
    assert len(held) == 12
    assert not held & set(_entry(results, "n")["predictions"]["row_index"])
    fitted = cast(State, run.output("nd_val", "model")).fitted_rows
    assert fitted is not None
    assert not held & set(fitted.row_index.tolist())  # rule 4
    [row] = results.details["comparison"]
    assert row["rmsep"] == _entry(results, "ts")["metrics"]["rmsep"]
    assert 1 / 20 <= row["perm_p"] <= 1

    # the test set judges the combination that its inner test chose: the same as by hand
    alone = _results(_run(_one_of_doc(HELD)))
    steps = [(s["block_id"], s["params"]) for s in alone.details["models"][0]["steps"]]
    _close(alone.metrics, _entry(results, "ts")["metrics"])
    by_hand = _by_hand(steps, HELD)
    _close(alone.metrics, _results(by_hand).metrics)


def test_a_permutation_round_chooses_again() -> None:
    """Each round keeps the best score of all combinations on its own shuffle, so the p-value
    pays for the choice; checked against one permutation test per combination."""
    results = _results(_run(_one_of_doc(PERM)))
    alone = [
        _results(_by_hand([*([(b, {})] if b else []), ("model.pls", {**PLS, "scale": s})], PERM))
        for b in ("preprocess.snv", "preprocess.msc", None)
        for s in (False, True)
    ]
    scores = np.array([r.details["scores_cv"] for r in alone]).max(axis=0)
    np.testing.assert_allclose(results.details["scores_cv"], scores, rtol=TOL)
    p = (1 + int(np.count_nonzero(scores[1:] >= scores[0]))) / 20
    assert results.metrics["p_value"] == pytest.approx(p)


def test_a_test_set_alone_cannot_choose_a_combination() -> None:
    run = _run(_one_of_doc({k: v for k, v in HELD.items() if k != "inner"}))
    error = run.errors["nd_val:run"]
    assert isinstance(error, ParamError)
    assert error.params["test"] == "ts"


def test_only_the_listed_lv_counts_are_chosen() -> None:
    def doc(tried: Any) -> dict[str, Any]:
        pls = _node("nd_pls", "model.pls", PLS, **{"try": {"n_components": tried}})
        return _doc([SRC, pls, _val(K4)], ["nd_src nd_pls", "nd_pls nd_val"])

    free = _results(_run(doc({"from": 1, "to": 6})))
    curve = np.asarray(free.details["rmsecv"])
    best = int(free.metrics["n_lv"])
    listed = [n for n in (1, 2, 3, 4, 5, 6) if n != best][::2]
    run = _run(doc(listed))
    found = _results(run)
    want = min(listed, key=lambda n: curve[n])
    assert found.metrics["n_lv"] == want
    assert cast(State, run.output("nd_val", "model")).values["n_components"] == want
    assert found.metrics["rmsecv"] == pytest.approx(curve[want], rel=TOL)


def test_a_group_of_models_and_one_step_or_nothing() -> None:
    """``allow_none`` with one member is a choice of two; a ``one_of`` of models is one model."""
    nodes = [SRC, _node("nd_snv", "preprocess.snv"), _node("nd_pls", "model.pls", PLS), _node("nd_pcr", "model.pcr", PLS), _val(K4)]  # fmt: skip
    doc = _doc(
        nodes,
        ["nd_src nd_snv", "nd_snv nd_pls", "nd_snv nd_pcr", "nd_pls nd_val", "nd_pcr nd_val"],
        _group("one_of", ["nd_snv"], "grp_1", allow_none=True),
        _group("one_of", ["nd_pls", "nd_pcr"], "grp_2"),
    )
    assert [i for i in Pipeline(doc).validate() if i.severity == "error"] == []
    results = _results(_run(doc))
    want = [
        _results(_by_hand([*([("preprocess.snv", {})] if snv else []), (model, PLS)], K4)).metrics
        for snv in (True, False)
        for model in ("model.pls", "model.pcr")
    ]
    np.testing.assert_allclose(cast(Any, results.candidates)["rmsecv"], [m["rmsecv"] for m in want], rtol=TOL)  # fmt: skip
    [entry] = results.details["models"]
    assert entry["node_id"] in ("nd_pls", "nd_pcr")


def test_a_group_with_one_way_through_is_a_plain_pipeline() -> None:
    nodes = [SRC, _node("nd_snv", "preprocess.snv"), _node("nd_auto", "preprocess.autoscale"), _node("nd_pls", "model.pls", PLS), _val(K4)]  # fmt: skip
    doc = _doc(nodes, ["nd_src nd_snv", "nd_auto nd_pls", "nd_pls nd_val"], _group("all_of", ["nd_snv", "nd_auto"]))  # fmt: skip
    hand: list[Spec] = [("preprocess.snv", {}), ("preprocess.autoscale", {}), ("model.pls", PLS)]
    results = _results(_run(doc))
    assert results.kind == "cv"
    _close(results.metrics, _results(_by_hand(hand, K4)).metrics)


def test_shared_steps_run_once_per_fold(monkeypatch: pytest.MonkeyPatch) -> None:
    """MSC begins half of the combinations: one fit per fold, plus the fits on all rows."""
    nodes = [
        SRC, _node("nd_msc", "preprocess.msc"),
        _node("nd_pls", "model.pls", PLS, **{"try": {"scale": [False, True], "n_components": [2, 4]}}),
        _val(K4),
    ]  # fmt: skip
    doc = _doc(nodes, ["nd_src nd_msc", "nd_msc nd_pls", "nd_pls nd_val"])
    sizes: list[int] = []
    fit = MSC.fit

    def spy(self: MSC, spectra: SpectralDataset, *args: Any, **kwargs: Any) -> State:
        sizes.append(spectra.n_samples)
        return fit(self, spectra, *args, **kwargs)

    monkeypatch.setattr(MSC, "fit", spy)
    shared = _results(_run(doc))
    assert sizes.count(30) == 4  # four folds, not four folds times two combinations
    sizes.clear()
    monkeypatch.setattr(runners, "_SHARING", 1)
    monkeypatch.setattr(runners, "_JOBS_PER_WORKER", 100)
    apart = _results(_run(doc))
    assert sizes.count(30) == 8
    _close(shared.metrics, apart.metrics)


def test_an_external_test_set_gets_the_chosen_steps() -> None:
    base = _one_of_doc(K4)
    nodes = [*base["nodes"], _node("nd_spl", "split.random", SPLIT["params"]), _node("nd_ext", "validate.test_set")]  # fmt: skip
    wires = ["nd_src nd_spl", "nd_spl.train nd_snv", "nd_msc nd_pls", "nd_pls nd_val", "nd_val nd_ext", "nd_spl.test nd_ext.spectra"]  # fmt: skip
    run = _run(_doc(nodes, wires, *base["groups"]))
    steps = _results(run).details["models"][0]["steps"]
    plain = [_node(s["node_id"], s["block_id"], s["params"]) for s in steps]
    chain = ["nd_spl.train", *(s["node_id"] for s in steps), "nd_val"]
    wires = ["nd_src nd_spl", *(f"{a} {b}" for a, b in itertools.pairwise(chain)), *wires[-2:]]
    hand = _run(_doc([SRC, *plain, _val(K4), *nodes[-2:]], wires))
    _close(_results(run, "nd_ext").metrics, _results(hand, "nd_ext").metrics)


def test_cache_serves_a_choice_and_follows_the_group(tmp_path: Path) -> None:
    cache = ResultCache(tmp_path / "cache", 1 << 28)
    registry = default_registry()

    def run(doc: dict[str, Any]) -> tuple[PipelineRun, list[tuple[str, Any]]]:
        events: list[tuple[str, Any]] = []
        out = run_pipeline(
            compile_pipeline(doc, registry), doc, registry, {"nd_src": {"spectra": _data()}},
            ThreadExecutor(), root_seed=11, cache=cache,
            source_keys={"nd_src": {"spectra": "res_" + "a" * 64}},
            emit=lambda kind, data: events.append((kind, data)),
        )  # fmt: skip
        assert out.status == "succeeded", dict(out.errors)
        return out, events

    (first, events), (again, _) = run(_one_of_doc(K4)), run(_one_of_doc(K4))
    assert "nd_val:run" not in first.cached
    assert {"nd_val:run", "nd_pls:fit"} <= again.cached
    _close(_results(again).metrics, _results(first).metrics)
    states = {d["node_id"]: d["state"] for kind, d in events if kind == "node.state"}
    assert states == dict.fromkeys(("nd_src", "nd_snv", "nd_msc", "nd_pls", "nd_val"), "done")
    other = _one_of_doc(K4)
    other["groups"][0]["allow_none"] = False
    assert "nd_val:run" not in run(other)[0].cached


def test_a_changed_reference_of_any_member_is_another_result(tmp_path: Path) -> None:
    """Also of a member that is not in the first combination."""
    ref = _node("nd_ref", "data.dataset", {"dataset_id": "ref"})
    nodes = [SRC, ref, _node("nd_snv", "preprocess.snv"), _node("nd_msc", "preprocess.msc"), _node("nd_pls", "model.pls", PLS), _val(K4)]  # fmt: skip
    wires = ["nd_src nd_snv", "nd_msc nd_pls", "nd_pls nd_val", "nd_ref nd_msc.reference"]
    doc = _doc(nodes, wires, _group("one_of", ["nd_snv", "nd_msc"]))
    registry, cache = default_registry(), ResultCache(tmp_path / "cache", 1 << 28)

    def run(letter: str, rows: int) -> PipelineRun:
        reference = replace(_data().subset(np.arange(rows)), source_id="ref")
        return run_pipeline(
            compile_pipeline(doc, registry), doc, registry,
            {"nd_src": {"spectra": _data()}, "nd_ref": {"spectra": reference}},
            ThreadExecutor(), root_seed=11, cache=cache,
            source_keys={"nd_src": {"spectra": "res_" + "a" * 64}, "nd_ref": {"spectra": "res_" + letter * 64}},
        )  # fmt: skip

    first = _results(run("b", 5))
    assert "nd_val:run" in run("b", 5).cached
    other = run("c", 1)
    assert "nd_val:run" not in other.cached
    msc = [cast(Any, r.candidates)["rmsecv"][1] for r in (first, _results(other))]
    assert msc[0] != msc[1]


def test_every_member_is_checked_for_leakage() -> None:
    """A reference made from all rows by one member of a group is found before the run."""
    nodes = [
        SRC, _node("nd_spl", "split.random"), _node("nd_snv", "preprocess.snv"),
        _node("nd_msc", "preprocess.msc"), _node("nd_pls", "model.pls", PLS), _val(K4),
    ]  # fmt: skip
    wires = ["nd_src nd_spl", "nd_spl.train nd_snv", "nd_msc nd_pls", "nd_pls nd_val", "nd_src nd_msc.reference"]  # fmt: skip
    doc = _doc(nodes, wires, _group("one_of", ["nd_snv", "nd_msc"]))
    issues = [i for i in Pipeline(doc).validate() if i.code == PIPELINE_LEAKAGE]
    assert [(i.node_id, i.port_id) for i in issues] == [("nd_msc", "reference")]


def test_a_run_to_a_node_keeps_its_group_and_edits_make_it_stale() -> None:
    doc = _one_of_doc(K4)
    part = cut(doc, ["nd_val"])
    assert {n["node_id"] for n in part["nodes"]} == {n["node_id"] for n in doc["nodes"]}
    assert part["groups"] == doc["groups"]
    assert cut(doc, ["nd_src"])["groups"] == []
    mark = fingerprint(doc, "nd_val", default_registry(), 0)
    assert mark != fingerprint(doc, "nd_val", default_registry(), 1)  # the folds are random
    changes: list[tuple[str, int, dict[str, Any]]] = [
        ("groups", 0, {"allow_none": False}),
        ("nodes", 3, {"try": {"scale": [False]}}),
        ("nodes", 4, {"tests": [NESTED]}),
    ]
    for part_of, index, change in changes:
        edited = json.loads(json.dumps(doc))
        edited[part_of][index].update(change)
        assert fingerprint(edited, "nd_val", default_registry(), 0) != mark


# ---- 3. A wired y --------------------------------------------------------------------------


def _wired(kind: str, *tests: dict[str, Any], model: str = "model.pls") -> tuple[dict[str, Any], dict[str, Any]]:  # fmt: skip
    """The pipeline with y on its own wire, and its data: rows in another order, more of them."""
    data = _data()
    order = np.random.default_rng(3).permutation(40)
    truth = replace(data.subset(order), source_id="ref")
    # the spectra bring wrong targets of the same name: nothing may use them
    wrong = replace(data, y=cast(Any, data.y)[::-1] + 7.0, classes=cast(Any, data.classes)[::-1])
    nodes = [SRC, _node("nd_ref", "data.dataset", {"dataset_id": "ref"}), _node("nd_auto", "preprocess.autoscale"), _node("nd_pls", model, PLS), _val(*tests)]  # fmt: skip
    wires = ["nd_src nd_auto", "nd_auto nd_pls", "nd_pls nd_val"]
    if kind == "spectra":
        wires.append("nd_ref nd_pls.y")
    else:  # as a table: the same columns from a block with a Table output
        nodes.append(_node("nd_tab", "explore.integrate", {"ranges": [[1000.0, 1100.0]]}))
        wires += ["nd_ref nd_tab", "nd_tab.features nd_pls.y"]
    return _doc(nodes, wires), {"gas": wrong, "ref": truth}


@pytest.mark.parametrize("model", ["model.pls", "model.plsda"])
def test_a_wired_y_scores_like_the_same_y_in_the_spectra(model: str) -> None:
    tests = [K4, NESTED, HELD, PERM]
    doc, data = _wired("spectra", *tests, model=model)
    contents = {"gas": set[str](), "ref": {"y", "classes"}}
    assert Pipeline(doc).validate(contents) == []  # no target in the spectra is fine
    got = _results(_run(doc, data))
    inside = _doc([SRC, _node("nd_auto", "preprocess.autoscale"), _node("nd_pls", model, PLS), _val(*tests)], ["nd_src nd_auto", "nd_auto nd_pls", "nd_pls nd_val"])  # fmt: skip
    want = _results(_run(inside))
    for test in tests:
        _close(_entry(got, test["id"])["metrics"], _entry(want, test["id"])["metrics"])


def test_a_wired_y_reaches_plain_validation_blocks_and_test_sets() -> None:
    """``validate.cv`` and an external test set score against the wire too."""
    doc, data = _wired("spectra", K4)
    extra = [_node("nd_f", "validate.contiguous_blocks", {"k": 4}), _node("nd_cv", "validate.cv"), _node("nd_perm", "validate.permutation", {"n_permutations": 9})]  # fmt: skip
    more = _doc([*doc["nodes"], *extra], ["nd_src nd_f.spectra", "nd_pls nd_cv", "nd_f nd_cv.folds", "nd_pls nd_perm", "nd_f nd_perm.folds"])["edges"]  # fmt: skip
    both = {**doc, "nodes": [*doc["nodes"], *extra], "edges": doc["edges"] + [{**e, "edge_id": f"eg_x{i}"} for i, e in enumerate(more)]}  # fmt: skip
    run = _run(both, data)
    _close(_results(run, "nd_cv").metrics, _results(run).metrics)
    inside = json.loads(json.dumps(both))
    inside["edges"] = [e for e in both["edges"] if e["to_port"] != "y"]
    want = _run(inside, {"ref": data["ref"]})
    _close(_results(run, "nd_perm").metrics, _results(want, "nd_perm").metrics)


def test_a_table_wired_into_y_passes_straight_through() -> None:
    doc, data = _wired("table", K4)
    issues = Pipeline(doc).validate()
    assert PIPELINE_CONVERSION_UNSUPPORTED not in {i.code for i in issues}
    results = _results(_run(doc, data))
    table = _run(doc, data).output("nd_tab", "features")
    column = next(c for c in cast(Mapping[str, Any], table) if c not in ("sample_id", "group_id", "row_index"))  # fmt: skip
    true = dict(zip(cast(Any, table)["sample_id"].tolist(), cast(Any, table)[column].tolist(), strict=True))  # fmt: skip
    predictions = cast(Mapping[str, Any], results.predictions)
    want = [true[s] for s in predictions["sample_id"].tolist()]
    np.testing.assert_allclose(predictions[f"y_true_{column}"], want, rtol=TOL)


def test_the_checks_of_a_wired_y() -> None:
    doc, _ = _wired("spectra", K4)
    missing = [i for i in Pipeline(doc).validate({"gas": {"y"}, "ref": set()}) if i.severity == "error"]  # fmt: skip
    assert missing == [GraphIssue("BLOCK_INPUT_REQUIREMENT_MISSING", "nd_pls", "y", {"port_id": "y", "requirement": "y"})]  # fmt: skip
    # the same dataset gives spectra and y: matched by sample, so nothing leaks ...
    same = json.loads(json.dumps(doc))
    same["nodes"][1]["params"]["dataset_id"] = "gas"
    assert Pipeline(same).validate() == []
    # ... unless a scaler has seen the y of every row
    scaler = _node("nd_sc", "preprocess.autoscale", {"target": "y"})
    wires = ["nd_src nd_auto", "nd_auto nd_pls", "nd_pls nd_val", "nd_ref nd_sc", "nd_sc nd_pls.y"]
    leak = _doc([*doc["nodes"], scaler], wires)
    assert [(i.code, i.node_id, i.port_id) for i in Pipeline(leak).validate()] == [(PIPELINE_LEAKAGE, "nd_pls", "y")]  # fmt: skip


def test_a_wired_y_with_a_group() -> None:
    data = _data()
    base = _one_of_doc(K4)
    ref = _node("nd_ref", "data.dataset", {"dataset_id": "ref"})
    wires = ["nd_src nd_snv", "nd_msc nd_pls", "nd_pls nd_val", "nd_ref nd_pls.y"]
    doc = _doc([*base["nodes"], ref], wires, *base["groups"])
    given = {"gas": replace(data, y=None, y_columns=(), y_units=()), "ref": data.subset(np.arange(40)[::-1])}  # fmt: skip
    _close(_results(_run(doc, given)).metrics, _results(_run(base)).metrics)


# ---- 4. Compare models ---------------------------------------------------------------------


def _two_models(*tests: dict[str, Any]) -> dict[str, Any]:
    nodes = [SRC, _node("nd_snv", "preprocess.snv"), _node("nd_pls", "model.pls", PLS), _node("nd_pcr", "model.pcr", {"n_components": 2}), _node("nd_rdg", "model.ridge"), _val(*tests)]  # fmt: skip
    wires = ["nd_src nd_snv", "nd_snv nd_pls", "nd_src nd_pcr", "nd_src nd_rdg", "nd_pls nd_val", "nd_pcr nd_val", "nd_rdg nd_val"]  # fmt: skip
    return _doc(nodes, wires)


def _summary(results: Results) -> dict[str, Any]:
    content = summary(results, Producer("nd_val", "validate.validation", "1.0.0", "Results", {}))
    return json.loads(json.dumps(content, allow_nan=False))  # what the route sends


def test_models_on_the_same_folds_get_rows_with_holm_p_values() -> None:
    results = _results(_run(_two_models(NESTED, HELD, PERM)))
    rows = _summary(results)["models"]
    assert [r["node_id"] for r in rows] == ["nd_pls", "nd_pcr", "nd_rdg"]
    tables = [
        Results("cv", {}, predictions={k: np.array(v) for k, v in _entry(results, "n", m)["predictions"].items()})
        for m in range(3)
    ]  # fmt: skip
    pairs = ModelComparison().apply(tables, ModelComparisonParams())["results"].details["pairs"]
    best = min(range(3), key=lambda m: rows[m]["rmsecv"])
    for m, row in enumerate(rows):
        assert (row["task_type"], row["status"], row["is_best"]) == ("regression", "succeeded", m == best)  # fmt: skip
        assert len(row["fold_errors"]) == 4
        assert row["runtime_s"] > 0
        assert row["rmsecv"] == _entry(results, "n", m)["metrics"]["rmsecv"]
        assert row["rmsep"] == _entry(results, "ts", m)["metrics"]["rmsep"]
        assert row["perm_p"] == _entry(results, "p", m)["metrics"]["p_value"]
        assert all(isinstance(row[k], float) for k in ("r2", "bias", "slope", "rpd"))
        name = {f"model_{best + 1}", f"model_{m + 1}"}
        want = None if m == best else next(p["voet_p_adj"] for p in pairs if {p["model_a"], p["model_b"]} == name)  # fmt: skip
        assert row["p_value"] == want
    assert [s["block_id"] for s in rows[0]["upstream_steps"]] == ["preprocess.snv"]
    assert rows[1]["upstream_steps"] == []


def test_rows_of_classifiers_and_of_failed_models() -> None:
    nodes = [SRC, _node("nd_da", "model.plsda", PLS), _node("nd_knn", "model.knn"), _node("nd_bad", "model.knn", {"n_neighbors": 35}), _val(K4)]  # fmt: skip
    ids = ["nd_da", "nd_knn", "nd_bad"]
    run = _run(_doc(nodes, [*(f"nd_src {i}" for i in ids), *(f"{i} nd_val" for i in ids)]))
    rows = _summary(cast(Results, run.output("nd_val", "results")))["models"]
    for row in rows[:2]:
        assert row["task_type"] == "classification"
        assert 0 < row["accuracy"] <= 1
        assert (row["rmsecv"], row["p_value"]) == (None, None)
        assert set(row["fold_errors"][0]) == {"fold", "repeat", "n", "error_rate"}
    assert (rows[2]["status"], rows[2]["accuracy"], rows[2]["fold_errors"]) == ("failed", None, [])
    assert rows[2]["error"]["code"]


def test_other_results_have_no_model_rows() -> None:
    results = Results("cv", {"rmsecv": 1.0})
    assert "models" not in _summary(results)


# ---- 5. The model package ------------------------------------------------------------------


@pytest.mark.parametrize("beside_cv", [False, True])
def test_a_model_validated_by_the_node_is_exported_at_its_lv_count(beside_cv: bool) -> None:
    """Also beside a ``validate.cv`` node with other folds (RISKS R150 b), a second model and a
    test set in the node."""
    nodes = [SRC, _node("nd_snv", "preprocess.snv"), _node("nd_pls", "model.pls", {"n_components": 8, "n_components_mode": "search_max"}), _node("nd_pcr", "model.pcr", PLS), _val(NESTED, HELD, PERM)]  # fmt: skip
    wires = ["nd_src nd_snv", "nd_snv nd_pls", "nd_src nd_pcr", "nd_pcr nd_val", "nd_pls nd_val"]
    if beside_cv:
        nodes += [_node("nd_f", "validate.kfold"), _node("nd_cv", "validate.cv")]
        wires += ["nd_src nd_f.spectra", "nd_pls nd_cv", "nd_f nd_cv.folds"]
    doc = _doc(nodes, wires)
    assert check_exportable(doc, "nd_pls") == "gas"
    package = build_package(doc, "nd_pls", _data(), name="gas", seed=11, executor=cast(Any, ThreadExecutor()))  # fmt: skip
    ad = package.manifest.applicability
    assert ad is not None
    run = _run(doc)
    assert ad.n_components == _results(run).details["models"][1]["n_lv"]
    assert ad.n_train == 40
    assert {n.node_id for n in package.manifest.pipeline.nodes} == {"nd_src", "nd_snv", "nd_pls"}
    assert np.isfinite(predict(package, _data()).table["y_pred_octane"]).all()


def test_an_open_choice_is_not_exported_and_a_fixed_group_is() -> None:
    with pytest.raises(PackageError, match="combinations"):
        check_exportable(_one_of_doc(K4), "nd_pls")
    doc = _one_of_doc(K4)
    doc["groups"] = [_group("all_of", ["nd_snv", "nd_msc"])]
    doc["nodes"][3].pop("try")
    package = build_package(doc, "nd_pls", _data(), name="gas", executor=cast(Any, ThreadExecutor()))  # fmt: skip
    assert [s.block_id for s in package.manifest.states] == ["preprocess.msc", "model.pls"]


def test_a_failing_choice_leaves_its_siblings() -> None:
    nodes = [SRC, _node("nd_sg", "preprocess.savgol", **{"try": {"window": [5, 499]}}), _node("nd_pls", "model.pls", PLS), _node("nd_ok", "model.pls", PLS), _val(K4)]  # fmt: skip
    doc = _doc(nodes, ["nd_src nd_sg", "nd_sg nd_pls", "nd_src nd_ok", "nd_pls nd_val", "nd_ok nd_val"])  # fmt: skip
    results = _results(run := _run(doc))
    bad, good = results.details["comparison"]
    assert (bad["status"], good["status"], good["is_best"]) == ("failed", "succeeded", True)
    assert bad["error"]["code"]
    assert "nd_ok:fit" in run.outputs
    assert "nd_pls:fit" not in run.outputs
    alone = _run(_doc([n for n in nodes if n["node_id"] != "nd_ok"], ["nd_src nd_sg", "nd_sg nd_pls", "nd_pls nd_val"]))  # fmt: skip
    assert alone.status == "failed"
    assert isinstance(alone.errors["nd_val:run"], VibeChemError)


def test_compare_models_counts_a_replicate_once() -> None:
    """Audit F18: the p-value against the best model took every spectrum as independent."""
    data = _data()
    group_ids = [f"r{i // 4}" for i in range(data.n_samples)]
    nodes = [SRC, _node("nd_a", "model.pls", PLS), _node("nd_b", "model.ridge", {"alpha": 10.0}), _val(K4)]  # fmt: skip
    doc = _doc(nodes, ["nd_src nd_a", "nd_src nd_b", "nd_a nd_val", "nd_b nd_val"])
    results = _results(_run(doc, {"gas": replace(data, group_ids=group_ids)}))
    [p_value] = [r["p_value"] for r in results.details["comparison"] if not r["is_best"]]

    squared: list[npt.NDArray[np.float64]] = []
    for node_id in ("nd_a", "nd_b"):
        one = _doc([n for n in nodes if n["node_id"] in ("nd_src", node_id, "nd_val")], [f"nd_src {node_id}", f"{node_id} nd_val"])  # fmt: skip
        table = _results(_run(one, {"gas": replace(data, group_ids=group_ids)})).predictions
        assert table is not None
        error = np.empty(data.n_samples)
        error[table["row_index"]] = table["y_pred_octane"] - table["y_true_octane"]
        squared.append((error**2).reshape(-1, 4).mean(axis=1))  # one value per replicate
    d = squared[0] - squared[1]
    signs = np.array(list(itertools.product((-1.0, 1.0), repeat=d.size)))
    exact = np.mean(np.abs((signs * d).mean(axis=1)) >= abs(d.mean()) - 1e-15)
    assert d.size == 10
    assert p_value == pytest.approx(exact, abs=1e-12)


# ---- Through the API, on worker processes --------------------------------------------------


@pytest.fixture
def project(tmp_path: Path) -> Iterator[Project]:
    with TestClient(create_app("test-token")) as client:
        yield Project(client, AUTH, tmp_path / "gas.vibechem")


def test_a_choice_runs_through_the_api(project: Project) -> None:
    """Save, validate, run on two workers, read the outputs, edit a test: the node is stale."""
    dataset_id = project.import_csv().json()["dataset_id"]
    doc = _one_of_doc(NESTED)
    doc["nodes"][0]["params"]["dataset_id"] = dataset_id
    pipelines = Pipelines(project)
    pipeline_id = _set(pipelines, doc["nodes"], doc["edges"])
    url = f"{pipelines.url}/{pipeline_id}"

    def save(change: dict[str, Any]) -> dict[str, Any]:
        stored = project.client.get(url, headers=AUTH).json()
        answer = project.client.put(url, json={**stored, **change}, headers={**AUTH, "If-Match": str(stored["revision"])})  # fmt: skip
        assert answer.status_code == 200, answer.text
        return project.client.get(url, headers=AUTH).json()

    stored = save({"groups": doc["groups"]})
    checked = project.client.post(f"{url}/validate", headers=AUTH).json()
    assert [i for i in checked["issues"] if i["severity"] == "error"] == []
    final = run_and_wait(project, stored, cores=2, mode="incremental", targets=["nd_val"])
    assert final["status"] == "succeeded"
    assert {n["node_id"]: n["state"] for n in final["nodes"]} == dict.fromkeys((n["node_id"] for n in doc["nodes"]), "done")  # fmt: skip
    outputs = project.client.get(f"{url}/nodes/nd_val/outputs", headers=AUTH).json()
    assert outputs["state"] == "done"
    content = next(o["summary"] for o in outputs["outputs"] if o["port_id"] == "results")
    [row] = content["models"]
    assert row["n_combinations"] == 6
    assert row["rmsecv"] == content["metrics"]["rmsecv"]

    nodes = stored["nodes"]
    nodes[-1]["tests"] = [K4]
    save({"nodes": nodes})
    outputs = project.client.get(f"{url}/nodes/nd_val/outputs", headers=AUTH).json()
    assert outputs["state"] == "stale"
