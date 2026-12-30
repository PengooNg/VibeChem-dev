# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage7_validation_runner.py
"""``validate.validation`` in the engine (Stage 7.1, ADR-013).

The node must give the numbers of the pipelines it replaces to 1e-9. Those reference
pipelines name their nodes ``val.<test id>`` (and ``….folds``), because a task's seed follows
its node id: shuffled folds are then the same on both sides.
"""

from __future__ import annotations

import json
import threading
import warnings
from collections.abc import Mapping
from dataclasses import replace
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest
from sklearn.cross_decomposition import PLSRegression  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, Block, State, port
from vibechem_core.blocks import default_registry
from vibechem_core.blocks.model.pls import PLS, PLSParams
from vibechem_core.blocks.preprocess.scaling import Autoscale
from vibechem_core.blocks.validate import ValidationBlock, ValidationFolds
from vibechem_core.blocks.validate.compare import ModelComparison, ModelComparisonParams
from vibechem_core.data import Axis, FoldSet, Results, SpectralDataset
from vibechem_core.errors import ParamError, VibeChemError, VibeChemWarning
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_core.registry import Registry
from vibechem_engine import runners as runners_module
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import (
    PIPELINE_FOLDS_SOURCE_MISMATCH,
    PIPELINE_LEAKAGE,
    compile_pipeline,
)
from vibechem_engine.executor import ProcessExecutor
from vibechem_engine.runners import PipelineRun, run_pipeline

from .runners.test_runners import ThreadExecutor

TOL = 1e-9
KEY = "res_" + "c" * 64
Node = tuple[str, str, dict[str, Any]]
Wire = tuple[str, str, str, str]


def _registry() -> Registry:
    registry = default_registry()
    if ValidationBlock.block_id not in registry:
        registry.register(ValidationBlock)
    return registry


REGISTRY = _registry()
PLS_: dict[str, Any] = {"n_components": 5, "n_components_mode": "search_max"}
FIXED: dict[str, Any] = {"n_components": 3, "n_components_mode": "fixed"}
K5: dict[str, Any] = {"id": "a", "type": "kfold", "params": {"k": 5, "seed": 4}}
INNER: dict[str, Any] = {"type": "kfold", "params": {"k": 5, "seed": 9}}
NESTED: dict[str, Any] = {**K5, "id": "n", "inner": INNER}
SPLIT: dict[str, Any] = {"block_id": "split.random", "params": {"test_fraction": 0.3, "seed": 2}}
HELD: dict[str, Any] = {"id": "ts", "type": "test_set", "params": {"split": SPLIT}, "inner": INNER}
PERM: dict[str, Any] = {
    "id": "p",
    "type": "permutation",
    "params": {"n_permutations": 9, "seed": 1, "folds": INNER},
}


def _data(n: int = 50, *, groups: bool = False, classes: bool = False) -> SpectralDataset:
    raw = load_reference_dataset("gasoline_nir")
    y = raw.target.astype(np.float64)[:n, None]
    return SpectralDataset(
        raw.spectra[:n, ::8],
        Axis(raw.axis[::8], "nm"),
        signal_unit="absorbance",
        sample_ids=[f"g{i}" for i in range(n)],
        row_index=np.arange(n)[::-1] + 1000,
        source_id="gas",
        group_ids=[f"r{i // 2}" for i in range(n)] if groups else None,
        y=y,
        y_columns=["octane"],
        y_units=["RON"],
        classes=["hi" if v > np.median(y) else "lo" for v in y[:, 0]] if classes else None,
        class_column="grade" if classes else None,
    )


