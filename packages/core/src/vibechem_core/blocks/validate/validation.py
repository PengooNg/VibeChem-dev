# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/validate/validation.py
"""
Block:          Validation: every test of one or more models in one node
Class:          validate
Ports:          in  -> model : Model (multiple, refit_per_fold)
                out -> results : Results (kind = that of the first test)
                out -> model   : Model (refitted on all allowed rows, settings of the first test)
Reference:      Stone (1974), J. R. Stat. Soc. B 36, 111-147; Varma & Simon (2006),
                BMC Bioinformatics 7, 91; Phipson & Smyth (2010), Stat. Appl. Genet. Mol.
                Biol. 9(1), Article 39; Esbensen & Geladi (2010), J. Chemometrics 24, 168-187
METHODS:        docs/METHODS.md#cv, #nested-cv, #test-set, #permutation-test
Implementation: own code on the fold blocks (``validate/folds.py``); the engine runs every
                test with ``validate.cv``, ``validate.nested_cv``, ``validate.test_set`` and
                ``validate.permutation``, so the numbers are theirs (ADR-013)
Fitted:         No (the engine re-fits each model's subgraph per fold)
Reviewer:       Quan

``tests`` is an ordered list of ``{"id", "type", "params", "inner"}`` objects as JSON text
(:func:`parse_tests`). An inner fold test chooses, the test round it judges; two levels at
most. With a ``test_set`` every other test sees only its training rows. The first test gives
the metrics shown and the settings of the ``model`` output. Rows of one replicate
(``group_ids``) are never split (:class:`ValidationFolds`).

``test_set`` takes ``split`` (``{"block_id", "params"}`` of a ``split.*`` block);
``permutation`` takes the parameters of ``validate.permutation`` and ``folds``, its own fold
test, so that its result depends on no other test. The parameters of ``validate.cv``
(aggregation, LV rule) are the node's and apply to every test.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, fields, replace
from typing import Any, NoReturn, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    Block,
    Param,
    SearchOption,
    State,
    block_ref_value,
    parse_params,
    port,
)
from vibechem_core.blocks import group_codes
from vibechem_core.blocks.split import metadata_label, row_group_labels
from vibechem_core.blocks.validate.cv import CVParams
from vibechem_core.blocks.validate.folds import (
    FOLDS_OUTPUT,
    ContiguousBlocks,
    GroupKFold,
    GroupKFoldParams,
    KFold,
    LeaveOneOut,
    MonteCarloCV,
    MonteCarloParams,
    RepeatedKFold,
    VenetianBlinds,
)
from vibechem_core.blocks.validate.permutation import PermutationParams
from vibechem_core.data import Fold, FoldSet, Results, SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam, ParamError, VibeChemError


@dataclass(frozen=True)
class FromColumnParams:
    column: str = Param("")


FOLD_BLOCKS: Mapping[str, type[Block]] = {
    "kfold": KFold,
    "venetian": VenetianBlinds,
    "contiguous": ContiguousBlocks,
    "loo": LeaveOneOut,
    "repeated_kfold": RepeatedKFold,
    "group_kfold": GroupKFold,
    "monte_carlo": MonteCarloCV,
}
FOLD_TYPES = (*FOLD_BLOCKS, "from_column")
"""Test types that make folds: the only ones an ``inner`` test can have."""
TEST_TYPES = (*FOLD_TYPES, "test_set", "permutation")
DEFAULT_TESTS = '[{"id":"t1","type":"kfold","params":{"k":5}}]'
DEFAULT_SPLIT = SearchOption("split.random")

_TEST_ID = re.compile(r"[A-Za-z0-9_-]+")  # part of node ids: no ":", "@", "/", "|", "."
_DIAGNOSTICS = ("t2", "q", "leverage", "dmodx")


# ---- Test specs ---------------------------------------------------------------------


@dataclass(frozen=True)
class ValidationTest:
    """One test of the node; ``folds`` is a permutation test's own fold test."""

    id: str
    type: str
    params: Mapping[str, Any] = field(default_factory=dict[str, Any])
    inner: ValidationTest | None = None
    seed_node: str | None = None  # the fold block an upgraded test replaced: seeds follow it

    @property
    def split(self) -> SearchOption:
        """The split block of a ``test_set``."""
        return block_ref_value(self.params.get("split")) or DEFAULT_SPLIT

    @property
    def folds(self) -> ValidationTest:
        """The fold test of a ``permutation``."""
        return _fold_test(self.id, self.params.get("folds", {"type": "kfold"}))

    def to_json(self) -> dict[str, Any]:
        out: dict[str, Any] = {"id": self.id, "type": self.type, "params": dict(self.params)}
        if self.seed_node is not None:
            out["seed_node"] = self.seed_node
        return out if self.inner is None else {**out, "inner": self.inner.to_json()}


