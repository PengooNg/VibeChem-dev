# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/runners/test_test_set_runner.py
"""End-to-end runner tests for ``validate.test_set``, ``validate.monte_carlo``,
``ResultCache`` ``fitted_rows`` round-trip, and grid-search model hyperparameters (T6.05a)."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

from vibechem import Pipeline, results_of
from vibechem_core.block import FittedRows, NoParams, State, parse_params
from vibechem_core.blocks import default_registry
from vibechem_core.blocks.model.pls import PLS, PLSParams
from vibechem_core.blocks.preprocess.msc import MSC
from vibechem_core.blocks.split.duplex import Duplex, DuplexParams
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.errors import BlockInputError
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.executor import ProcessExecutor
from vibechem_engine.runners import run_pipeline
from vibechem_engine.runners.cached import decode, encode

from .test_runners import ThreadExecutor


def _node(node_id: str, block_id: str, params: dict[str, Any]) -> dict[str, Any]:
    return {
        "node_id": node_id,
        "block_id": block_id,
        "block_version": default_registry().meta(block_id).version,
        "params": params,
        "position": {"x": 0, "y": 0},
        "label": None,
    }


def _doc(nodes: list[dict[str, Any]], wires: list[tuple[str, str, str, str]]) -> dict[str, Any]:
    return {
        "format_version": 1,
        "pipeline_id": "ppl_t605a",
        "name": "t605a",
        "revision": 0,
        "nodes": nodes,
        "edges": [
            {"edge_id": f"eg_{i}", "from_node": a, "from_port": b, "to_node": c, "to_port": d}
            for i, (a, b, c, d) in enumerate(wires)
        ],
        "created_at": "2026-12-15T00:00:00Z",
        "updated_at": "2026-12-15T00:00:00Z",
    }


def _spectra(n: int = 80, p: int = 12, *, source_id: str = "ds_cal") -> SpectralDataset:
    rng = np.random.default_rng(17)
    # Build realistic additive/multiplicative scatter spectra so MSC changes X non-trivially
    base = np.sin(np.linspace(0.0, 4.0, p))[None, :] + 2.0
    signal = rng.normal(scale=0.3, size=(n, p))
    slopes = rng.uniform(0.8, 1.3, size=(n, 1))
    offsets = rng.uniform(-0.2, 0.2, size=(n, 1))
    X = slopes * (base + signal) + offsets
    y = (signal[:, :3] @ np.array([[1.5], [-0.8], [0.6]])) + 0.1 * rng.normal(size=(n, 1))
    groups = [f"g{i // 2}" for i in range(n)]
    return SpectralDataset(
        X,
        Axis(np.linspace(1000.0, 1500.0, p), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64) + 10,
        source_id=source_id,
        group_ids=groups,
        y=y,
        y_columns=["octane"],
        y_units=["%"],
    )


def test_test_set_replays_upstream_fitted_msc_without_refitting() -> None:
    ds = _spectra(n=80, p=12)
    doc = _doc(
        [
            _node("src", "data.dataset", {"dataset_id": "cal"}),
            _node("split", "split.duplex", {"size_by": "count", "n_test": 10, "group_aware": True}),
            _node("msc", "preprocess.msc", {}),
            _node("pls", "model.pls", {"n_components": 3, "n_components_mode": "fixed"}),
            _node("ts", "validate.test_set", {}),
        ],
        [
            ("src", "spectra", "split", "spectra"),
            ("split", "train", "msc", "spectra"),
            ("msc", "spectra", "pls", "spectra"),
            ("pls", "model", "ts", "model"),
            ("split", "test", "ts", "spectra"),
        ],
    )
    pipe = Pipeline(doc)
    run = pipe.run({"cal": ds}, seed=0, max_workers=1)
    assert run.status == "succeeded", dict(run.errors)
    res = results_of(run, pipe)["ts"]
    assert res.kind == "test_set"

    # Independent reference: fit MSC and PLS on train only, apply train's MSC state to test
    split_out = Duplex().apply(
        ds, parse_params(DuplexParams, {"size_by": "count", "n_test": 10, "group_aware": True})
    )
    msc_state = MSC().fit(split_out["train"], NoParams())
    train_msc = MSC().apply(split_out["train"], NoParams(), msc_state)
    test_msc = MSC().apply(split_out["test"], NoParams(), msc_state)
    pls_state = PLS().fit(
        train_msc, parse_params(PLSParams, {"n_components": 3, "n_components_mode": "fixed"})
    )
    pred = PLS().apply(test_msc, PLSParams(), pls_state)["y_pred_octane"]
    assert split_out["test"].y is not None
    expected_rmsep = float(np.sqrt(np.mean((pred - split_out["test"].y[:, 0]) ** 2)))
    assert res.metrics["rmsep"] == pytest.approx(expected_rmsep, rel=1e-12, abs=1e-12)


def _branch_doc(test_branch: list[tuple[str, str]]) -> dict[str, Any]:
    """split.train -> snv -> autoscale -> pls; split.test -> ``test_branch`` -> test_set."""
    nodes = [
        _node("src", "data.dataset", {"dataset_id": "cal"}),
        _node("split", "split.random", {"test_fraction": 0.25, "seed": 3}),
        _node("snv", "preprocess.snv", {}),
        _node("auto", "preprocess.autoscale", {}),
        _node("pls", "model.pls", {"n_components": 3, "n_components_mode": "fixed"}),
        _node("ts", "validate.test_set", {}),
    ]
    wires = [
        ("src", "spectra", "split", "spectra"),
        ("split", "train", "snv", "spectra"),
        ("snv", "spectra", "auto", "spectra"),
        ("auto", "spectra", "pls", "spectra"),
        ("pls", "model", "ts", "model"),
    ]
    prev, port = "split", "test"
    for node_id, block_id in test_branch:
        nodes.append(_node(node_id, block_id, {}))
        wires.append((prev, port, node_id, "spectra"))
        prev, port = node_id, "spectra"
    wires.append((prev, port, "ts", "spectra"))
    return _doc(nodes, wires)


def test_a_test_branch_with_part_of_the_training_chain_gets_the_rest_replayed() -> None:
    """Bug #227 (R142): test spectra through ``snv`` only were never autoscaled."""
    ds = _spectra(n=80, p=12)

    def rmsep(branch: list[tuple[str, str]]) -> float:
        pipe = Pipeline(_branch_doc(branch))
        run = pipe.run({"cal": ds}, seed=0, max_workers=1)
        assert run.status == "succeeded", dict(run.errors)
        return results_of(run, pipe)["ts"].metrics["rmsep"]

    direct = rmsep([])
    assert rmsep([("t_snv", "preprocess.snv")]) == pytest.approx(direct, rel=1e-12, abs=1e-12)


