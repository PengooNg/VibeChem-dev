# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/runners/test_runners.py
"""``vibechem_engine.runners``: the CV runner (T2.10a "Done when", METHODS.md#cv) and the
grid search (T2.10c "Done when", METHODS.md#grid-search).

Gasoline rows 1-50 with ``row_index`` offset from the positions and reversed (R40): fold
rows are taken by ``row_index`` only, so a position-based selection would pick other rows.
"""

from __future__ import annotations

import json
import pickle
import threading
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from typing import Any, ClassVar, cast

import numpy as np
import pytest
from numpy.typing import NDArray
from sklearn.cross_decomposition import PLSRegression  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]
from sklearn.decomposition import PCA  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]
from sklearn.linear_model import LinearRegression  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]
from sklearn.pipeline import make_pipeline  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]
from threadpoolctl import threadpool_limits  # pyright: ignore[reportMissingTypeStubs]

from vibechem_core.block import Block, State, port
from vibechem_core.blocks.model.elastic_net import ElasticNet
from vibechem_core.blocks.model.lasso import BLOCK_SOLVER_NOT_CONVERGED, Lasso
from vibechem_core.blocks.model.mlr import MLR
from vibechem_core.blocks.model.pcr import PCR
from vibechem_core.blocks.model.pls import PLS
from vibechem_core.blocks.model.ridge import Ridge
from vibechem_core.blocks.preprocess.cut import Cut
from vibechem_core.blocks.preprocess.scaling import Autoscale
from vibechem_core.blocks.preprocess.snv import SNV
from vibechem_core.blocks.validate import grid_search
from vibechem_core.blocks.validate.cv import CrossValidation
from vibechem_core.blocks.validate.folds import ContiguousBlocks, KFold, LeaveOneOut
from vibechem_core.blocks.validate.grid_search import GridSearch
from vibechem_core.data import Axis, FoldSet, Results, SpectralDataset
from vibechem_core.errors import ParamError, VibeChemWarning
from vibechem_core.reference_datasets import load_expected, load_reference_dataset
from vibechem_core.registry import Registry
from vibechem_core.testing import assert_reference
from vibechem_engine import runners
from vibechem_engine.api.records import cut
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.executor import MappedArray, ProcessExecutor
from vibechem_engine.runners import PipelineRun, run_pipeline
from vibechem_engine.scheduler import run_jobs

SOURCE = "Mevik & Wehrens 2007, testdata/expected/gasoline_nir_pls.json"


class Source(Block):
    """A data node; the test supplies its output."""

    block_id = "test.source"
    version = "1.0.0"
    icon = "glyph-dummy"
    fitted = False
    inputs = ()
    outputs = (port("spectra", "Spectra"),)

    def apply(self, **kwargs: Any) -> Any:  # noqa: ARG002
        return None


REGISTRY = Registry()
for _block in (Source, SNV, Autoscale, PLS, ContiguousBlocks, KFold, LeaveOneOut, CrossValidation):
    REGISTRY.register(_block)


class ThreadExecutor:
    def __init__(self, workers: int = 2) -> None:
        self._pool = ThreadPoolExecutor(workers)
        self._lock = threading.Lock()

    @property
    def max_workers(self) -> int:
        return 2

    def submit[R](self, fn: Callable[..., R], /, *args: object) -> Future[R]:
        return self._pool.submit(fn, *args)

    def restart(self) -> None:
        pass

    def share(self, array: NDArray[np.generic], *, min_bytes: int = 0) -> NDArray[np.generic]:  # noqa: ARG002
        return array  # same process: nothing to save

    def release(self, shared: MappedArray) -> None:
        pass

    def shutdown(self) -> None:
        self._pool.shutdown()


@pytest.fixture(scope="module")
def gasoline() -> SpectralDataset:
    data = load_reference_dataset("gasoline_nir")
    return SpectralDataset(
        data.spectra[:50],
        Axis(data.axis, "nm"),
        signal_unit="absorbance",
        sample_ids=[str(s) for s in data.sample_ids[:50]],
        row_index=np.arange(50)[::-1] + 1000,
        source_id="gasoline_nir",
        y=data.target.astype(np.float64)[:50, None],
        y_columns=["octane"],
        y_units=["octane number"],
    )