def dump_tests(tests: object) -> str:
    """``tests`` as the JSON text the parameter holds (text is returned unchanged)."""
    return tests if isinstance(tests, str) else json.dumps(tests, sort_keys=True)


def parse_tests(value: object) -> tuple[ValidationTest, ...]:
    """The tests in ``value`` (a list, or its JSON text), in order.

    Raises ``ParamError`` ``BLOCK_PARAM_INVALID`` (``param_id`` = ``tests``) with the reasons
    of DATA_MODEL.md §5.3, ``test`` = the test's id and ``value`` = the parameter at fault.
    """
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            _invalid("type")
    if not isinstance(value, list) or not value:
        _invalid("type")
    tests = tuple(_test(item) for item in cast(list[object], value))
    ids = [t.id for t in tests]
    if len(set(ids)) != len(ids):
        _invalid("constraint", constraint="every test has its own id")
    if sum(t.type == "test_set" for t in tests) > 1:
        _invalid("constraint", constraint="at most one test_set")
    return tests


def _invalid(reason: str, **params: ErrorParam) -> NoReturn:
    raise ParamError(BLOCK_PARAM_INVALID, {"param_id": "tests", "reason": reason, **params})


def _test(item: object, default_id: str | None = None) -> ValidationTest:
    if not isinstance(item, dict):
        _invalid("type")
    entry = cast(dict[str, Any], item)
    test_id, kind = entry.get("id", default_id), entry.get("type")
    if not isinstance(test_id, str) or not _TEST_ID.fullmatch(test_id):
        _invalid("type", value="id")
    for key in entry.keys() - {"id", "type", "params", "inner", "seed_node"}:
        _invalid("unknown", test=test_id, value=key)
    if kind not in TEST_TYPES:
        _invalid("not_a_choice", test=test_id, value="type")
    params = entry.get("params", {})
    if not isinstance(params, dict):
        _invalid("type", test=test_id, value="params")
    seed_node = entry.get("seed_node")
    if seed_node is not None and (not isinstance(seed_node, str) or not seed_node):
        _invalid("type", test=test_id, value="seed_node")
    inner = entry.get("inner")
    if inner is not None:
        if kind == "permutation":
            _invalid("constraint", test=test_id, constraint="a permutation test has no inner test")
        inner = _fold_test(f"{test_id}-inner", inner)
    test = ValidationTest(test_id, cast(str, kind), cast(dict[str, Any], params), inner, seed_node)
    _check_params(test)
    return test


def _fold_test(default_id: str, item: object) -> ValidationTest:
    """An inner test, or the folds of a permutation test: a fold test without an inner one."""
    test = _test(item, default_id)
    if test.type not in FOLD_TYPES:
        _invalid("constraint", test=test.id, constraint="only a fold test can be inside a test")
    if test.inner is not None:
        _invalid("constraint", test=test.id, constraint="at most two levels")
    return test