def test_a_test_branch_that_differs_from_the_training_chain_fails_loudly() -> None:
    """Bug #227 (R142): a test branch the training chain does not start with cannot be replayed."""
    pipe = Pipeline(_branch_doc([("t_det", "preprocess.detrend")]))
    run = pipe.run({"cal": _spectra(n=80, p=12)}, seed=0, max_workers=1)
    assert run.status == "failed"
    err = run.errors["ts:run"]
    assert isinstance(err, BlockInputError)
    assert err.code == "PIPELINE_TEST_BRANCH_MISMATCH"


_CHOICES: dict[str, dict[str, Any]] = {
    "ids": {"row_mode": "exclude", "row_sample_ids": "s3"},
    "factor": {"filter_column": "site", "filter_values": "N"},
}


def _judged(sel: dict[str, Any], *wires: str, gaps: int = 0) -> list[str]:
    """The sample IDs that ``test`` judged; ``new`` is an external dataset of 40 rows with
    other sample IDs, ``gaps`` of them without a Y value."""
    site = {"site": np.array(["N", "S"] * 20)}
    known = replace(_spectra(40), metadata=site)
    assert known.y is not None
    y = known.y.copy()
    y[:gaps] = np.nan
    new = replace(known, source_id="ds_new", sample_ids=[f"n{i}" for i in range(40)], y=y)
    ends = [tuple(end.split(".")) for wire in wires for end in wire.split(" > ")]
    used = {node for node, _ in ends}
    nodes = [
        _node("src", "data.dataset", {"dataset_id": "ds_cal"}),
        _node("new", "data.dataset", {"dataset_id": "ds_new"}),
        _node("sel", "data.select", sel),
        _node("sel2", "data.select", sel),
        _node("split", "split.random", {"test_fraction": 0.5, "seed": 3}),
        _node("pls", "model.pls", {"n_components": 2, "n_components_mode": "fixed"}),
        _node("test", "validate.test_set", {}),
    ]
    wired = [(*a, *b) for a, b in zip(ends[::2], ends[1::2], strict=True)]
    doc = _doc([n for n in nodes if n["node_id"] in used], cast(Any, wired))
    data = {"ds_cal": known} | ({"ds_new": new} if "new" in used else {})
    run = Pipeline(doc).run(data, seed=5, executor=ThreadExecutor())
    assert run.status == "succeeded", dict(run.errors)
    table = cast(Results, run.output("test", "results")).predictions
    assert table is not None
    return [str(s) for s in table["sample_id"]]