def pipeline(folds_block: str, folds_params: dict[str, Any], pre: str | None) -> dict[str, Any]:
    nodes: list[dict[str, Any]] = [
        {"node_id": "src", "block_id": "test.source", "params": {}},
        {"node_id": "folds", "block_id": folds_block, "params": folds_params},
        {"node_id": "pls", "block_id": "model.pls", "params": {"n_components": 10}},
        {"node_id": "cv", "block_id": "validate.cv", "params": {}},
    ]
    edges: list[tuple[str, str, str, str]] = [("src", "spectra", "folds", "spectra"), ("pls", "model", "cv", "model"),
             ("folds", "folds", "cv", "folds")]  # fmt: skip
    if pre:
        nodes.append({"node_id": "pre", "block_id": pre, "params": {}})
        edges += [("src", "spectra", "pre", "spectra"), ("pre", "spectra", "pls", "spectra")]
    else:
        edges.append(("src", "spectra", "pls", "spectra"))
    return {
        "nodes": nodes,
        "edges": [
            {"edge_id": f"eg_{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
            for i, (a, ap, b, bp) in enumerate(edges)
        ],
    }


def run(doc: dict[str, Any], data: SpectralDataset, executor: Any) -> PipelineRun:
    compiled = compile_pipeline(doc, REGISTRY)
    return run_pipeline(compiled, doc, REGISTRY, {"src": {"spectra": data}}, executor, root_seed=7)


def results(out: PipelineRun) -> Results:
    assert out.status == "succeeded", out.errors
    return cast(Results, out.output("cv", "results"))


def test_loo_rmsecv_matches_the_published_gasoline_values(gasoline: SpectralDataset) -> None:
    out = results(run(pipeline("validate.loo", {}, pre=None), gasoline, ThreadExecutor()))
    expected = load_expected("gasoline_nir_pls")
    for a in range(1, 11):
        assert_reference(method="CV runner RMSECV (LOO, pooled)", dataset=f"gasoline_nir rows 1-50, {a} LV",
                         actual=out.details["rmsecv"][a], expected=expected["values"]["rmsep_cv"][a],
                         rtol=expected["tolerance"]["rtol"], atol=0.0, source=SOURCE)  # fmt: skip


type Scaler = Callable[[NDArray[np.float64]], tuple[NDArray[np.float64], NDArray[np.float64]]]


def snv(X: NDArray[np.float64]) -> NDArray[np.float64]:
    return (X - X.mean(axis=1, keepdims=True)) / X.std(axis=1, ddof=1, keepdims=True)


def sklearn_curve(
    data: SpectralDataset, folds: FoldSet, scaling_rows: str | None = None
) -> NDArray[np.float64]:
    """Hand-written scikit-learn CV, rows mapped to positions independently. ``scaling_rows``
    None: SNV; ``train``: autoscaling fitted on the fold's training rows; ``all``: on all rows."""
    y = cast(NDArray[np.float64], data.y)[:, 0]
    position = {r: i for i, r in enumerate(data.row_index.tolist())}
    sse = np.zeros(10)
    for f in folds.folds:
        tr = [position[r] for r in f.train.tolist()]
        va = [position[r] for r in f.validation.tolist()]
        if scaling_rows is None:
            x = snv(data.X)
        else:
            ref = data.X[tr] if scaling_rows == "train" else data.X
            x = (data.X - ref.mean(axis=0)) / ref.std(axis=0, ddof=1)
        for a in range(1, 11):
            pls: Any = PLSRegression(n_components=a, scale=False)
            pls.fit(x[tr], y[tr])
            pred: NDArray[np.float64] = pls.predict(x[va]).ravel()
            sse[a - 1] += float(((pred - y[va]) ** 2).sum())
    return np.sqrt(sse / y.size)


def test_five_fold_curve_matches_hand_written_scikit_learn_cv(gasoline: SpectralDataset) -> None:
    out = run(
        pipeline("validate.contiguous_blocks", {"k": 5}, pre="preprocess.snv"),
        gasoline,
        ThreadExecutor(),
    )
    folds = cast(FoldSet, out.output("folds", "folds"))
    got = results(out)
    np.testing.assert_allclose(got.details["rmsecv"][1:], sklearn_curve(gasoline, folds), rtol=1e-10, atol=1e-12)  # fmt: skip
    rows = cast(NDArray[np.int64], cast(Any, got.predictions)["row_index"])
    assert sorted(rows.tolist()) == sorted(gasoline.row_index.tolist())  # one OOF row each
    model = cast(State, out.output("cv", "model"))  # the full-data model at the chosen LV
    assert model.values["n_components"] == got.metrics["n_lv"]


def test_fitted_preprocessing_is_refitted_on_each_fold(gasoline: SpectralDataset) -> None:
    doc = pipeline("validate.contiguous_blocks", {"k": 5}, pre="preprocess.autoscale")
    out = run(doc, gasoline, ThreadExecutor())
    folds = cast(FoldSet, out.output("folds", "folds"))
    curve = np.array(results(out).details["rmsecv"][1:])
    np.testing.assert_allclose(curve, sklearn_curve(gasoline, folds, "train"), rtol=1e-10, atol=1e-12)  # fmt: skip
    leaky = sklearn_curve(gasoline, folds, "all")  # scaling fitted on the validation rows too
    assert np.abs(curve - leaky).max() > 1e-6


def test_process_pool_gives_the_same_curve(gasoline: SpectralDataset, tmp_path: Path) -> None:
    doc = pipeline("validate.contiguous_blocks", {"k": 5}, pre="preprocess.snv")
    with ProcessExecutor(2, tmp_path) as executor:
        pooled = results(run(doc, gasoline, executor))
    with threadpool_limits(limits=1, user_api="blas"):  # as in the workers
        threaded = results(run(doc, gasoline, ThreadExecutor()))
    assert pooled.details["rmsecv"] == threaded.details["rmsecv"]


class SizedExecutor(ProcessExecutor):
    """Records the pickled size of every job sent, by task function."""

    sent: ClassVar[list[tuple[str, int]]] = []

    def submit[R](self, fn: Callable[..., R], /, *args: object) -> Future[R]:
        self.sent.append((getattr(fn, "__name__", ""), len(pickle.dumps(args))))
        return super().submit(fn, *args)


def test_fold_jobs_send_a_few_kb_and_leave_no_spill_files(
    gasoline: SpectralDataset, tmp_path: Path
) -> None:
    doc = pipeline("validate.contiguous_blocks", {"k": 5}, pre="preprocess.snv")
    SizedExecutor.sent.clear()
    with SizedExecutor(2, tmp_path) as executor:
        out = run(doc, gasoline, executor)
        assert out.status == "succeeded", out.errors
        assert list(tmp_path.iterdir()) == []  # released when the run returned (R57 b)
    folds = [n for f, n in SizedExecutor.sent if f == "execute_fold"]
    assert len(folds) == 5  # one job per fold
    assert max(folds) < 4_000, folds  # the dataset (160 kB) travels as file paths
    assert gasoline.X.nbytes > 100_000


def test_compile_errors_are_refused(gasoline: SpectralDataset) -> None:
    doc = pipeline("validate.loo", {}, pre=None)
    doc["edges"] = [e for e in doc["edges"] if e["to_port"] != "folds"]
    compiled = compile_pipeline(doc, REGISTRY)
    with pytest.raises(ValueError, match="pipeline has errors"):
        run_pipeline(
            compiled, doc, REGISTRY, {"src": {"spectra": gasoline}}, ThreadExecutor(), root_seed=1
        )


# ---- Grid search (T2.10c) ---------------------------------------------------------


class Boom(Block):
    """A chain step that fails, to check that a branch error reaches the search node."""

    block_id = "test.boom"
    version = "1.0.0"
    icon = "glyph-dummy"
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)

    def apply(self, **kwargs: Any) -> Any:  # noqa: ARG002
        raise RuntimeError("boom")