def _check_params(test: ValidationTest) -> None:
    params = dict(test.params)
    if test.type == "test_set":
        for key in params.keys() - {"split"}:
            _invalid("unknown", test=test.id, value=key)
        if "split" in params and block_ref_value(params["split"]) is None:
            _invalid("type", test=test.id, value="split")
        return
    if test.type == "permutation":
        _ = test.folds
        params.pop("folds", None)
        params_type: type = PermutationParams
    else:
        params_type = _fold_params_type(test.type)
    try:
        parse_params(params_type, params)
    except ParamError as exc:
        found = {k: v for k, v in exc.params.items() if k not in ("param_id", "reason", "value")}
        _invalid(str(exc.params["reason"]), **found, test=test.id, value=exc.params.get("param_id"))


def _fold_params_type(kind: str) -> type[object]:
    return FromColumnParams if kind == "from_column" else FOLD_BLOCKS[kind].params_type


def _fold_params(test: ValidationTest) -> Any:
    return parse_params(_fold_params_type(test.type), test.params)


# ---- Folds --------------------------------------------------------------------------


@dataclass(frozen=True)
class ValidationFoldsParams:
    test: str = Param('{"type":"kfold"}')
    seed: int = Param(0, min=0, advanced=True)


def folds_params(test: ValidationTest) -> dict[str, Any]:
    """The :class:`ValidationFolds` parameters of fold test ``test``. ``seed`` is the test's
    own, where the engine looks for it, so the folds are those of the plain fold block."""
    parsed = _fold_params(test)
    text = json.dumps({"type": test.type, "params": dict(test.params)}, sort_keys=True)
    return {"test": text, "seed": getattr(parsed, "seed", 0)}


class ValidationFolds(Block):
    """The folds of one fold test, with whole replicates (engine-internal: not in the palette).

    Without ``group_ids`` these are the folds of the plain fold block.
    """

    block_id = "validate.validation_folds"
    version = "1.0.0"
    icon = "glyph-kfold"
    references = ("stone1974cv", "esbensen2010validation")
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = FOLDS_OUTPUT
    params_type = ValidationFoldsParams

    def apply(
        self,
        spectra: SpectralDataset,
        params: ValidationFoldsParams,
        rng: np.random.Generator | None = None,
    ) -> FoldSet:
        test = _fold_test("folds", json.loads(params.test))
        parsed = _fold_params(test)
        if test.type == "from_column":
            return _column_folds(spectra, parsed)
        run = _Generator(FOLD_BLOCKS[test.type], rng)

        # Step 1: Without replicates, or with leave-one-group-out, the plain fold block
        if spectra.group_ids is None or test.type == "loo":
            return run(spectra, parsed)

        # Step 2: Group k-fold and Monte-Carlo: the chosen groups, joined where a replicate
        # links them; a Monte-Carlo test that ignores groups draws whole replicates
        if isinstance(parsed, GroupKFoldParams | MonteCarloParams):
            by_replicate = {"group_by": "group_ids", "group_column": ""}
            if isinstance(parsed, MonteCarloParams) and not parsed.group_aware:
                return run(spectra, replace(parsed, group_aware=True, **by_replicate))
            if parsed.group_by == "group_ids":
                return run(spectra, parsed)
            chosen = row_group_labels(spectra, parsed.group_by, parsed.group_column)
            codes = np.unique(np.asarray(chosen), return_inverse=True)[1]
            units = _joined(codes, group_codes(spectra))
            if units.max() == codes.max():  # no replicate links two chosen groups
                return run(spectra, parsed)
            joined = replace(spectra, group_ids=[str(u) for u in units])
            return run(joined, replace(parsed, **by_replicate))

        # Step 3: Every other scheme makes its folds on one row per replicate (in order of
        # first appearance); a replicate's rows then follow it
        codes = group_codes(spectra)
        first = np.unique(codes, return_index=True)[1]
        units = replace(spectra.subset(np.sort(first)), group_ids=None)
        unit_of, rows = np.argsort(np.argsort(first))[codes], spectra.row_index
        folds = run(units, parsed)
        expanded: list[Fold] = []
        for f in folds.folds:
            held = np.isin(units.row_index, f.validation)[unit_of]
            expanded.append(Fold(f.fold, f.repeat, rows[~held], rows[held]))
        return replace(folds, n_samples=spectra.n_samples, folds=tuple(expanded))