TRAIN = ("src.spectra > sel.spectra", "sel.spectra > pls.spectra", "pls.model > test.model")


@pytest.mark.parametrize("sel", _CHOICES.values(), ids=_CHOICES)
def test_the_choice_of_training_rows_is_not_made_among_the_test_rows(sel: dict[str, Any]) -> None:
    """Audit R3: the replay chose the rows of an external dataset with the filter of the training
    data (20 of 40), or failed on a sample ID that only the training data have."""
    assert _judged(sel, *TRAIN, "new.spectra > test.spectra") == [f"n{i}" for i in range(40)]
    after_split = _judged(
        sel,
        "src.spectra > split.spectra",
        "split.train > sel.spectra",
        "sel.spectra > pls.spectra",
        "pls.model > test.model",
        "split.test > test.spectra",
    )
    assert len(after_split) == 20


def test_rows_removed_on_the_way_to_the_test_set_stay_removed() -> None:
    """Audit R3: before the split, or on the test branch itself, the choice is one of test rows."""
    before_split = (
        "src.spectra > sel.spectra",
        "sel.spectra > split.spectra",
        "split.train > pls.spectra",
        "pls.model > test.model",
        "split.test > test.spectra",
    )
    north = _judged(_CHOICES["factor"], *before_split)
    assert len(north) == 10
    assert all(int(s[1:]) % 2 == 0 for s in north)
    own = _judged(
        _CHOICES["factor"], *TRAIN, "new.spectra > sel2.spectra", "sel2.spectra > test.spectra"
    )
    assert own == [f"n{i}" for i in range(0, 40, 2)]


def test_test_rows_without_a_y_value_can_still_be_dropped() -> None:
    """They cannot be judged, so ``drop_missing_y`` is no choice of training rows here."""
    sel = {"drop_missing_y": True, **_CHOICES["factor"]}
    judged = _judged(sel, *TRAIN, "new.spectra > test.spectra", gaps=6)
    assert judged == [f"n{i}" for i in range(6, 40)]


def test_a_test_branch_block_with_another_side_input_fails_loudly() -> None:
    """Bug #227 (R142, review): same block and params, but its reference comes from the test rows."""
    doc = _doc(
        [
            _node("src", "data.dataset", {"dataset_id": "cal"}),
            _node("split", "split.random", {"test_fraction": 0.25, "seed": 3}),
            _node("nr", "preprocess.normalise_reference", {}),
            _node("t_nr", "preprocess.normalise_reference", {}),
            _node("pls", "model.pls", {"n_components": 3, "n_components_mode": "fixed"}),
            _node("ts", "validate.test_set", {}),
        ],
        [
            ("src", "spectra", "split", "spectra"),
            ("split", "train", "nr", "spectra"),
            ("split", "train", "nr", "reference"),
            ("nr", "spectra", "pls", "spectra"),
            ("pls", "model", "ts", "model"),
            ("split", "test", "t_nr", "spectra"),
            ("split", "test", "t_nr", "reference"),
            ("t_nr", "spectra", "ts", "spectra"),
        ],
    )
    pipe = Pipeline(doc)
    run = pipe.run({"cal": _spectra(n=80, p=12)}, seed=0, max_workers=1)
    assert run.status == "failed", dict(run.errors)
    err = run.errors["ts:run"]
    assert isinstance(err, BlockInputError)
    assert err.code == "PIPELINE_TEST_BRANCH_MISMATCH"