def _doc(nodes: list[Node], wires: list[Wire]) -> dict[str, Any]:
    return {
        "nodes": [{"node_id": n, "block_id": b, "params": p} for n, b, p in nodes],
        "edges": [
            {"edge_id": f"e{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
            for i, (a, ap, b, bp) in enumerate(wires)
        ],
    }


# One model behind a fitted step, as every reference pipeline has it
CHAIN: list[Node] = [
    ("scale", "preprocess.autoscale", {}),
    ("pls", "model.pls", PLS_),
]


def _chain(source: tuple[str, str] = ("src", "spectra")) -> list[Wire]:
    return [(*source, "scale", "spectra"), ("scale", "spectra", "pls", "spectra")]


def _node(tests: Any, chain: list[Node] | None = None, **params: Any) -> dict[str, Any]:
    nodes: list[Node] = [("src", "data.dataset", {"dataset_id": "d"}), *(chain or CHAIN)]
    nodes.append(("val", "validate.validation", {"tests": tests, **params}))
    return _doc(nodes, [*_chain(), ("pls", "model", "val", "model")])


def _run(
    doc: Mapping[str, Any], data: SpectralDataset | None = None, *, seed: int = 11, **kwargs: Any
) -> PipelineRun:
    compiled = compile_pipeline(doc, REGISTRY)
    assert not compiled.issues, compiled.issues
    pool = kwargs.pop("executor", None) or ThreadExecutor()
    sources = {"src": {"spectra": _data() if data is None else data}}
    return run_pipeline(compiled, doc, REGISTRY, sources, pool, root_seed=seed, **kwargs)


def _results(run: PipelineRun, node_id: str = "val") -> Results:
    assert f"{node_id}:run" in run.outputs, dict(run.errors)
    return cast(Results, run.output(node_id, "results"))


def _entry(results: Results, test: str, model: int = 0) -> dict[str, Any]:
    return next(t for t in results.details["models"][model]["tests"] if t["id"] == test)


def _same(got: Any, want: Any) -> None:
    """Equal to 1e-9, numbers inside mappings and lists included."""
    if isinstance(want, Mapping):
        assert set(got) == set(cast(Mapping[str, Any], want))
        for k, v in cast(Mapping[str, Any], want).items():
            _same(got[k], v)
    elif isinstance(want, str) or want is None:
        assert got == want
    else:
        a, b = np.asarray(got), np.asarray(want)
        if b.dtype.kind in "iufb":
            np.testing.assert_allclose(a, b, rtol=TOL, atol=TOL)
        elif b.dtype.kind == "O":
            assert len(got) == len(want)
            for g, w in zip(got, want, strict=True):
                _same(g, w)
        else:
            assert a.tolist() == b.tolist()


def _same_results(got: Results, want: Results) -> None:
    assert (got.kind, got.y_unit) == (want.kind, want.y_unit)
    _same(got.metrics, want.metrics)
    _same(got.predictions, want.predictions)


def _same_state(got: object, want: object) -> None:
    a, b = cast(State, got), cast(State, want)
    assert a.values == b.values
    _same(a.arrays, b.arrays)


# ---- 1e-9 parity with the blocks it replaces -----------------------------------------


def _cv_pipeline(shuffle: bool = True) -> dict[str, Any]:
    folds = {"k": 5, "seed": 4, "shuffle": shuffle}
    return _doc(
        [
            ("src", "data.dataset", {}),
            *CHAIN,
            ("val.a.folds", "validate.kfold", folds),
            ("val.a", "validate.cv", {}),
        ],
        [
            *_chain(),
            ("src", "spectra", "val.a.folds", "spectra"),
            ("pls", "model", "val.a", "model"),
            ("val.a.folds", "folds", "val.a", "folds"),
        ],
    )


@pytest.mark.parametrize("shuffle", [True, False])
def test_kfold_equals_cv(shuffle: bool) -> None:
    test = {"id": "a", "type": "kfold", "params": {"k": 5, "seed": 4, "shuffle": shuffle}}
    got, want = _run(_node([test])), _run(_cv_pipeline(shuffle))
    _same_results(_results(got), _results(want, "val.a"))
    _same(_results(got).details["rmsecv"], _results(want, "val.a").details["rmsecv"])
    _same_state(got.output("val", "model"), want.output("val.a", "model"))


def test_kfold_equals_an_independent_cv() -> None:
    """Against a hand-written loop, not our own runner: scikit-learn PLS on 5 plain folds."""
    data = _data()
    assert data.y is not None
    test = {"id": "a", "type": "contiguous", "params": {"k": 5}}
    results = _results(_run(_node([test])))
    n_lv, err = int(results.metrics["n_lv"]), np.empty((5, 50))
    for held in np.array_split(np.arange(50), 5):
        tr = np.setdiff1d(np.arange(50), held)
        mean, sd = data.X[tr].mean(axis=0), data.X[tr].std(axis=0, ddof=1)
        for a in range(1, 6):
            pls: Any = PLSRegression(n_components=a, scale=False, tol=1e-14, max_iter=5000)
            pls.fit((data.X[tr] - mean) / sd, data.y[tr])
            pred = np.asarray(pls.predict((data.X[held] - mean) / sd)).reshape(-1)
            err[a - 1, held] = pred - data.y[held, 0]
    rmse = np.sqrt((err**2).mean(axis=1))
    np.testing.assert_allclose(results.details["rmsecv"][1:], rmse, rtol=1e-8)
    assert n_lv == int(rmse.argmin()) + 1


def test_nested_equals_nested_cv() -> None:
    inner = {"block_id": "validate.kfold", "params": INNER["params"]}
    old = _doc(
        [
            ("src", "data.dataset", {}),
            *CHAIN,
            ("val.n.folds", "validate.kfold", K5["params"]),
            ("val.n", "validate.nested_cv", {"inner_folds": inner}),
        ],
        [
            *_chain(),
            ("src", "spectra", "val.n.folds", "spectra"),
            ("pls", "model", "val.n", "model"),
            ("val.n.folds", "folds", "val.n", "folds"),
        ],
    )
    got, want = _run(_node([NESTED])), _run(old)
    _same_results(_results(got), _results(want, "val.n"))
    _same(_results(got).details["outer"], _results(want, "val.n").details["outer"])
    # the final model: the inner test repeated on all rows, then the refit at its LV count
    state = cast(State, got.output("val", "model"))
    assert state.fitted_rows is not None
    assert state.fitted_rows.n == 50
    assert state.values["n_components"] == _results(got).details["shown"]["n_lv"]


def _holdout_pipeline(mode: dict[str, Any], *, inner: bool) -> dict[str, Any]:
    nodes: list[Node] = [
        ("src", "data.dataset", {}),
        ("val.ts.split", SPLIT["block_id"], SPLIT["params"]),
        CHAIN[0],
        ("pls", "model.pls", mode),
        ("val.ts", "validate.test_set", {}),
    ]
    wires: list[Wire] = [
        ("src", "spectra", "val.ts.split", "spectra"),
        *_chain(("val.ts.split", "train")),
        ("val.ts.split", "test", "val.ts", "spectra"),
    ]
    if not inner:
        return _doc(nodes, [*wires, ("pls", "model", "val.ts", "model")])
    nodes += [
        ("val.ts.inner_folds", "validate.kfold", INNER["params"]),
        ("val.ts.inner", "validate.cv", {}),
    ]
    wires += [
        ("val.ts.split", "train", "val.ts.inner_folds", "spectra"),
        ("pls", "model", "val.ts.inner", "model"),
        ("val.ts.inner_folds", "folds", "val.ts.inner", "folds"),
        ("val.ts.inner", "model", "val.ts", "model"),
    ]
    return _doc(nodes, wires)


@pytest.mark.parametrize("inner", [True, False])
def test_test_set_equals_test_set(inner: bool) -> None:
    mode = PLS_ if inner else FIXED
    test = HELD if inner else {k: v for k, v in HELD.items() if k != "inner"}
    got = _run(_node([test], [CHAIN[0], ("pls", "model.pls", mode)]))
    want = _run(_holdout_pipeline(mode, inner=inner))
    _same_results(_results(got), _results(want, "val.ts"))
    model = want.output("val.ts.inner", "model") if inner else want.state("pls")
    _same_state(got.output("val", "model"), model)


def _permutation_pipeline() -> dict[str, Any]:
    return _doc(
        [
            ("src", "data.dataset", {}),
            *CHAIN,
            ("val.p.folds", "validate.kfold", INNER["params"]),
            ("val.p", "validate.permutation", {"n_permutations": 9, "seed": 1}),
        ],
        [
            *_chain(),
            ("src", "spectra", "val.p.folds", "spectra"),
            ("pls", "model", "val.p", "model"),
            ("val.p.folds", "folds", "val.p", "folds"),
        ],
    )


def test_permutation_equals_permutation() -> None:
    got, want = _run(_node([PERM])), _run(_permutation_pipeline())
    _same_results(_results(got), _results(want, "val.p"))
    for name in ("correlations", "scores_train", "scores_cv", "seed"):
        _same(_results(got).details[name], _results(want, "val.p").details[name])


def test_classification_and_a_group_split_on_worker_processes(tmp_path: Path) -> None:
    chain: list[Node] = [CHAIN[0], ("pls", "model.plsda", {"n_components": 3})]
    data = _data(groups=True, classes=True)
    with ProcessExecutor(2, tmp_path / "spill") as pool:
        run = _run(_node([K5, HELD], chain), data, executor=pool)
    results = _results(run)
    assert "auc_cv" in results.metrics
    assert {"error_rate"} == set(_entry(results, "a")["fold_errors"][0]) - {"fold", "repeat", "n"}
    of_row = dict(zip(data.row_index.tolist(), cast(Any, data.group_ids), strict=True))
    held = {of_row[r] for r in _entry(results, "ts")["predictions"]["row_index"]}
    trained = {of_row[r] for r in _entry(results, "a")["predictions"]["row_index"]}
    assert not held & trained  # rule 8 at the test set


# ---- Rules --------------------------------------------------------------------------


def test_with_a_test_set_every_other_test_sees_only_its_training_rows() -> None:
    """Rule 4: changing the test rows changes the test set's numbers and no other."""
    data = _data()
    results = _results(run := _run(_node([K5, NESTED, PERM, HELD]), data))
    held = set(_entry(results, "ts")["predictions"]["row_index"])
    rest = set(data.row_index.tolist()) - held
    assert len(held) == 15
    for test in ("a", "n"):
        assert set(_entry(results, test)["predictions"]["row_index"]) == rest
    fitted = cast(State, run.output("val", "model")).fitted_rows
    assert fitted is not None
    assert set(fitted.row_index.tolist()) == rest

    is_held = np.isin(data.row_index, list(held))
    assert data.y is not None
    X, y = data.X.copy(), data.y.copy()
    X[is_held] *= 3.0
    y[is_held] += 50.0
    other = _results(_run(_node([K5, NESTED, PERM, HELD]), replace(data, X=X, y=y)))
    for test in ("a", "n", "p"):
        _same(_entry(other, test)["metrics"], _entry(results, test)["metrics"])
    assert _entry(other, "ts")["metrics"]["rmsep"] > 2 * _entry(results, "ts")["metrics"]["rmsep"]


def test_reordering_tests_changes_no_number_and_nesting_does() -> None:
    """Rule 7."""
    tests = [K5, NESTED, HELD, PERM]
    first = _results(_run(_node(tests)))
    turned = _results(_run(_node(tests[::-1])))
    assert turned.kind == "permutation"  # the first test is the one shown
    assert first.kind == "cv"
    for test in ("a", "n", "ts", "p"):
        a, b = _entry(first, test), _entry(turned, test)
        assert json.dumps(a["metrics"]) == json.dumps(b["metrics"])  # bit for bit
        assert a["predictions"] == b["predictions"]
    plain = _results(_run(_node([K5])))
    nested = _results(_run(_node([{**K5, "inner": INNER}])))
    assert plain.metrics["rmsecv"] != nested.metrics["rmsecv"]


def test_replicates_stay_together_outside_and_inside() -> None:
    """Rule 8: a kfold test on data with replicates splits whole replicates at both levels."""
    data = _data(groups=True)
    seen: list[FoldSet] = []
    plain = ValidationFolds.apply

    def spy(self: ValidationFolds, *args: Any, **kwargs: Any) -> FoldSet:
        seen.append(plain(self, *args, **kwargs))
        return seen[-1]

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(ValidationFolds, "apply", spy)
        _run(_node([NESTED]), data)
    of_row = dict(zip(data.row_index.tolist(), cast(Any, data.group_ids), strict=True))
    assert sorted(f.n_samples for f in seen) == [40] * 5 + [50, 50]  # inner, outer, final
    for folds in seen:
        assert folds.groups_respected
        for f in folds.folds:
            assert not {of_row[r] for r in f.train.tolist()} & {
                of_row[r] for r in f.validation.tolist()
            }


def test_a_test_set_cannot_choose() -> None:
    """Rule 3: an open LV count and no inner test is an error, not a silent score."""
    run = _run(_node([{k: v for k, v in HELD.items() if k != "inner"}]))
    assert run.status == "failed"
    error = cast(VibeChemError, run.errors["val:run"])
    assert error.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert error.params["requirement"] == "validated_n_components"


def test_fitted_steps_are_refitted_in_each_fold() -> None:
    """Rule 5, against a direct loop: autoscale and PLS fitted on the fold's training rows."""
    data = _data()
    results = _results(_run(_node([K5])))
    n_lv = int(results.metrics["n_lv"])
    table = cast(Mapping[str, Any], results.predictions)
    assert data.y is not None
    for fold in range(5):
        held = table["row_index"][table["fold"] == fold]
        train = data.rows(np.setdiff1d(data.row_index, held))
        scaler = Autoscale()
        params: Any = Autoscale.params_type()
        scale = scaler.fit(train, params)
        scaled: Any = scaler.apply(train, params, scale)
        test: Any = scaler.apply(data.rows(held), params, scale)
        fixed = PLSParams(n_components=n_lv)
        want = PLS().apply(test, fixed, PLS().fit(scaled, fixed))
        np.testing.assert_allclose(
            table["y_pred_octane"][table["fold"] == fold], want["y_pred_octane"], rtol=TOL
        )


def test_static_leakage_and_fold_source_rules() -> None:
    sources: list[Node] = [("src", "data.dataset", {})]
    val: Node = ("val", "validate.validation", {"tests": [K5]})
    # a step fitted on all rows before the averaging that makes the rows of the folds
    leak = _doc(
        [*sources, ("denoise", "preprocess.pca_denoise", {}), ("avg", "data.average", {}), ("pls", "model.pls", PLS_), val],
        [
            ("src", "spectra", "denoise", "spectra"),
            ("denoise", "spectra", "avg", "spectra"),
            ("avg", "spectra", "pls", "spectra"),
            ("pls", "model", "val", "model"),
        ],
    )  # fmt: skip
    issues = compile_pipeline(leak, REGISTRY).issues
    assert [(i.code, i.node_id) for i in issues] == [(PIPELINE_LEAKAGE, "denoise")]
    # two models on different rows cannot share folds
    split = _doc(
        [*sources, ("sp", "split.random", {}), ("m1", "model.pls", PLS_), ("m2", "model.pls", PLS_), val],
        [
            ("src", "spectra", "m1", "spectra"),
            ("src", "spectra", "sp", "spectra"),
            ("sp", "train", "m2", "spectra"),
            ("m1", "model", "val", "model"),
            ("m2", "model", "val", "model"),
        ],
    )  # fmt: skip
    issues = compile_pipeline(split, REGISTRY).issues
    assert [(i.code, i.node_id) for i in issues] == [(PIPELINE_FOLDS_SOURCE_MISMATCH, "val")]


# ---- Several models -----------------------------------------------------------------


def _models(tests: Any, models: list[Node], pre: list[Node] | None = None) -> dict[str, Any]:
    """Every model behind its own step of ``pre`` (or on the data), all into one node."""
    steps = pre or []
    nodes: list[Node] = [("src", "data.dataset", {}), *steps, *models]
    wires: list[Wire] = [("src", "spectra", s[0], "spectra") for s in steps]
    feed = {s[0].removesuffix("_step"): s[0] for s in steps}
    wires += [(feed.get(m[0], "src"), "spectra", m[0], "spectra") for m in models]
    wires += [(m[0], "model", "val", "model") for m in models]
    return _doc([*nodes, ("val", "validate.validation", {"tests": tests})], wires)


def test_models_share_the_same_folds_and_match_their_own_runs() -> None:
    pls: Node = ("pls", "model.pls", PLS_)
    pcr: Node = ("pcr", "model.pcr", {"n_components": 6})
    step: Node = ("pcr_step", "preprocess.snv", {})
    results = _results(_run(_models([K5, NESTED], [pls, pcr], [step])))
    assert [m["node_id"] for m in results.details["models"]] == ["pls", "pcr"]
    for test in ("a", "n"):
        one, two = (_entry(results, test, m)["predictions"] for m in (0, 1))
        for name in ("row_index", "sample_id", "fold", "repeat", "y_true_octane"):
            assert one[name] == two[name]
        assert one["y_pred_octane"] != two["y_pred_octane"]
    for i, model in enumerate((pls, pcr)):
        alone = _results(_run(_models([K5, NESTED], [model], [step] if model is pcr else None)))
        for test in ("a", "n"):
            _same(_entry(results, test, i)["metrics"], _entry(alone, test)["metrics"])
    _same(results.metrics, _entry(results, "a", 0)["metrics"])

    # ready for validate.compare: the residuals pair up sample by sample
    tables = [
        Results("cv", {}, predictions={k: np.array(v) for k, v in _entry(results, "a", m)["predictions"].items()})
        for m in (0, 1)
    ]  # fmt: skip
    compared = ModelComparison().apply(tables, ModelComparisonParams(n_perm=99))
    assert compared["table"]["voet_p_value"].shape == (1,)


def test_a_failing_model_does_not_stop_its_siblings() -> None:
    good: Node = ("good", "model.pls", PLS_)
    bad: Node = ("bad", "model.pls", {"n_components": 500, "n_components_mode": "fixed"})
    # n = 45 rows is enough outside the folds, not for 40 components in each of them
    late: Node = ("late", "model.pls", {"n_components": 45, "n_components_mode": "fixed"})
    want = _results(_run(_models([K5], [good])))

    run = _run(_models([K5], [bad, good]))  # fails already on all rows
    results = _results(run)
    assert run.status == "failed"  # the node of the bad model has its error
    assert set(run.errors) == {"bad:fit"}
    failed = results.details["models"][0]
    assert (failed["status"], failed["error"]["code"]) == ("failed", "BLOCK_PARAM_INVALID")
    _same_results(results, want)

    run = _run(_models([K5], [late, good]))  # fails only inside the folds
    results = _results(run)
    assert run.status == "succeeded"
    assert results.details["models"][0]["error"]["code"] == "BLOCK_PARAM_INVALID"
    assert results.details["shown"]["node_id"] == "good"
    _same_results(results, want)

    run = _run(_models([K5], [late]))
    assert run.status == "failed"
    assert cast(VibeChemError, run.errors["val:run"]).code == "BLOCK_PARAM_INVALID"


@pytest.mark.parametrize("block", ["explore.pca", "explore.kmeans"])
def test_an_unsupervised_model_is_refused(block: str) -> None:
    run = _run(_models([K5], [("un", block, {})]))
    assert run.status == "failed"
    error = cast(VibeChemError, run.errors["val:run"])
    assert error.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert error.params == {"port_id": "model", "requirement": "predictive_model"}


def test_a_bad_spec_is_a_node_error() -> None:
    for tests in ([{"id": "a", "type": "nope"}], [{"id": "t", "type": "test_set", "params": {"split": {"block_id": "model.pls"}}, "inner": INNER}]):  # fmt: skip
        run = _run(_node(tests))
        assert run.status == "failed"
        error = run.errors["val:run"]
        assert isinstance(error, ParamError)
        assert error.params["param_id"] == "tests"


# ---- Around the node ----------------------------------------------------------------


def _with_external_test(tests: Any) -> dict[str, Any]:
    nodes: list[Node] = [
        ("src", "data.dataset", {}),
        ("sp", "split.random", {"test_fraction": 0.2}),
        *CHAIN,
        ("val", "validate.validation", {"tests": tests}),
        ("ext", "validate.test_set", {}),
    ]
    return _doc(
        nodes,
        [
            ("src", "spectra", "sp", "spectra"),
            *_chain(("sp", "train")),
            ("pls", "model", "val", "model"),
            ("val", "model", "ext", "model"),
            ("sp", "test", "ext", "spectra"),
        ],
    )


def test_an_external_test_set_behind_the_node() -> None:
    run = _run(_with_external_test([K5]))
    assert run.status == "succeeded", dict(run.errors)
    old = _with_external_test([K5])
    old["nodes"][4] = {"node_id": "val", "block_id": "validate.cv", "params": {}}
    old["nodes"].append(
        {"node_id": "f", "block_id": "validate.contiguous_blocks", "params": {"k": 5}}
    )
    old["edges"] += _doc([], [("sp", "train", "f", "spectra"), ("f", "folds", "val", "folds")])["edges"]  # fmt: skip
    new = _with_external_test([{"id": "a", "type": "contiguous", "params": {"k": 5}}])
    _same_results(_results(_run(new), "ext"), _results(_run(old), "ext"))


def test_an_external_test_set_refuses_steps_fitted_on_other_rows() -> None:
    """With a test_set in the node its model was fitted behind other scaling than the graph's."""
    run = _run(_with_external_test([K5, HELD]))
    assert run.status == "failed"
    assert cast(VibeChemError, run.errors["ext:run"]).code == "PIPELINE_TEST_BRANCH_MISMATCH"


def test_text_and_list_specs_are_the_same_node() -> None:
    a, b = _results(_run(_node([K5]))), _results(_run(_node(json.dumps([K5]))))
    assert a.metrics == b.metrics


def test_cache_serves_the_node_and_follows_its_tests(tmp_path: Path) -> None:
    cache = ResultCache(tmp_path / "cache", 1 << 28)
    keys = {"src": {"spectra": KEY}}

    def run(tests: Any, seed: int = 11) -> PipelineRun:
        return _run(_node(tests), seed=seed, cache=cache, source_keys=keys)

    first, again = run([K5, HELD]), run([K5, HELD])
    assert "val:run" not in first.cached
    assert "val:run" in again.cached
    _same_results(_results(again), _results(first))
    texts = [json.dumps(_results(r).details["models"], sort_keys=True) for r in (again, first)]
    assert texts[0] == texts[1]  # as text: a NaN does not equal itself
    assert "val:run" not in run([K5]).cached
    assert "val:run" not in run([K5, HELD], seed=12).cached  # other shuffles


def test_a_recorded_failure_is_stored_but_never_served(tmp_path: Path) -> None:
    late: Node = ("late", "model.pls", {"n_components": 45, "n_components_mode": "fixed"})
    doc = _models([K5], [late, ("good", "model.pls", PLS_)])
    options: dict[str, Any] = {
        "cache": ResultCache(tmp_path / "cache", 1 << 28),
        "source_keys": {"src": {"spectra": KEY}},
    }
    first, again = _run(doc, **options), _run(doc, **options)
    assert "good:fit" in again.cached
    assert "val:run" not in again.cached
    assert first.keys["val:run"] == again.keys["val:run"]
    assert options["cache"].get(first.keys["val:run"]["results"]) is not None


def test_events_and_cancel() -> None:
    events: list[tuple[str, dict[str, object]]] = []

    def record(kind: str, data: dict[str, object]) -> None:
        events.append((kind, data))

    run = _run(_node([K5, PERM]), emit=record)
    assert run.status == "succeeded"
    states = [d["state"] for k, d in events if k == "node.state" and d["node_id"] == "val"]
    assert states == ["queued", "running", "done"]
    assert {d["node_id"] for k, d in events if k == "node.state"} == {"src", "scale", "pls", "val"}
    progress = [d for k, d in events if k == "run.progress"]
    assert progress[-1]["done_tasks"] == progress[-1]["total_tasks"]

    cancel = threading.Event()

    def stop(kind: str, data: dict[str, object]) -> None:
        if kind == "node.state" and data == {"node_id": "val", "state": "running"}:
            cancel.set()

    run = _run(_node([K5, PERM]), emit=stop, cancel=cancel)
    assert run.status == "cancelled"
    assert "val:run" not in run.outputs


# --- R139: warnings of folds and candidates ---------------------------------------------------


class _WarnRows(Block):
    """Passes spectra through; warns with the number of rows it saw, so only a fold can raise
    the warning of a fold."""

    block_id = "preprocess.warn_rows"
    version = "1.0.0"
    icon = "glyph-dummy"
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)

    def apply(self, *, spectra: SpectralDataset, params: Any) -> SpectralDataset:  # noqa: ARG002
        warnings.warn(VibeChemWarning("TEST_ROWS", {"n": spectra.n_samples}), stacklevel=2)
        return spectra