@dataclass(frozen=True)
class _Generator:
    """A fold block and the Generator it takes (unshuffled schemes take none)."""

    block: type[Block]
    rng: np.random.Generator | None

    def __call__(self, spectra: SpectralDataset, params: Any) -> FoldSet:
        random = {"rng": self.rng} if hasattr(params, "seed") else {}
        return cast(FoldSet, self.block().apply(spectra, params, **random))


def _joined(a: NDArray[np.intp], b: NDArray[np.intp]) -> NDArray[np.intp]:
    """Unit number of each row: rows that share a group of ``a`` or of ``b``, directly or
    through other rows, are one unit (connected components of the group graph)."""
    from scipy.sparse import coo_array  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]
    from scipy.sparse.csgraph import connected_components  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

    n_a, n = int(a.max()) + 1, int(a.max()) + int(b.max()) + 2
    graph = coo_array((np.ones(a.size), (a, n_a + b)), shape=(n, n))
    labels = cast(NDArray[np.int32], connected_components(graph, directed=False)[1])
    return np.unique(labels[a], return_inverse=True)[1]


def _column_folds(spectra: SpectralDataset, params: FromColumnParams) -> FoldSet:
    """One fold per value of a metadata or class column (sorted labels). The folds are the user's, so
    a replicate in two of them is an error, not a silent change."""

    def refuse(constraint: str) -> ParamError:
        return ParamError(
            BLOCK_PARAM_INVALID,
            {"param_id": "column", "reason": "constraint", "constraint": constraint},
        )

    values = spectra.label_columns().get(params.column)
    if values is None:
        raise refuse("a metadata column")
    labels = np.asarray([metadata_label(v, "column") for v in values.tolist()])
    names = np.unique(labels)
    if names.size < 2:
        raise refuse("at least 2 values")
    if spectra.group_ids is not None:
        fold_of = np.unique(labels, return_inverse=True)[1]
        if np.unique(np.stack([group_codes(spectra), fold_of]), axis=1).shape[1] > len(set(spectra.group_ids)):  # fmt: skip
            raise refuse("groups must not span folds")
    rows = spectra.row_index
    folds = tuple(
        Fold(i, 0, rows[labels != name], rows[labels == name]) for i, name in enumerate(names)
    )
    return FoldSet("custom", spectra.source_id, spectra.n_samples, folds, groups_respected=True)


# ---- The block ----------------------------------------------------------------------


@dataclass(frozen=True)
class ModelRun:
    """One wired model: its results in test order and its final model, or why it failed."""

    node_id: str
    block_id: str
    results: tuple[Results, ...] = ()
    model: State | None = None
    error: Exception | None = None


@dataclass(frozen=True)
class ValidationParams(CVParams):
    tests: str = Param(DEFAULT_TESTS)


def cv_params(params: ValidationParams) -> dict[str, Any]:
    """The node's ``validate.cv`` parameters, by name."""
    return {f.name: getattr(params, f.name) for f in fields(CVParams)}