def test_test_set_after_cv_and_cache_preserves_fitted_rows(tmp_path: Path) -> None:
    ds = _spectra(n=80, p=12)
    doc = _doc(
        [
            _node("src", "data.dataset", {"dataset_id": "cal"}),
            _node(
                "split",
                "split.by_group",
                {"select_by": "count", "n_test": 10, "seed": 2},
            ),
            _node("kf", "validate.group_kfold", {"k": 3, "seed": 4}),
            _node("msc", "preprocess.msc", {}),
            _node("pls", "model.pls", {"n_components": 4}),
            _node("cv", "validate.cv", {}),
            _node("ts", "validate.test_set", {}),
        ],
        [
            ("src", "spectra", "split", "spectra"),
            ("split", "train", "kf", "spectra"),
            ("split", "train", "msc", "spectra"),
            ("msc", "spectra", "pls", "spectra"),
            ("pls", "model", "cv", "model"),
            ("kf", "folds", "cv", "folds"),
            ("cv", "model", "ts", "model"),
            ("split", "test", "ts", "spectra"),
        ],
    )
    registry = default_registry()
    compiled = compile_pipeline(doc, registry)
    assert compiled.issues == ()
    cache = ResultCache(tmp_path / "cache", cap_bytes=64 * 1024 * 1024)
    source_keys = {"src": {"spectra": "res_" + "a" * 64}}
    with ProcessExecutor(max_workers=1, spill_dir=tmp_path / "spill") as ex:
        run1 = run_pipeline(
            compiled, doc, registry, {"src": {"spectra": ds}}, ex,
            root_seed=1, cache=cache, source_keys=source_keys,
        )  # fmt: skip
        assert run1.status == "succeeded", dict(run1.errors)
        cv_model = cast(State, run1.output("cv", "model"))
        assert cv_model.fitted_rows is not None
        assert cv_model.fitted_rows.n == 60
        res1 = cast(Results, run1.output("ts", "results"))
        assert res1.kind == "test_set"

        # Second run loads from cache and keeps identical results
        run2 = run_pipeline(
            compiled, doc, registry, {"src": {"spectra": ds}}, ex,
            root_seed=1, cache=cache, source_keys=source_keys,
        )  # fmt: skip
        assert run2.status == "succeeded", dict(run2.errors)
        assert "ts:run" in run2.cached
        cv_model2 = cast(State, run2.output("cv", "model"))
        assert cv_model2.fitted_rows is not None
        assert cv_model2.fitted_rows.row_index_sha256 == cv_model.fitted_rows.row_index_sha256

    # Direct encode/decode check of State.fitted_rows
    fr = FittedRows("ds_cal", np.array([5, 2, 9], dtype=np.int64))
    original = State({"k": 1}, {"w": np.array([1.0, 2.0])}, fitted_rows=fr)
    restored, _ = decode(encode(original))
    assert isinstance(restored, State)
    assert restored.fitted_rows is not None
    assert restored.fitted_rows.source_id == "ds_cal"
    assert restored.fitted_rows.row_index.tolist() == [2, 5, 9]
    assert restored.fitted_rows.row_index_sha256 == fr.row_index_sha256


def test_test_set_runtime_fitted_rows_overlap_raises_pipeline_leakage() -> None:
    """Two distinct data.dataset nodes pass static checks, but overlap at run time."""
    ds = _spectra(n=60, p=10, source_id="same_source")
    train = ds.subset(np.arange(40))
    leaky_ext = ds.subset(np.arange(35, 60))  # rows 35..39 overlap training rows!
    doc = _doc(
        [
            _node("cal", "data.dataset", {"dataset_id": "cal"}),
            _node("ext", "data.dataset", {"dataset_id": "ext"}),
            _node("pls", "model.pls", {"n_components": 3, "n_components_mode": "fixed"}),
            _node("ts", "validate.test_set", {}),
        ],
        [
            ("cal", "spectra", "pls", "spectra"),
            ("pls", "model", "ts", "model"),
            ("ext", "spectra", "ts", "spectra"),
        ],
    )
    pipe = Pipeline(doc)
    assert pipe.validate() == []
    run = pipe.run({"cal": train, "ext": leaky_ext}, seed=0, max_workers=1)
    assert run.status == "failed"
    err = run.errors["ts:run"]
    assert isinstance(err, BlockInputError)
    assert err.code == "PIPELINE_LEAKAGE"
    assert err.params["n_overlap"] == 5


