# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/test_stage7_validation_block.py
"""``validate.validation`` (Stage 7.1, ADR-013): test specs, group-safe folds and the results
the block assembles. The engine runner is tested in ``test_stage7_validation_runner.py``."""

from __future__ import annotations

import json
from typing import Any

import numpy as np
import pytest

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, NoParams, State, parse_params
from vibechem_core.blocks.explore.pca import PCA, PCAParams
from vibechem_core.blocks.validate import (
    ModelRun,
    ValidationBlock,
    ValidationFolds,
    ValidationParams,
    dump_tests,
    parse_tests,
)
from vibechem_core.blocks.validate.folds import (
    ContiguousBlocks,
    FoldParams,
    GroupKFold,
    GroupKFoldParams,
    KFold,
    LeaveOneOut,
    ShuffledFoldParams,
    VenetianBlinds,
)
from vibechem_core.blocks.validate.validation import ValidationFoldsParams
from vibechem_core.data import Axis, FoldSet, Results, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.registry import Registry

KFOLD: dict[str, Any] = {"id": "a", "type": "kfold", "params": {"k": 5}}


def _spectra(
    n: int = 24, *, groups: list[str] | None = None, metadata: dict[str, Any] | None = None
) -> SpectralDataset:
    rng = np.random.default_rng(3)
    X = rng.normal(size=(n, 6))
    return SpectralDataset(
        X,
        Axis(np.arange(6.0) + 1000, "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n)[::-1] + 100,
        source_id="ds",
        group_ids=groups,
        y=X[:, :1] * 2,
        y_columns=["y"],
        y_units=["%"],
        metadata=metadata,
    )


def _folds(data: SpectralDataset, kind: str, **params: Any) -> FoldSet:
    spec = json.dumps({"type": kind, "params": params})
    return ValidationFolds().apply(
        data, parse_params(ValidationFoldsParams, {"test": spec}), np.random.default_rng(8)
    )


def _same(a: FoldSet, b: FoldSet) -> None:
    assert (a.scheme, a.groups_respected, len(a.folds)) == (
        b.scheme,
        b.groups_respected,
        len(b.folds),
    )
    for f, g in zip(a.folds, b.folds, strict=True):
        assert (f.fold, f.repeat) == (g.fold, g.repeat)
        np.testing.assert_array_equal(f.train, g.train)
        np.testing.assert_array_equal(f.validation, g.validation)


# ---- The block and its test specs ---------------------------------------------------


def test_block_contract() -> None:
    meta = Registry().register(ValidationBlock).metadata()
    assert meta.block_id == "validate.validation"
    (model,) = meta.inputs
    assert (model.port_id, model.port_type) == ("model", "Model")
    assert model.required
    assert model.multiple
    assert model.refit_per_fold
    assert [(p.port_id, p.port_type) for p in meta.outputs] == [
        ("results", "Results"),
        ("model", "Model"),
    ]
    default = parse_params(ValidationParams, {})
    assert [t.type for t in parse_tests(default.tests)] == ["kfold"]


def test_parse_tests_reads_lists_and_text_and_keeps_order() -> None:
    raw = [
        {"id": "outer", "type": "kfold", "params": {"k": 4}, "inner": {"type": "venetian"}},
        {"id": "ts", "type": "test_set", "inner": KFOLD},
        {"id": "p", "type": "permutation", "params": {"n_permutations": 9}},
    ]
    tests = parse_tests(raw)
    assert [t.id for t in tests] == ["outer", "ts", "p"]
    assert tests[0].inner is not None
    assert tests[0].inner.type == "venetian"
    assert parse_tests(dump_tests(raw)) == tests
    assert parse_tests(dump_tests([t.to_json() for t in tests])) == tests


@pytest.mark.parametrize(
    ("raw", "reason"),
    [
        ([], "type"),
        ("not json", "type"),
        ([{"type": "kfold"}], "type"),  # no id
        ([{"id": "a b", "type": "kfold"}], "type"),
        ([{"id": "a", "type": "nope"}], "not_a_choice"),
        ([{**KFOLD, "colour": 1}], "unknown"),
        ([KFOLD, KFOLD], "constraint"),  # the same id twice
        ([{**KFOLD, "params": {"k": 1}}], "below_min"),
        ([{**KFOLD, "params": {"kk": 3}}], "unknown"),
        ([{**KFOLD, "inner": {"type": "test_set"}}], "constraint"),
        ([{**KFOLD, "inner": {"type": "permutation"}}], "constraint"),
        ([{**KFOLD, "inner": {**KFOLD, "inner": KFOLD}}], "constraint"),  # three levels
        ([{"id": "p", "type": "permutation", "inner": KFOLD}], "constraint"),
        ([{"id": "a", "type": "test_set"}, {"id": "b", "type": "test_set"}], "constraint"),
        ([{"id": "a", "type": "test_set", "params": {"split": 3}}], "type"),
        ([{"id": "p", "type": "permutation", "params": {"n_permutations": 0}}], "below_min"),
        ([{"id": "p", "type": "permutation", "params": {"folds": {"type": "test_set"}}}], "constraint"),
    ],
)  # fmt: skip
def test_bad_specs_are_param_errors_on_tests(raw: Any, reason: str) -> None:
    with pytest.raises(ParamError) as err:
        parse_tests(raw)
    assert err.value.code == "BLOCK_PARAM_INVALID"
    assert err.value.params["param_id"] == "tests"
    assert err.value.params["reason"] == reason


# ---- Folds: the plain blocks without groups, whole replicates with them (rule 8) ----


def test_folds_without_groups_are_those_of_the_fold_blocks() -> None:
    data = _spectra()
    rng = np.random.default_rng(8)
    _same(_folds(data, "kfold", k=5), KFold().apply(data, ShuffledFoldParams(k=5), rng))
    _same(_folds(data, "venetian", k=4), VenetianBlinds().apply(data, FoldParams(k=4)))
    _same(_folds(data, "contiguous", k=4), ContiguousBlocks().apply(data, FoldParams(k=4)))
    _same(_folds(data, "loo"), LeaveOneOut().apply(data, NoParams()))


@pytest.mark.parametrize(
    ("kind", "params"),
    [
        ("kfold", {"k": 3}),
        ("kfold", {"k": 3, "shuffle": False}),
        ("venetian", {"k": 3}),
        ("contiguous", {"k": 3}),
        ("loo", {}),
        ("repeated_kfold", {"k": 3, "repeats": 2}),
        ("group_kfold", {"k": 3}),
        ("group_kfold", {"k": 2, "group_by": "metadata", "group_column": "day"}),
        ("monte_carlo", {"n_splits": 4}),
        ("monte_carlo", {"n_splits": 4, "group_aware": False}),
        ("monte_carlo", {"n_splits": 4, "group_by": "metadata", "group_column": "day"}),
    ],
)
def test_every_scheme_keeps_replicates_together(kind: str, params: dict[str, Any]) -> None:
    groups = [f"g{i % 8}" for i in range(24)]  # replicates far apart in the file
    day = ["mon" if g < "g2" else "wed" if g < "g5" else "thu" for g in groups]
    day[2] = "thu"  # replicate g2 is on two days, so "wed" and "thu" are one unit
    data = _spectra(groups=groups, metadata={"day": np.array(day)})
    folds = _folds(data, kind, **params)
    of_row = dict(zip(data.row_index.tolist(), groups, strict=True))
    assert folds.groups_respected
    assert folds.n_samples == 24
    for f in folds.folds:
        assert not {of_row[r] for r in f.train.tolist()} & {of_row[r] for r in f.validation.tolist()}  # fmt: skip
        assert sorted([*f.train.tolist(), *f.validation.tolist()]) == sorted(of_row)
    if kind != "monte_carlo":
        for rep in {f.repeat for f in folds.folds}:
            seen = [r for f in folds.folds if f.repeat == rep for r in f.validation.tolist()]
            assert sorted(seen) == sorted(of_row)


def test_group_kfold_with_whole_replicates_is_the_plain_block() -> None:
    data = _spectra(groups=[f"g{i // 3}" for i in range(24)])
    want = GroupKFold().apply(data, GroupKFoldParams(k=4), np.random.default_rng(8))
    _same(_folds(data, "group_kfold", k=4), want)


def test_from_column_makes_one_fold_per_value() -> None:
    batch = np.array([i % 3 for i in range(24)])
    folds = _folds(_spectra(metadata={"batch": batch}), "from_column", column="batch")
    assert folds.scheme == "custom"
    rows = np.arange(24)[::-1] + 100
    for f, value in zip(folds.folds, (0, 1, 2), strict=True):
        np.testing.assert_array_equal(np.sort(f.validation), np.sort(rows[batch == value]))


def test_from_column_refuses_a_split_replicate_a_missing_column_and_one_value() -> None:
    meta = {"batch": np.array([i % 3 for i in range(24)]), "one": np.zeros(24)}
    split = _spectra(groups=[f"g{i // 2}" for i in range(24)], metadata=meta)
    for data, column in ((split, "batch"), (_spectra(metadata=meta), "x"), (_spectra(metadata=meta), "one")):  # fmt: skip
        with pytest.raises(ParamError) as err:
            _folds(data, "from_column", column=column)
        assert err.value.params["param_id"] == "column"


# ---- Results ------------------------------------------------------------------------


def _model() -> State:
    return State({"y_columns": ["y"], "n_components": 2}, {"coefficients": np.ones((6, 1))})


def _cv(rmsecv: float) -> Results:
    return Results(
        kind="cv",
        metrics={"rmsecv": rmsecv, "n_lv": 2.0},
        y_unit="%",
        predictions={
            "row_index": np.array([3, 1, 2]),
            "sample_id": np.array(["c", "a", "b"]),
            "fold": np.array([0, 0, 1]),
            "repeat": np.array([0, 0, 0]),
            "y_true_y": np.array([1.0, 2.0, 3.0]),
            "y_pred_y": np.array([1.0 + rmsecv, 2.0 - rmsecv, 3.0]),
        },
        details={"rmsecv": [1.0, rmsecv]},
    )


def _apply(runs: list[ModelRun]) -> dict[str, Any]:
    params = parse_params(ValidationParams, {"tests": dump_tests([KFOLD])})
    states = [r.model for r in runs if r.model is not None]
    return ValidationBlock().apply(model=states, params=params, model_runs=runs)


def test_results_show_the_first_model_and_keep_every_model() -> None:
    first, second = _model(), _model()
    out = _apply(
        [
            ModelRun("m1", "model.pls", (_cv(0.5),), first),
            ModelRun("m2", "model.pcr", (_cv(0.25),), second),
        ]
    )
    results: Results = out["results"]
    assert out["model"] is first
    assert (results.kind, results.y_unit) == ("cv", "%")
    assert results.metrics["rmsecv"] == 0.5
    assert results.details["shown"] == {"node_id": "m1", "test": "a", "n_lv": 2}
    assert [m["status"] for m in results.details["models"]] == ["succeeded", "succeeded"]
    test = results.details["models"][1]["tests"][0]
    assert test["metrics"]["rmsecv"] == 0.25
    assert test["predictions"]["residual_y"] == [0.25, -0.25, 0.0]
    assert test["fold_errors"] == [
        {"fold": 0, "repeat": 0, "n": 2, "rmse": {"y": 0.25}},
        {"fold": 1, "repeat": 0, "n": 1, "rmse": {"y": 0.0}},
    ]
    json.dumps(results.details, allow_nan=False)


def test_a_failed_model_is_recorded_beside_its_siblings() -> None:
    error = BlockInputError("BLOCK_CONSTANT_SPECTRA", {"rows": [1]})
    good = _model()
    out = _apply([ModelRun("bad", "model.pls", error=error), ModelRun("m2", "model.pls", (_cv(0.2),), good)])  # fmt: skip
    failed, passed = out["results"].details["models"]
    assert failed["status"] == "failed"
    assert failed["error"] == {"code": "BLOCK_CONSTANT_SPECTRA", "params": {"rows": [1]}}
    assert passed["status"] == "succeeded"
    assert out["results"].details["shown"]["node_id"] == "m2"
    assert out["model"] is good


def test_all_models_failed_raises_the_first_error() -> None:
    error = BlockInputError("BLOCK_CONSTANT_SPECTRA", {"rows": [1]})
    with pytest.raises(BlockInputError) as err:
        _apply([ModelRun("a", "model.pls", error=error), ModelRun("b", "model.pls", error=ValueError("x"))])  # fmt: skip
    assert err.value is error


def test_a_pca_model_is_refused() -> None:
    state = PCA().fit(_spectra(), PCAParams(n_components=2))
    with pytest.raises(BlockInputError) as err:
        _apply([ModelRun("pca", "explore.pca", (_cv(0.1),), state)])
    assert err.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert err.value.params == {"port_id": "model", "requirement": "predictive_model"}