class ValidationBlock(Block):
    block_id = "validate.validation"
    version = "1.0.2"  # permutes whole groups; p-values only for the best model
    icon = "glyph-cv"
    references = (
        "stone1974cv",
        "varma2006bias",
        "phipson2010permutation",
        "esbensen2010validation",
    )
    fitted = False
    cost = "heavy"
    inputs = (port("model", "Model", multiple=True, refit_per_fold=True),)
    outputs = (port("results", "Results"), port("model", "Model"))
    params_type = ValidationParams

    def apply(
        self,
        model: Sequence[State],  # noqa: ARG002  (fitted on all rows; the runs hold the refits)
        params: ValidationParams,
        model_runs: Sequence[ModelRun],
    ) -> dict[str, Results | State]:
        tests = parse_tests(params.tests)

        # Step 1: Only models of y or classes can be tested; a failed model is kept beside
        # its siblings, and the node fails with the first error when none is left
        passed = [r for r in model_runs if r.error is None]
        if not passed:
            raise next((r.error for r in model_runs if r.error is not None), _not_predictive())
        for run in passed:
            state = run.model
            if state is None or ("model_type" not in state.values and "y_columns" not in state.values):  # fmt: skip
                raise _not_predictive()

        # Step 2: Per model and test: metrics, fold errors and predictions with residuals;
        # every model was tested on the same folds, so rows pair up between models
        models = [_model_entry(run, tests) for run in model_runs]

        # Step 3: Shown on the node: the first test of the first model that passed (the node
        # never picks between wired models: that choice would bias the error it reports)
        shown, final = passed[0], cast(State, passed[0].model)
        first = shown.results[0]
        results = replace(
            first,
            details={
                **first.details,
                "tests": [t.to_json() for t in tests],
                "models": models,
                "shown": {"node_id": shown.node_id, "test": tests[0].id, "n_lv": _n_lv(final)},
            },
        )
        return {"results": results, "model": final}


def _not_predictive() -> BlockInputError:
    return BlockInputError(
        BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "model", "requirement": "predictive_model"}
    )


def _n_lv(state: State) -> int:
    """LV count of a model; 1 without a component sweep, as ``validate.cv`` reports it."""
    if state.values.get("tuning_param", "n_components") is None:
        return 1
    return cast(int, state.values["n_components"])


def _model_entry(run: ModelRun, tests: Sequence[ValidationTest]) -> dict[str, Any]:
    entry: dict[str, Any] = {"node_id": run.node_id, "block_id": run.block_id}
    if run.error is not None:
        coded = isinstance(run.error, VibeChemError)
        code = cast(VibeChemError, run.error).code if coded else None
        params = dict(cast(VibeChemError, run.error).params) if coded else {}
        return {**entry, "status": "failed", "error": {"code": code, "params": params}, "tests": []}
    return {
        **entry,
        "status": "succeeded",
        "error": None,
        "n_lv": _n_lv(cast(State, run.model)),
        "tests": [
            {
                "id": test.id,
                "type": test.type,
                "kind": r.kind,
                "metrics": dict(r.metrics),
                **_prediction_entry(r.predictions),
                "details": dict(r.details),
            }
            for test, r in zip(tests, run.results, strict=True)
        ],
    }


def _prediction_entry(table: Mapping[str, NDArray[Any]] | None) -> dict[str, Any]:
    """``fold_errors`` and ``predictions`` (with ``residual_<y>`` = predicted - true)."""
    if table is None:
        return {"fold_errors": [], "predictions": None}
    columns = {k: v for k, v in table.items() if k not in _DIAGNOSTICS}
    residuals = {
        k.removeprefix("y_true_"): table[f"y_pred_{k.removeprefix('y_true_')}"] - v
        for k, v in table.items()
        if k.startswith("y_true_")
    }
    errors: list[dict[str, Any]] = []
    fold_of = np.stack([table["repeat"], table["fold"]])
    for repeat, fold in np.unique(fold_of, axis=1).T.tolist():
        rows = (fold_of[0] == repeat) & (fold_of[1] == fold)
        error: dict[str, Any] = {"fold": fold, "repeat": repeat, "n": int(rows.sum())}
        if "class_true" in table:
            wrong = table["class_true"][rows] != table["class_pred"][rows]
            error["error_rate"] = float(wrong.mean())
        else:
            error["rmse"] = {y: float(np.sqrt((e[rows] ** 2).mean())) for y, e in residuals.items()}
        errors.append(error)
    columns |= {f"residual_{y}": e for y, e in residuals.items()}
    return {"fold_errors": errors, "predictions": {k: v.tolist() for k, v in columns.items()}}