def test_monte_carlo_cv_end_to_end() -> None:
    ds = _spectra(n=80, p=10)
    doc = _doc(
        [
            _node("src", "data.dataset", {"dataset_id": "cal"}),
            _node(
                "mc",
                "validate.monte_carlo",
                {"n_splits": 5, "test_fraction": 0.25, "group_aware": True, "seed": 3},
            ),
            _node("pls", "model.pls", {"n_components": 4}),
            _node("cv", "validate.cv", {}),
        ],
        [
            ("src", "spectra", "mc", "spectra"),
            ("src", "spectra", "pls", "spectra"),
            ("pls", "model", "cv", "model"),
            ("mc", "folds", "cv", "folds"),
        ],
    )
    pipe = Pipeline(doc)
    run = pipe.run({"cal": ds}, seed=0, max_workers=1)
    assert run.status == "succeeded", dict(run.errors)
    res = results_of(run, pipe)["cv"]
    assert res.kind == "cv"
    assert np.isfinite(res.metrics["rmsecv"])


def test_grid_search_and_nested_cv_tune_model_hyperparameters() -> None:
    ds = _spectra(n=60, p=10)
    search_space: list[list[dict[str, Any] | None]] = [
        [None, {"block_id": "preprocess.snv", "params": {}}],
        [
            {"block_id": "model.pls", "params": {"scale": False, "algorithm": "nipals"}},
            {"block_id": "model.pls", "params": {"scale": True, "algorithm": "simpls"}},
        ],
    ]
    doc = _doc(
        [
            _node("src", "data.dataset", {"dataset_id": "cal"}),
            _node("kf", "validate.contiguous_blocks", {"k": 3}),
            _node("pls", "model.pls", {"n_components": 4}),
            _node(
                "gs",
                "validate.grid_search",
                {"search_space": search_space, "n_jobs": 1},
            ),
        ],
        [
            ("src", "spectra", "kf", "spectra"),
            ("src", "spectra", "pls", "spectra"),
            ("pls", "model", "gs", "model"),
            ("kf", "folds", "gs", "folds"),
        ],
    )
    pipe = Pipeline(doc)
    run = pipe.run({"cal": ds}, seed=0, max_workers=1)
    assert run.status == "succeeded", dict(run.errors)
    res = results_of(run, pipe)["gs"]
    assert res.kind == "search"
    assert res.details["n_candidates"] == 4
    assert res.candidates is not None

    # Verify candidate 1 (no prep + PLS(scale=True, algorithm=simpls)) matches standalone CV
    ref_doc = _doc(
        [
            _node("src", "data.dataset", {"dataset_id": "cal"}),
            _node("kf", "validate.contiguous_blocks", {"k": 3}),
            _node("pls", "model.pls", {"n_components": 4, "scale": True, "algorithm": "simpls"}),
            _node("cv", "validate.cv", {}),
        ],
        [
            ("src", "spectra", "kf", "spectra"),
            ("src", "spectra", "pls", "spectra"),
            ("pls", "model", "cv", "model"),
            ("kf", "folds", "cv", "folds"),
        ],
    )
    ref_pipe = Pipeline(ref_doc)
    ref_run = ref_pipe.run({"cal": ds}, seed=0, max_workers=1)
    assert ref_run.status == "succeeded"
    ref_cv = results_of(ref_run, ref_pipe)["cv"]
    assert res.candidates["rmsecv_at_n_lv"][1] == pytest.approx(
        ref_cv.metrics["rmsecv"], rel=1e-12, abs=1e-12
    )

    # Nested CV also tunes model hyperparameters cleanly
    nested_doc = _doc(
        [
            _node("src", "data.dataset", {"dataset_id": "cal"}),
            _node("kf", "validate.contiguous_blocks", {"k": 3}),
            _node("pls", "model.pls", {"n_components": 4}),
            _node(
                "ncv",
                "validate.nested_cv",
                {
                    "search_space": search_space,
                    "inner_folds": {"block_id": "validate.contiguous_blocks", "params": {"k": 2}},
                    "n_jobs": 1,
                },
            ),
        ],
        [
            ("src", "spectra", "kf", "spectra"),
            ("src", "spectra", "pls", "spectra"),
            ("pls", "model", "ncv", "model"),
            ("kf", "folds", "ncv", "folds"),
        ],
    )
    npipe = Pipeline(nested_doc)
    nrun = npipe.run({"cal": ds}, seed=0, max_workers=1)
    assert nrun.status == "succeeded", dict(nrun.errors)
    nres = results_of(nrun, npipe)["ncv"]
    assert nres.kind == "nested_cv"
    assert len(nres.details["outer"]) == 3