def _warned(run: PipelineRun, node_id: str) -> list[int]:
    return [
        cast(int, w.params["n"])
        for w in run.outputs[f"{node_id}:run"].warnings
        if isinstance(w, VibeChemWarning) and w.code == "TEST_ROWS"
    ]


_SPACE: dict[str, Any] = {
    "search_space": [[None, {"block_id": "preprocess.warn_rows", "params": {}}]]
}
_INNER_K5: dict[str, Any] = {"inner_folds": {"block_id": "validate.kfold", "params": {"k": 5}}}


@pytest.mark.parametrize(
    ("block_id", "params", "rows"),
    [
        # 50 rows in 5 folds: 40 to fit on and 10 to predict
        ("validate.cv", {}, {40, 10}),
        ("validate.permutation", {"n_permutations": 9}, {40, 10}),
        # the candidate's fit on all rows too
        ("validate.grid_search", _SPACE, {50, 40, 10}),
        # inner folds of the 40 rows: 32 and 8
        ("validate.nested_cv", {**_SPACE, **_INNER_K5}, {40, 32, 8}),
        ("validate.validation", {"tests": [K5]}, {40, 10}),
        # the test set holds 15 rows back: the refit on 35, their inner folds 28 and 7
        ("validate.validation", {"tests": [HELD]}, {35, 28, 7}),
    ],
    ids=["cv", "permutation", "grid_search", "nested_cv", "validation", "validation-test_set"],
)
def test_warnings_of_folds_and_candidates_reach_the_node_and_survive_the_cache(
    block_id: str, params: dict[str, Any], rows: set[int], tmp_path: Path
) -> None:
    registry = _registry()
    registry.register(_WarnRows)
    searches = "search_space" in params
    nodes: list[Node] = [
        ("src", "data.dataset", {"dataset_id": "d"}),
        *([] if searches else [("pre", "preprocess.warn_rows", {})]),
        ("pls", "model.pls", FIXED),
        ("val", block_id, params),
    ]
    first = "pls" if searches else "pre"
    wires: list[Wire] = [("src", "spectra", first, "spectra"), ("pls", "model", "val", "model")]
    if not searches:
        wires.append(("pre", "spectra", "pls", "spectra"))
    if block_id != "validate.validation":
        nodes.append(("folds", "validate.kfold", {"k": 5}))
        wires += [("src", "spectra", "folds", "spectra"), ("folds", "folds", "val", "folds")]
    doc = _doc(nodes, wires)
    cache = ResultCache(tmp_path / "cache", 1 << 28)

    def run() -> PipelineRun:
        compiled = compile_pipeline(doc, registry)
        assert not [i for i in compiled.issues if i.severity == "error"], compiled.issues
        done = run_pipeline(
            compiled, doc, registry, {"src": {"spectra": _data()}}, ThreadExecutor(),
            root_seed=11, cache=cache, source_keys={"src": {"spectra": KEY}},
        )  # fmt: skip
        assert done.status == "succeeded", dict(done.errors)
        return done

    fresh, again = run(), run()
    assert rows <= set(_warned(fresh, "val"))
    assert len(_warned(fresh, "val")) == len(set(_warned(fresh, "val")))  # each once
    assert "val:run" not in fresh.cached
    assert "val:run" in again.cached
    assert _warned(again, "val") == _warned(fresh, "val")


def test_a_search_lists_a_bounded_number_of_warnings_of_one_code(
    caplog: pytest.LogCaptureFixture,
) -> None:
    many = [VibeChemWarning("TEST_ROWS", {"n": n}) for n in range(30)]
    other = VibeChemWarning("TEST_OTHER")
    kept = runners_module._capped([*many, other, *many], "val")  # pyright: ignore[reportPrivateUsage]
    assert kept == (*many[:20], other)
    assert "val: 10 more TEST_ROWS warnings not listed" in caplog.text