SEARCH_REGISTRY = Registry()
for _block in (Source, SNV, Autoscale, PLS, ContiguousBlocks, CrossValidation, GridSearch, Boom):
    SEARCH_REGISTRY.register(_block)

SNV_: dict[str, Any] = {"block_id": "preprocess.snv", "params": {}}
AUTO: dict[str, Any] = {"block_id": "preprocess.autoscale", "params": {}}


def search_doc(validation: str, params: dict[str, Any], chain: list[str]) -> dict[str, Any]:
    """src -> folds; src -> chain -> pls -> <validation>; folds -> <validation>."""
    nodes: list[dict[str, Any]] = [
        {"node_id": "src", "block_id": "test.source", "params": {}},
        {"node_id": "folds", "block_id": "validate.contiguous_blocks", "params": {"k": 5}},
        {"node_id": "pls", "block_id": "model.pls", "params": {"n_components": 8}},
        {"node_id": "val", "block_id": validation, "params": params},
    ]
    edges = [("src", "spectra", "folds", "spectra"), ("pls", "model", "val", "model"),
             ("folds", "folds", "val", "folds")]  # fmt: skip
    prev = "src"
    for i, block_id in enumerate(chain):
        nodes.append({"node_id": f"p{i}", "block_id": block_id, "params": {}})
        edges.append((prev, "spectra", f"p{i}", "spectra"))
        prev = f"p{i}"
    edges.append((prev, "spectra", "pls", "spectra"))
    return {
        "nodes": nodes,
        "edges": [
            {"edge_id": f"e{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
            for i, (a, ap, b, bp) in enumerate(edges)
        ],
    }


def run_search(pipeline: dict[str, Any], data: SpectralDataset) -> PipelineRun:
    compiled = compile_pipeline(pipeline, SEARCH_REGISTRY)
    return run_pipeline(
        compiled,
        pipeline,
        SEARCH_REGISTRY,
        {"src": {"spectra": data}},
        ThreadExecutor(),
        root_seed=3,
    )


def test_each_candidate_equals_a_separate_cv_run_of_its_chain(gasoline: SpectralDataset) -> None:
    params: dict[str, Any] = {
        "lv_rule": "one_se",
        "search_space": [[None, SNV_, SNV_], [None, AUTO]],
    }
    out = run_search(search_doc("validate.grid_search", params, []), gasoline)
    assert out.status == "succeeded", out.errors
    search = cast(Results, out.output("val", "results"))
    assert search.kind == "search"
    table = cast(dict[str, Any], search.candidates)
    chains = [[], ["preprocess.autoscale"], ["preprocess.snv"], ["preprocess.snv", "preprocess.autoscale"]]  # fmt: skip
    assert [[s["block_id"] for s in json.loads(c)] for c in table["chain"]] == chains
    criterion: list[float] = []
    for i, chain in enumerate(chains):
        alone = run_search(search_doc("validate.cv", {"lv_rule": "one_se"}, chain), gasoline)
        assert alone.status == "succeeded", alone.errors
        cv = cast(Results, alone.output("val", "results"))
        branch = cast(Results, out.output(f"val.c{i}", "results"))
        assert json.dumps(branch.details) == json.dumps(cv.details)  # NaN-safe equality
        for name, value in cv.metrics.items():
            assert table[name][i] == value, (chain, name)
        assert_reference(method="Grid search candidate RMSECV", dataset=f"gasoline_nir rows 1-50, 5-fold, chain {chain}",
                         actual=float(table["rmsecv"][i]), expected=cv.metrics["rmsecv"], rtol=1e-10, atol=1e-12,
                         source="separate validate.cv run of the same chain")  # fmt: skip
        criterion.append(cv.details["rmsecv"][int(cv.metrics["n_lv"])])
    best = int(np.argmin(criterion))
    assert search.details["best"] == best
    assert table["rmsecv_at_n_lv"].tolist() == criterion


def test_unknown_block_id_is_a_node_error(gasoline: SpectralDataset) -> None:
    params: dict[str, Any] = {
        "search_space": [[None, {"block_id": "preprocess.nope", "params": {}}]]
    }
    out = run_search(search_doc("validate.grid_search", params, []), gasoline)
    assert out.status == "failed"
    err = out.errors["val:run"]
    assert isinstance(err, ParamError)
    assert err.params["reason"] == "unknown_block"
    assert err.params["value"] == "preprocess.nope"


def test_search_caps_are_checked_before_any_branch_is_built(gasoline: SpectralDataset) -> None:
    doc_ = search_doc("validate.grid_search", {"search_space": [[None, SNV_]]}, [])
    pls = next(n for n in doc_["nodes"] if n["node_id"] == "pls")
    pls["params"] = {"n_components": 1001}  # M > 1000
    out = run_search(doc_, gasoline)
    assert out.status == "failed"
    assert out.outputs == {}  # nothing ran
    err = out.errors["val:run"]
    assert isinstance(err, ParamError)
    assert dict(err.params) == {"param_id": "search_space", "reason": "too_many_lv",
                                "n_candidates": 2, "n_lv": 1001, "n_iterations": 2002, "limit": 1000}  # fmt: skip


def test_n_jobs_is_not_passed_to_the_branches(gasoline: SpectralDataset) -> None:
    params: dict[str, Any] = {"n_jobs": 2, "search_space": [[None]]}
    out = run_search(search_doc("validate.grid_search", params, []), gasoline)
    assert out.status == "succeeded", out.errors


def test_one_worker_above_the_serial_limit_is_refused(gasoline: SpectralDataset) -> None:
    doc_ = search_doc("validate.grid_search", {"n_jobs": 1, "search_space": [[None, SNV_]]}, [])
    pls = next(n for n in doc_["nodes"] if n["node_id"] == "pls")
    pls["params"] = {"n_components": 501}  # N * M = 2 * 501 > 1000
    out = run_search(doc_, gasoline)
    assert out.status == "failed"
    assert out.outputs == {}  # nothing ran
    err = out.errors["val:run"]
    assert isinstance(err, ParamError)
    assert dict(err.params) == {"param_id": "n_jobs", "reason": "serial_too_large",
                                "n_iterations": 1002, "workers": 1, "limit": 1000}  # fmt: skip


def record_cores(monkeypatch: pytest.MonkeyPatch) -> list[int | None]:
    """The ``cores`` budget of every ``run_jobs`` call of the runner, in call order."""
    seen: list[int | None] = []

    def spy(*args: Any, cores: int | None = None, **kwargs: Any) -> Any:
        seen.append(cores)
        return run_jobs(*args, cores=cores, **kwargs)

    monkeypatch.setattr(runners, "run_jobs", spy)
    return seen


def test_n_jobs_is_the_core_budget_of_the_branch_stages(
    gasoline: SpectralDataset, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen = record_cores(monkeypatch)
    out = run_search(search_doc("validate.grid_search", {"n_jobs": 1, "search_space": [[None]]}, []), gasoline)  # fmt: skip
    assert out.status == "succeeded", out.errors
    assert seen == [1, 1]  # stage 1 (fits) and stage 2 (fold tasks) hold branch tasks
    assert out.outputs["val:run"].warnings == ()  # 1 * 8 iterations: serial is fine
    seen.clear()
    plain = run_search(search_doc("validate.cv", {}, []), gasoline)
    assert plain.status == "succeeded", plain.errors
    assert seen == [None, None]  # no search: the executor's workers


def test_several_workers_above_the_serial_limit_warn(
    gasoline: SpectralDataset, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(grid_search, "MAX_SERIAL_ITERATIONS", 10)  # 2 * 8 = 16 > 10
    seen = record_cores(monkeypatch)
    params: dict[str, Any] = {"n_jobs": 64, "search_space": [[None, SNV_]]}
    out = run_search(search_doc("validate.grid_search", params, []), gasoline)
    assert out.status == "succeeded", out.errors
    assert set(seen) == {2}  # min(64, executor's 2 workers)
    found = [w for w in out.outputs["val:run"].warnings if isinstance(w, VibeChemWarning)]
    assert [(w.code, dict(w.params)) for w in found if w.code == grid_search.VALIDATION_SEARCH_PARALLEL_ONLY] == [
        ("VALIDATION_SEARCH_PARALLEL_ONLY", {"n_iterations": 16, "workers": 2})
    ]  # fmt: skip


def test_a_failing_branch_is_reported_on_the_search_node(gasoline: SpectralDataset) -> None:
    params: dict[str, Any] = {"search_space": [[None, {"block_id": "test.boom", "params": {}}]]}
    out = run_search(search_doc("validate.grid_search", params, []), gasoline)
    assert out.status == "failed"
    assert isinstance(out.errors["val:run"], RuntimeError)
    assert any(t.startswith("val.c1.s0:") for t in out.errors)


def test_search_needs_validate_cv_in_the_registry(gasoline: SpectralDataset) -> None:
    registry = Registry()
    for block in (Source, PLS, ContiguousBlocks, GridSearch):
        registry.register(block)
    doc_ = search_doc("validate.grid_search", {"search_space": [[None]]}, [])
    with pytest.raises(ValueError, match=r"validate.cv"):
        run_pipeline(
            compile_pipeline(doc_, registry), doc_, registry,
            {"src": {"spectra": gasoline}}, ThreadExecutor(), root_seed=3,
        )  # fmt: skip


def kfold_rows(data: SpectralDataset, seed: int) -> list[list[int]]:
    params = {"k": 5, "shuffle": True, "seed": seed}
    folds = cast(FoldSet, run(pipeline("validate.kfold", params, None), data, ThreadExecutor()).output("folds", "folds"))  # fmt: skip
    return [f.validation.tolist() for f in folds.folds]


def test_fold_seed_parameter_changes_the_folds_in_an_engine_run(gasoline: SpectralDataset) -> None:
    # issue #93 (R68): the run's Generator used to replace the block's seed
    assert kfold_rows(gasoline, 0) == kfold_rows(gasoline, 0)
    assert kfold_rows(gasoline, 0) != kfold_rows(gasoline, 99)


def test_each_validation_node_gets_its_own_seed(gasoline: SpectralDataset) -> None:
    # R69 (a): two van der Voet CV nodes used to draw the same sign-flip stream
    doc = pipeline("validate.contiguous_blocks", {"k": 5}, pre=None)
    doc["nodes"][3]["params"] = {"lv_rule": "van_der_voet", "n_randomisations": 99}
    doc["nodes"].append({**doc["nodes"][3], "node_id": "cv2"})
    doc["edges"] += [
        {**e, "edge_id": f"{e['edge_id']}b", "to_node": "cv2"}
        for e in doc["edges"]
        if e["to_node"] == "cv"
    ]
    out = run(doc, gasoline, ThreadExecutor())
    assert out.status == "succeeded", out.errors
    first, second = (
        cast(Results, out.output(n, "results")).details["randomisation_seed"] for n in ("cv", "cv2")
    )
    assert first != second
    # R105 (b): without cv, cv2 keeps its seed (it used to follow its place in stage 3)
    alone = run(cut(doc, ["cv2"]), gasoline, ThreadExecutor())
    assert cast(Results, alone.output("cv2", "results")).details["randomisation_seed"] == second


def test_a_full_run_and_a_cut_run_draw_the_same_folds(gasoline: SpectralDataset) -> None:
    # R105 (b): run-from-block and the auto lane drop nodes; seeds used to follow the task list
    doc = pipeline("validate.kfold", {"k": 5, "shuffle": True}, pre="preprocess.snv")
    doc["nodes"].append(doc["nodes"].pop(1))  # the folds node after PLS and SNV in stage 1
    full = run(doc, gasoline, ThreadExecutor())
    from_block = run(cut(doc, ["folds"]), gasoline, ThreadExecutor())
    auto = run(cut(doc, ["folds", "pre"]), gasoline, ThreadExecutor())  # heavy PLS/CV dropped
    rows = [
        [f.validation.tolist() for f in cast(FoldSet, out.output("folds", "folds")).folds]
        for out in (full, from_block, auto)
    ]
    assert rows[0] == rows[1] == rows[2]


ANY_MODEL_REGISTRY = Registry()
for _block in (
    Source,
    SNV,
    Autoscale,
    Cut,
    PLS,
    PCR,
    MLR,
    Ridge,
    Lasso,
    ElasticNet,
    ContiguousBlocks,
    KFold,
    LeaveOneOut,
    CrossValidation,
    GridSearch,
):
    ANY_MODEL_REGISTRY.register(_block)


def model_pipeline(
    model_block: str,
    model_params: dict[str, Any],
    pre_block: str | None = None,
    pre_params: dict[str, Any] | None = None,
    *,
    validation_block: str = "validate.cv",
    validation_params: dict[str, Any] | None = None,
) -> dict[str, Any]:
    nodes: list[dict[str, Any]] = [
        {"node_id": "src", "block_id": "test.source", "params": {}},
        {"node_id": "folds", "block_id": "validate.contiguous_blocks", "params": {"k": 5}},
        {"node_id": "mdl", "block_id": model_block, "params": model_params},
        {"node_id": "cv", "block_id": validation_block, "params": validation_params or {}},
    ]
    edges: list[tuple[str, str, str, str]] = [
        ("src", "spectra", "folds", "spectra"),
        ("mdl", "model", "cv", "model"),
        ("folds", "folds", "cv", "folds"),
    ]
    if pre_block is not None:
        nodes.append({"node_id": "pre", "block_id": pre_block, "params": pre_params or {}})
        edges += [("src", "spectra", "pre", "spectra"), ("pre", "spectra", "mdl", "spectra")]
    else:
        edges.append(("src", "spectra", "mdl", "spectra"))
    return {
        "nodes": nodes,
        "edges": [
            {"edge_id": f"eg_{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
            for i, (a, ap, b, bp) in enumerate(edges)
        ],
    }


def run_model(doc: dict[str, Any], data: SpectralDataset) -> PipelineRun:
    compiled = compile_pipeline(doc, ANY_MODEL_REGISTRY)
    return run_pipeline(
        compiled, doc, ANY_MODEL_REGISTRY, {"src": {"spectra": data}}, ThreadExecutor(), root_seed=7
    )


def test_cv_runner_runs_with_pcr_and_matches_sklearn_kfold_loop(
    gasoline: SpectralDataset,
) -> None:
    out = run_model(model_pipeline("model.pcr", {"n_components": 10}), gasoline)
    got = results(out)
    assert got.details["lv"] == list(range(11))
    folds = cast(FoldSet, out.output("folds", "folds"))
    position = {r: i for i, r in enumerate(gasoline.row_index.tolist())}
    y = cast(NDArray[np.float64], gasoline.y)[:, 0]
    curve: list[float] = []
    for a in range(1, 11):
        sse = 0.0
        for f in folds.folds:
            tr = [position[r] for r in f.train.tolist()]
            va = [position[r] for r in f.validation.tolist()]
            model: Any = make_pipeline(PCA(n_components=a, svd_solver="full"), LinearRegression())
            pred = np.asarray(model.fit(gasoline.X[tr], y[tr]).predict(gasoline.X[va])).ravel()
            sse += float(((pred - y[va]) ** 2).sum())
        curve.append(np.sqrt(sse / y.size))
    np.testing.assert_allclose(got.details["rmsecv"][1:], curve, rtol=1e-10, atol=1e-12)  # T-lib
    n_lv = int(got.metrics["n_lv"])
    assert_reference(
        method="CV runner RMSECV (PCR)",
        dataset=f"gasoline_nir rows 1-50, 5-fold, {n_lv} PC",
        actual=got.details["rmsecv"][n_lv],
        expected=curve[n_lv - 1],
        rtol=1e-10,
        atol=1e-12,
        source="hand-written scikit-learn PCA(full) + LinearRegression KFold loop",
    )  # fmt: skip
    assert cast(State, out.output("cv", "model")).values["n_components"] == n_lv


def test_cv_runner_runs_with_mlr_and_matches_sklearn_kfold_loop(
    gasoline: SpectralDataset,
) -> None:
    doc = model_pipeline(
        "model.mlr",
        {},
        pre_block="preprocess.cut",
        pre_params={"ranges": [[900.0, 908.0]]},
    )
    out = run_model(doc, gasoline)
    got = results(out)
    assert got.details["lv"] == [0, 1]
    assert int(got.metrics["n_lv"]) == 1
    folds = cast(FoldSet, out.output("folds", "folds"))
    position = {r: i for i, r in enumerate(gasoline.row_index.tolist())}
    y = cast(NDArray[np.float64], gasoline.y)[:, 0]
    X = gasoline.X[:, :5]  # preprocess.cut 900-908 nm: 5 axis points
    sse = 0.0
    for f in folds.folds:
        tr = [position[r] for r in f.train.tolist()]
        va = [position[r] for r in f.validation.tolist()]
        model: Any = LinearRegression()
        model.fit(X[tr], y[tr])
        pred = np.asarray(model.predict(X[va])).ravel()
        sse += float(((pred - y[va]) ** 2).sum())
    expected = float(np.sqrt(sse / y.size))
    np.testing.assert_allclose(got.details["rmsecv"][1], expected, rtol=1e-10, atol=1e-12)  # T-lib
    np.testing.assert_allclose(got.metrics["rmsecv"], expected, rtol=1e-10, atol=1e-12)  # T-lib
    assert_reference(
        method="CV runner RMSECV (MLR)",
        dataset="gasoline_nir rows 1-50, 5-fold, 900-908 nm",
        actual=got.metrics["rmsecv"],
        expected=expected,
        rtol=1e-10,
        atol=1e-12,
        source="hand-written scikit-learn LinearRegression KFold loop",
    )  # fmt: skip


@pytest.mark.parametrize(("max_iter", "not_converged"), [(1, True), (10000, False)])
def test_grid_search_reports_non_convergence_of_a_candidate(
    gasoline: SpectralDataset, max_iter: int, not_converged: bool
) -> None:
    space = [[{"block_id": "model.lasso", "params": {"alpha": 0.01, "max_iter": max_iter}}]]
    doc = model_pipeline(
        "model.lasso",
        {"alpha": 0.01, "max_iter": max_iter},
        validation_block="validate.grid_search",
        validation_params={"search_space": space},
    )
    compiled = compile_pipeline(doc, ANY_MODEL_REGISTRY)
    out = run_pipeline(
        compiled,
        doc,
        ANY_MODEL_REGISTRY,
        {"src": {"spectra": gasoline}},
        ThreadExecutor(1),
        root_seed=7,
    )
    assert out.status == "succeeded", out.errors
    codes = [w.code for w in out.outputs["cv:run"].warnings if isinstance(w, VibeChemWarning)]
    assert (BLOCK_SOLVER_NOT_CONVERGED in codes) is not_converged


@pytest.mark.parametrize(
    ("model_block", "alphas", "l1_ratios"),
    [
        ("model.ridge", (0.01, 1.0), None),
        ("model.lasso", (0.01, 1.0), None),
        ("model.elastic_net", (0.01, 1.0), (0.2, 0.8)),
    ],
)
def test_grid_search_tunes_penalised_model_options(
    gasoline: SpectralDataset,
    model_block: str,
    alphas: tuple[float, ...],
    l1_ratios: tuple[float, ...] | None,
) -> None:
    space: list[list[dict[str, Any]]] = [
        [{"block_id": model_block, "params": {"alpha": alpha}} for alpha in alphas]
    ]
    if l1_ratios is not None:
        space.append([{"block_id": model_block, "params": {"l1_ratio": rho}} for rho in l1_ratios])
    doc = model_pipeline(
        model_block,
        {"alpha": alphas[0]},
        validation_block="validate.grid_search",
        validation_params={"search_space": space},
    )
    out = run_model(doc, gasoline)
    got = results(out)
    assert got.kind == "search"
    table = cast(dict[str, Any], got.candidates)
    combos: list[tuple[float, ...]] = (
        [(alpha,) for alpha in alphas]
        if l1_ratios is None
        else [(alpha, rho) for alpha in alphas for rho in l1_ratios]
    )
    chains = [json.loads(label) for label in table["chain"]]
    assert all(len(chain) == 1 and chain[0]["block_id"] == model_block for chain in chains)
    params_list = [chain[0]["params"] for chain in chains]
    assert len(params_list) == len(combos)
    for params, combo in zip(params_list, combos, strict=True):
        assert params["alpha"] == combo[0]
        if l1_ratios is not None:
            assert params["l1_ratio"] == combo[1]
    best = int(got.details["best"])
    assert best == int(np.argmin(table["rmsecv_at_n_lv"]))
    best_chain = json.loads(got.details["best_chain"])
    assert best_chain == chains[best]
    assert best_chain[0]["params"] == params_list[best]
    assert len({round(float(v), 12) for v in table["rmsecv"]}) > 1


def test_a_multiple_input_gets_every_edge_in_edge_order(gasoline: SpectralDataset) -> None:
    """Bug #229 (R140): ``validate.compare`` got only the last edge's Results, not a list."""
    from vibechem_core.block import parse_params  # noqa: PLC0415
    from vibechem_core.blocks.validate.compare import (  # noqa: PLC0415
        ModelComparison,
        ModelComparisonParams,
    )

    registry = Registry()
    for block in (Source, PLS, ContiguousBlocks, CrossValidation, ModelComparison):
        registry.register(block)
    doc = pipeline("validate.contiguous_blocks", {"k": 5}, pre=None)
    doc["nodes"] += [
        {"node_id": "pls2", "block_id": "model.pls", "params": {"n_components": 2, "n_components_mode": "fixed"}},
        {"node_id": "cv2", "block_id": "validate.cv", "params": {}},
        {"node_id": "cmp", "block_id": "validate.compare", "params": {}},
    ]  # fmt: skip
    wires = [("src", "spectra", "pls2", "spectra"), ("pls2", "model", "cv2", "model"),
             ("folds", "folds", "cv2", "folds"), ("cv2", "results", "cmp", "results"),
             ("cv", "results", "cmp", "results")]  # fmt: skip
    doc["edges"] += [
        {"edge_id": f"eg_m{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
        for i, (a, ap, b, bp) in enumerate(wires)
    ]
    out = run_pipeline(compile_pipeline(doc, registry), doc, registry,
                       {"src": {"spectra": gasoline}}, ThreadExecutor(), root_seed=7)  # fmt: skip
    assert out.status == "succeeded", out.errors
    pair = [cast(Results, out.output(n, "results")) for n in ("cv2", "cv")]  # edge order
    want = ModelComparison().apply(
        pair, parse_params(ModelComparisonParams, {}), rng=np.random.default_rng(0)
    )
    got = cast(dict[str, NDArray[Any]], out.output("cmp", "table"))
    assert got.keys() == want["table"].keys()
    for column in (
        "model_a",
        "model_b",
        "n_samples",
        "ttest_p_value",
        "wilcoxon_p_value",
    ):  # no draw
        np.testing.assert_array_equal(got[column], want["table"][column])
