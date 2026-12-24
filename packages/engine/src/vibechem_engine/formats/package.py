# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/formats/package.py
"""Build a model package from a pipeline and predict with it (DATA_MODEL.md §6.4, §2.10; T6.13a).

:func:`build_package` runs the pipeline up to a model node, keeps the node and everything
upstream of it (a split block is replaced by a wire from its input to its ``train``
consumers) with its fitted states, and computes the applicability domain in PLS score
space. A cut or a selection upstream narrows the axis, so the model's own axis can be
shorter than the data's (R136). Groups with one way through them are packaged as the plain
steps they stand for; one with something left to choose is refused. :func:`predict` replaces the data source node by new raw
data, runs the nodes in graph order with the stored states and flags every row outside the
T² or Q limit. It trusts
nothing in the package: the pipeline is validated, states are shape-checked against the
manifest, and a state a block cannot use is ``MODEL_PACKAGE_INVALID`` (RISKS R35).
"""

from __future__ import annotations

import graphlib
import inspect
import json
import logging
import warnings
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray
from pydantic import ValidationError
from scipy import stats  # pyright: ignore[reportMissingTypeStubs]

from vibechem_core.block import BLOCK_INPUT_AXIS_MISMATCH, Block, State, parse_params
from vibechem_core.blocks import default_registry
from vibechem_core.blocks.explore.pca import _q_limit  # pyright: ignore[reportPrivateUsage]
from vibechem_core.blocks.model.pls import truncate
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.validate import dump_tests, parse_tests
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam, VibeChemError, VibeChemWarning
from vibechem_core.registry import Registry
from vibechem_engine import __version__
from vibechem_engine.compiler import Task, compile_pipeline
from vibechem_engine.compiler.leakage import ancestors
from vibechem_engine.errors import WARNINGS_LOCK
from vibechem_engine.executor import Executor
from vibechem_engine.formats._files import FormatError, fail
from vibechem_engine.formats.model import (
    MODEL_PACKAGE_INVALID,
    Applicability,
    AxisSpec,
    ModelManifest,
    ModelPackage,
    StateEntry,
)
from vibechem_engine.formats.pipeline import PipelineFile
from vibechem_engine.graph import SearchGraph, known_metas
from vibechem_engine.pipeline import (
    DATASET_BLOCK,
    PIPELINE_BLOCK_VERSION_CHANGED,
    Pipeline,
    PipelineInvalid,
)
from vibechem_engine.runners.cached import output_names
from vibechem_engine.runners.validation import VALIDATION, with_test_text

__all__ = [
    "MODEL_AXIS_MISMATCH",
    "MODEL_SIGNAL_UNIT_MISMATCH",
    "PackageError",
    "Prediction",
    "build_package",
    "check_exportable",
    "fits_axis",
    "predict",
]

_log = logging.getLogger(__name__)

MODEL_AXIS_MISMATCH = "MODEL_AXIS_MISMATCH"
MODEL_SIGNAL_UNIT_MISMATCH = "MODEL_SIGNAL_UNIT_MISMATCH"
_UNKNOWN_UNIT = "arbitrary"  # signal unit of an import, which does not ask for one (§2.5)
_PLSDA = "model.plsda"  # a PLS state on the class indicator matrix
EXPORTABLE_MODELS = frozenset({"model.pls", "model.pcr", "model.mlr", _PLSDA})
# R138: a package needs one T² and one Q limit in the model's own score space (DATA_MODEL §6.4)
_NO_SCORES = "its fitted state has no training scores, so the T² and Q limits are not defined"
_NOT_EXPORTABLE = {
    "model.ridge": _NO_SCORES,
    "model.lasso": _NO_SCORES,
    "model.elastic_net": _NO_SCORES,
    "model.lda": _NO_SCORES,
    "model.pca_lda": _NO_SCORES,
    "model.qda": _NO_SCORES,
    "model.knn": _NO_SCORES,
    "model.simca": "it has a T² and a Q limit per class, and a package holds one of each",
}
_CV_BLOCK = "validate.cv"
_TRANSFORM = "data.transform_columns"
_UPSTREAM_CLASSES = frozenset({"data", "preprocess", "select", "split"})
# Upstream blocks that can change the axis; behind any other block the model has the data's axis
_AXIS_BLOCKS = frozenset({"preprocess.cut", "data.select", "data.interpolate", "data.impute"})
_STATE_TYPES = frozenset({"Model", "Transform"})
_PLS_ARRAYS = ("x_mean", "x_std", "y_mean", "coefficients", "loadings", "rotations", "scores")
_NAN_HANDLING_BLOCKS = frozenset({"data.impute", "data.interpolate"})


class PackageError(ValueError):
    """The export is refused (``location``: the request field to blame) or fails."""

    def __init__(self, detail: str, location: str | None = None) -> None:
        super().__init__(detail)
        self.location = location


@dataclass(frozen=True)
class _Plan:
    doc: dict[str, Any]  # the cut pipeline as the user built it (splits included): what is run
    package_doc: dict[str, Any]  # without splits and unread metadata transforms: what is stored
    input_node: str
    dataset_id: str
    train_edge: Mapping[str, Any]  # the edge into the model node's ``spectra`` input
    lv_picker: str | None  # the validation node that chooses the LV count (search_max)


@dataclass(frozen=True)
class Prediction:
    """``table`` is the §2.10 result table; ``summary`` its ``applicability`` object;
    ``y_units`` one unit per predicted Y column, empty when the package has none;
    ``warnings`` what did not stop the prediction but may make it wrong."""

    table: dict[str, NDArray[Any]]
    summary: dict[str, Any]
    y_units: tuple[str, ...] = ()
    warnings: tuple[VibeChemWarning, ...] = ()


def _plain(doc: Mapping[str, Any], registry: Registry) -> Mapping[str, Any]:
    """``doc`` with the steps in the place of its executable groups and ``try`` values."""
    search = SearchGraph(doc, known_metas(doc, registry), registry)
    if search.is_plain:
        return doc
    compiled = compile_pipeline(doc, registry)
    codes = sorted({i.code for i in compiled.issues if i.severity == "error"})
    if compiled.resolver is None:
        raise PackageError(f"The pipeline is invalid: {', '.join(codes)}", "node_id")
    if any(m.chains for v in compiled.validations.values() for m in v.models):
        raise PackageError("Validation still chooses among combinations: use the best one first", "node_id")  # fmt: skip
    return compiled.resolver.document()


def _plan(doc: Mapping[str, Any], node_id: str, registry: Registry) -> _Plan:
    doc = _plain(doc, registry)
    nodes = {n["node_id"]: n for n in doc["nodes"]}
    node = nodes.get(node_id)
    if node is None:
        raise PackageError("Unknown node id", "node_id")
    if node["block_id"] not in EXPORTABLE_MODELS:
        why = _NOT_EXPORTABLE.get(node["block_id"], "it is not a model with T² and Q limits")
        raise PackageError(f"{node['block_id']} cannot be exported as a model package: {why}", "node_id")  # fmt: skip
    keep = ancestors(doc["edges"], node_id)
    sources: list[str] = []
    for nid in keep - {node_id}:
        block_id = nodes[nid]["block_id"]
        block_class = registry.meta(block_id).block_class if block_id in registry else None
        if block_class not in _UPSTREAM_CLASSES:
            raise PackageError(f"{block_id} upstream of the model cannot be packaged", "node_id")
        if block_id == DATASET_BLOCK:
            sources.append(nid)
        elif _changes_y(nodes[nid], registry):
            # a y-scaler needs Y at prediction and moves the Y range into scaled units
            raise PackageError("A block that scales Y upstream of the model cannot be packaged", "node_id")  # fmt: skip
        elif block_class != "split" and _draws_again(registry.get(block_id)):
            raise PackageError(f"{block_id} is random: the package would not repeat its draw", "node_id")  # fmt: skip
    if len(sources) != 1:
        raise PackageError("The model needs exactly one data source node upstream", "node_id")
    cut: dict[str, Any] = {
        **doc,
        "nodes": [n for n in doc["nodes"] if n["node_id"] in keep],
        "edges": [e for e in doc["edges"] if e["to_node"] in keep],
    }
    edges: list[dict[str, Any]] = list(cut["edges"])
    splits = {n for n in keep if registry.meta(nodes[n]["block_id"]).block_class == "split"}
    dropped = splits | _unread_transforms([nodes[n] for n in keep - splits], registry)
    for nid in dropped:
        fed = [e for e in edges if e["to_node"] == nid]
        outs = [e for e in edges if e["from_node"] == nid]
        if len(fed) != 1 or (nid in splits and any(e["from_port"] != "train" for e in outs)):
            raise PackageError("A split upstream of the model may only feed it its train rows", "node_id")  # fmt: skip
        wired = fed[0]
        edges = [e for e in edges if e is not wired and e not in outs]
        edges += [
            {**e, "from_node": wired["from_node"], "from_port": wired["from_port"]} for e in outs
        ]
    package_doc = {
        **cut,
        "nodes": [n for n in cut["nodes"] if n["node_id"] not in dropped],
        "edges": edges,
    }
    fed = [e for e in cut["edges"] if e["to_node"] == node_id and e["to_port"] == "spectra"]
    dataset_id = nodes[sources[0]].get("params", {}).get("dataset_id")
    if len(fed) != 1 or not isinstance(dataset_id, str) or not dataset_id:
        raise PackageError("The model needs one spectra input and a data source with a dataset", "node_id")  # fmt: skip
    train_edge = fed[0]
    picker = _lv_picker(doc, node, nodes, registry)
    if picker is not None:  # run the validation too: it chooses the LV count, for this model only
        wires = [e for e in doc["edges"] if e["to_node"] != picker or e["to_port"] != "model" or e["from_node"] == node_id]  # fmt: skip
        run_keep = ancestors(wires, picker)
        cut = {
            **doc,
            "nodes": [_choosing(n) if n["node_id"] == picker else n for n in doc["nodes"] if n["node_id"] in run_keep],
            "edges": [e for e in wires if e["to_node"] in run_keep],
        }  # fmt: skip
    return _Plan(cut, package_doc, sources[0], dataset_id, train_edge, picker)


def _choosing(node: Mapping[str, Any]) -> Mapping[str, Any]:
    """Validation node ``node`` with only the tests that decide the LV count: the first one,
    and a ``test_set``, whose rows it does not see."""
    if node["block_id"] != VALIDATION:
        return node
    [node] = with_test_text({"nodes": [node]})["nodes"]
    text = node.get("params", {}).get("tests")
    if text is None:
        return node
    first, *rest = parse_tests(text)
    kept = [t.to_json() for t in (first, *(t for t in rest if t.type == "test_set"))]
    plain = {k: v for k, v in node.items() if k != "tests"}
    return {**plain, "params": {**node["params"], "tests": dump_tests(kept)}}


def _lv_picker(
    doc: Mapping[str, Any], node: Mapping[str, Any], nodes: Mapping[str, Any], registry: Registry
) -> str | None:
    """The node that picks a ``search_max`` model's LV count (RISKS R141): the
    ``validate.validation`` node the model is wired into, whose first test decides, or else its
    ``validate.cv`` node.

    In ``search_max`` mode ``n_components`` is only the most the search tries, so the
    model's own state holds too many components; ``None`` for a fixed count.
    """
    default = getattr(registry.get(node["block_id"]).params_type(), "n_components_mode", "fixed")
    if node.get("params", {}).get("n_components_mode", default) != "search_max":
        return None
    wired = [
        e["to_node"]
        for e in doc["edges"]
        if e["from_node"] == node["node_id"] and e["from_port"] == "model"
    ]
    pickers = {n for n in wired if nodes[n]["block_id"] == VALIDATION} or {
        n for n in wired if nodes[n]["block_id"] == _CV_BLOCK
    }
    if len(pickers) != 1:
        raise PackageError(
            "n_components_mode is search_max: wire the model into one validate.validation to pick "
            "the LV count, or set n_components_mode to fixed",
            "node_id",
        )
    return pickers.pop()


def _param(node: Mapping[str, Any], name: str, registry: Registry) -> Any:
    """The stored value of a parameter, or else the block's default (``None``: it has none)."""
    default = getattr(registry.get(node["block_id"]).params_type(), name, None)
    return node.get("params", {}).get(name, default)


def _changes_y(node: Mapping[str, Any], registry: Registry) -> bool:
    return _param(node, "target", registry) == "y"


def _names(value: object) -> set[str]:
    return {name.strip() for name in str(value).split(",")}


def _unread_transforms(nodes: list[Mapping[str, Any]], registry: Registry) -> set[str]:
    """The ``data.transform_columns`` nodes of metadata, which new spectra need not have.

    Empty when another node computes X from a column they write: a package without them
    would predict from the raw column.
    """
    transforms: set[str] = set()
    written: set[str] = set()
    read: set[str] = set()
    for node in nodes:
        if node["block_id"] == _TRANSFORM and _param(node, "target", registry) == "metadata":
            transforms.add(node["node_id"])
            names = _names(_param(node, "columns", registry))
            if not _param(node, "overwrite", registry):
                names = {f"{name}_{_param(node, 'method', registry)}" for name in names}
            written |= names
        elif _param(node, "method", registry) == "attribute":  # preprocess.normalise
            read.add(str(_param(node, "attribute", registry)))
        elif _param(node, "group_by", registry) == "metadata":  # data.average
            read |= _names(_param(node, "group_column", registry))
    return set() if read & written else transforms


def _draws_again(block: type[Block]) -> bool:
    """Whether a prediction would draw random numbers: a draw made in ``fit`` is in the state."""
    return "rng" in inspect.signature(block.apply).parameters


def check_exportable(doc: Mapping[str, Any], node_id: str, registry: Registry | None = None) -> str:
    """The ``dataset_id`` the export needs; ``PackageError`` when ``node_id`` cannot be exported."""
    return _plan(doc, node_id, registry or default_registry()).dataset_id


def build_package(
    doc: Mapping[str, Any],
    node_id: str,
    data: SpectralDataset,
    *,
    name: str,
    registry: Registry | None = None,
    confidence: float = 0.95,
    seed: int = 0,
    executor: Executor | None = None,
) -> ModelPackage:
    """Run ``doc`` (a pipeline document, §2.6) on ``data`` up to ``node_id`` and package it.

    Raises ``PackageError`` when the node cannot be exported or the run fails.
    """
    registry = registry or default_registry()
    if not 0.5 < confidence < 1:
        raise PackageError("confidence must be above 0.5 and below 1")
    plan = _plan(doc, node_id, registry)
    try:
        run = Pipeline(plan.doc, registry).run(
            {plan.dataset_id: data}, seed=seed, executor=executor
        )
    except PipelineInvalid as exc:
        raise PackageError(str(exc)) from exc
    if run.status != "succeeded":
        first = next(iter(run.errors.items()), None)
        raise PackageError(f"The run {run.status}" + ("" if first is None else f": {first[0]}: {first[1]!r}"))  # fmt: skip
    nodes: list[dict[str, Any]] = []
    entries: list[StateEntry] = []
    states: list[State] = []
    # Step 1: a search_max model is packaged cut to the LV count that validation chose, fitted
    # on all rows the graph gives it (a test_set inside the validation node holds none back)
    state = run.state(node_id)
    if plan.lv_picker is not None:
        chosen = cast(State, run.output(plan.lv_picker, "model"))
        state = truncate(state, cast(int, chosen.values["n_components"]))
    for node in plan.package_doc["nodes"]:
        meta = registry.meta(node["block_id"])
        nodes.append({**node, "block_version": meta.version})
        if meta.fitted:
            entries.append(StateEntry(node_id=node["node_id"], block_id=meta.block_id, block_version=meta.version))  # fmt: skip
            states.append(state if node["node_id"] == node_id else run.state(node["node_id"]))
    train = cast(
        SpectralDataset, run.output(plan.train_edge["from_node"], plan.train_edge["from_port"])
    )
    model_block = next(n["block_id"] for n in nodes if n["node_id"] == node_id)
    if model_block != _PLSDA and train.y_units:  # R150 d: kept with the model's y_columns
        index = [e.node_id for e in entries].index(node_id)
        states[index] = State(
            {**state.values, "y_units": list(train.y_units)},
            dict(state.arrays),
            fitted_rows=state.fitted_rows,
        )
    now = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        # canvas groups, frames and annotations name/decorate the whole pipeline: the package keeps none (ADR-012)
        pipeline = PipelineFile.model_validate_json(
            json.dumps(
                {
                    **plan.package_doc,
                    "format_version": 3,
                    "nodes": nodes,
                    "groups": [],
                    "frames": [],
                    "annotations": [],
                }
            )
        )
        manifest = ModelManifest(
            format_version=1,
            name=name,
            vibechem_version=__version__,
            trained_at=now,
            pipeline=pipeline,
            states=tuple(entries),
            seed=seed,
            applicability=_applicability(
                state, train, data, node_id, plan.input_node, confidence, model_block
            ),
        )
    except ValidationError as exc:
        raise PackageError(f"The package is not valid: {exc.errors()[0]['msg']}") from None
    package = ModelPackage(manifest, states)
    try:  # R136: a package that predict would refuse is refused here, before it is saved
        _check(package, registry)
    except FormatError as exc:
        raise PackageError(f"The package could not predict: {exc.params.get('detail')}") from None
    return package


def _applicability(
    state: State, train: SpectralDataset, data: SpectralDataset, model_node: str, input_node: str,
    confidence: float, model_block: str,
) -> Applicability:  # fmt: skip
    a = state.arrays
    n, n_lv = a["scores"].shape
    y_columns = tuple(cast(list[str], state.values["y_columns"]))
    if model_block == _PLSDA:  # its Y is the class indicator matrix
        y_min, y_max = (0.0,) * len(y_columns), (1.0,) * len(y_columns)
    elif train.y is None:
        raise PackageError("The model's training data has no Y")
    else:
        y_min = tuple(map(float, train.y.min(axis=0)))
        y_max = tuple(map(float, train.y.max(axis=0)))
    x0 = (train.X - a["x_mean"]) / a["x_std"]
    # Step 1: T² limit for new rows, as explore.pca t2_limit_new, on the PLS scores
    variance = (a["scores"] ** 2).sum(axis=0) / (n - 1)
    used = int((variance > 0).sum())
    if used == 0:
        raise PackageError("No PLS components have non-zero variance: cannot compute T² limit")
    if n <= used:
        raise PackageError(
            "Too few training rows for a T² limit: "
            f"need more training rows (n={n}) than used components (used={used})"
        )
    if train.n_samples != n:
        raise PackageError("The stored scores do not belong to the training rows")
    f = float(stats.f.ppf(confidence, used, n - used))  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]
    t2_limit = used * (n - 1) * (n + 1) / (n * (n - used)) * f
    # Step 2: Q limit from the eigenvalues of the residual covariance of the training X
    residual = x0 - a["scores"] @ a["loadings"].T
    singular = np.linalg.svd(residual, compute_uv=False)
    noise = float(np.linalg.norm(x0)) * max(x0.shape) * np.finfo(np.float64).eps
    eigenvalues = singular[singular > noise] ** 2 / (n - 1)
    if eigenvalues.size == 0:
        if n_lv < x0.shape[1]:
            # Zero training residual with fewer than p components (A = n - 1 < p): new rows
            # can still leave X's span, so a missing Q limit would hide them (DATA_MODEL §6.4)
            raise PackageError(
                "The model leaves no residual in the training X but its components do not span X: "
                "no Q limit; use fewer components"
            )
        q_limit, approximated = None, False  # all p components span X (MLR): Q is 0 by construction
    else:
        with WARNINGS_LOCK, warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            q_limit = _q_limit(eigenvalues, confidence)
        approximated = any(isinstance(w.message, VibeChemWarning) for w in caught)
    return Applicability(
        model_node=model_node, input_node=input_node, n_train=n, n_components=n_lv,
        confidence=confidence, axis=AxisSpec(unit=data.axis.unit, values=tuple(map(float, data.axis.values))),
        signal_unit=data.signal_unit,
        y_columns=y_columns, y_min=y_min, y_max=y_max,
        t2_limit=t2_limit, q_limit=q_limit, q_limit_approximated=approximated,
    )  # fmt: skip


def _describe(axis: Axis | AxisSpec) -> str:
    values = axis.values
    return f"{len(values)} points, {values[0]:g} to {values[-1]:g} {axis.unit}"


def _invalid(reason: str, **params: str | int) -> FormatError:
    return fail(MODEL_PACKAGE_INVALID, reason, **params)


def _check(package: ModelPackage, registry: Registry) -> Applicability:
    """The manifest's applicability, after checking the package is usable for prediction."""
    m = package.manifest
    ad = m.applicability
    if ad is None:
        raise _invalid("applicability", detail="the package has no applicability domain")
    if ad.signal_unit is None:  # written before 0.2.0: the data's unit cannot be checked (#228)
        raise _invalid(
            "applicability", detail="the package has no signal_unit; export the model again"
        )
    doc = m.pipeline.model_dump(mode="json")
    try:
        issues = [i for i in Pipeline(doc, registry).validate() if i.severity == "error"]
    except ValueError as exc:
        raise _invalid("pipeline", detail=str(exc)[:200]) from None
    if issues:
        raise _invalid("pipeline", detail=", ".join(sorted({i.code for i in issues}))[:200])
    nodes = {n["node_id"]: n["block_id"] for n in doc["nodes"]}
    if nodes.get(ad.input_node) != DATASET_BLOCK or nodes.get(ad.model_node) not in EXPORTABLE_MODELS:  # fmt: skip
        raise _invalid("applicability", detail="model_node or input_node is not in the pipeline")
    allowed = _UPSTREAM_CLASSES - {"split"}  # a package holds no split block
    if set(nodes) != ancestors(doc["edges"], ad.model_node) or any(
        registry.meta(b).block_class not in allowed and nid != ad.model_node
        for nid, b in nodes.items()
    ):
        raise _invalid("pipeline", detail="the nodes are not the model and its data/preprocess/select inputs")  # fmt: skip
    if any(_changes_y(n, registry) for n in doc["nodes"] if n["node_id"] != ad.model_node):
        raise _invalid("pipeline", detail="a block scaling Y upstream of the model cannot be used")
    if sum(e["to_node"] == ad.model_node and e["to_port"] == "spectra" for e in doc["edges"]) != 1:
        raise _invalid("pipeline", detail="the model needs exactly one spectra input")
    fitted = {nid for nid, b in nodes.items() if registry.meta(b).fitted}
    if fitted != {s.node_id for s in m.states}:
        raise _invalid("state", index=0, detail="the states do not match the fitted nodes")
    index = [s.node_id for s in m.states].index(ad.model_node)
    state = package.states[index]
    # The model's own axis: the data's, unless a block in between can change it (R136)
    k, n_lv = len(ad.y_columns), ad.n_components
    own_axis = state.arrays.get("axis")
    if own_axis is None or own_axis.ndim != 1:
        raise _invalid("state", index=index, detail="the model has no axis")
    p = own_axis.size
    can_change = any(b in _AXIS_BLOCKS or registry.meta(b).block_class == "select" for b in nodes.values())  # fmt: skip
    if p != len(ad.axis.values) and not can_change:
        raise _invalid("state", index=index, detail="the model axis does not fit the applicability domain")  # fmt: skip
    if ad.q_limit is None and n_lv != p:
        raise _invalid(
            "state", index=index, detail="q_limit is null but the components do not span X"
        )
    shapes = {"x_mean": (p,), "x_std": (p,), "y_mean": (k,), "coefficients": (p, k),
              "loadings": (p, n_lv), "rotations": (p, n_lv), "scores": (ad.n_train, n_lv)}  # fmt: skip
    bad = [
        name for name in _PLS_ARRAYS
        if name not in state.arrays or state.arrays[name].shape != shapes[name]
    ]  # fmt: skip
    if bad or state.values.get("y_columns") != list(ad.y_columns):
        detail = f"arrays {bad} do not fit the applicability domain" if bad else "y_columns differ"
        raise _invalid("state", index=index, detail=detail)
    if nodes[ad.model_node] == _PLSDA and state.values.get("classes") != list(ad.y_columns):
        raise _invalid("state", index=index, detail="classes differ from y_columns")
    units = cast(object, state.values.get("y_units", [""] * k))
    if (
        not isinstance(units, list)
        or len(cast(list[object], units)) != k
        or not all(isinstance(u, str) for u in cast(list[object], units))
    ):
        raise _invalid("state", index=index, detail="y_units is not one string per y column")
    arrays = state.arrays
    finite = all(np.isfinite(arrays[name]).all() for name in _PLS_ARRAYS)
    if not (finite and (arrays["x_std"] > 0).all() and (arrays["scores"] ** 2).sum() > 0):
        raise _invalid("state", index=index, detail="arrays are not finite, x_std is not above 0, or the scores are zero")  # fmt: skip
    return ad


def fits_axis(ad: Applicability, axis: Axis) -> bool:
    """True when ``axis`` is the one the package was trained on, within the tolerance."""
    return (
        axis.unit == ad.axis.unit
        and axis.p == len(ad.axis.values)
        and bool(np.allclose(axis.values, ad.axis.values, rtol=1e-6, atol=1e-12))
    )


# What chose the training rows: predictions are made for every row of the new data.
_ALL_ROWS: Mapping[str, Mapping[str, object]] = {
    "data.select": {
        "row_sample_ids": "", "filter_column": "", "filter_values": "", "drop_missing_y": False,
    },
}  # fmt: skip


def predict(
    package: ModelPackage, data: SpectralDataset, registry: Registry | None = None
) -> Prediction:
    """Predict ``data`` with ``package`` and flag the rows outside its applicability domain.

    Raises ``FormatError``: ``MODEL_AXIS_MISMATCH`` for another axis,
    ``MODEL_SIGNAL_UNIT_MISMATCH`` for another signal unit, ``MODEL_PACKAGE_INVALID``
    for a package that cannot be used. ``arbitrary`` is an unknown unit: against a named
    one, the mismatch is a warning of the result, and so is a block before the model that is
    installed in another version: the model learnt from the numbers of the old one.
    """
    registry = registry or default_registry()
    ad = _check(package, registry)
    doc = package.manifest.pipeline.model_dump(mode="json")
    for node in doc["nodes"]:
        node["params"].update(_ALL_ROWS.get(node["block_id"], {}))
    nodes_by_id = {n["node_id"]: n["block_id"] for n in doc["nodes"]}
    model_block_id = nodes_by_id.get(ad.model_node)
    if model_block_id not in EXPORTABLE_MODELS:
        raise FormatError(
            MODEL_PACKAGE_INVALID,
            {
                "reason": "pipeline",
                "detail": f"Predict requires a PLS, PCR, MLR or PLS-DA model, got {model_block_id}",
            },
        )
    expected = Axis(ad.axis.values, ad.axis.unit)
    if not fits_axis(ad, data.axis):
        raise FormatError(
            MODEL_AXIS_MISMATCH, {"expected": _describe(expected), "found": _describe(data.axis)}
        )
    noted: list[VibeChemWarning] = []
    if data.signal_unit != ad.signal_unit:
        units: dict[str, ErrorParam] = {
            "expected": str(ad.signal_unit),
            "found": data.signal_unit,
        }
        if _UNKNOWN_UNIT not in units.values():
            raise FormatError(MODEL_SIGNAL_UNIT_MISMATCH, units)
        noted.append(VibeChemWarning(MODEL_SIGNAL_UNIT_MISMATCH, units))
        _log.warning("prediction with an unknown signal unit: %s", noted[0])
    if np.isinf(data.X).any():
        raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
    if np.isnan(data.X).any():
        consumers = [
            nodes_by_id[e["to_node"]]
            for e in doc["edges"]
            if e["from_node"] == ad.input_node
            and e["from_port"] == "spectra"
            and e["to_node"] in nodes_by_id
        ]
        if not consumers or not all(bid in _NAN_HANDLING_BLOCKS for bid in consumers):
            raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
    try:
        states = {
            s.node_id: st for s, st in zip(package.manifest.states, package.states, strict=True)
        }
        # the axis matched within the tolerance: use the stored one, so that a cut limit on an
        # axis point keeps the same points as in training
        outputs = _apply_nodes(doc, states, data.with_X(data.X, axis=expected), registry)
        model_in = next(
            e for e in doc["edges"] if e["to_node"] == ad.model_node and e["to_port"] == "spectra"
        )
        x = cast(SpectralDataset, outputs[model_in["from_node"], model_in["from_port"]])
        table = dict(cast(Mapping[str, NDArray[Any]], outputs[ad.model_node, "predictions"]))
        model = states[ad.model_node]
        pls = model.arrays

        # Step 3: T² and Q of the new rows in PLS score space
        x0 = (x.X - pls["x_mean"]) / pls["x_std"]
        scores = x0 @ pls["rotations"]
        variance = (pls["scores"] ** 2).sum(axis=0) / (ad.n_train - 1)
        live = variance > 0
        t2 = (scores[:, live] ** 2 / variance[live]).sum(axis=1)
        q = ((x0 - scores @ pls["loadings"].T) ** 2).sum(axis=1)
        if model_block_id == _PLSDA:  # a class score has no Y range to leave; only NaN is outside
            inside = np.isfinite(np.column_stack([table[f"score_{c}"] for c in ad.y_columns]))
        else:
            pred = np.column_stack([table[f"y_pred_{c}"] for c in ad.y_columns])
            inside = (pred >= np.array(ad.y_min)) & (pred <= np.array(ad.y_max))  # NaN is outside
        outside_y = np.logical_not(inside.all(axis=1))
        outside_q = (
            np.zeros(q.shape, dtype=bool) if ad.q_limit is None else np.logical_not(q <= ad.q_limit)
        )
        table |= {"t2": t2, "q": q, "outside_t2": np.logical_not(t2 <= ad.t2_limit), "outside_q": outside_q,
                  "outside_y_range": outside_y}  # fmt: skip
        summary = {
            "n_samples": x.n_samples,
            "n_outside_t2": int(table["outside_t2"].sum()),
            "n_outside_q": int(table["outside_q"].sum()),
            "axis_check": "ok",
            "y_range_warning": bool(outside_y.any()),
        }
        y_units = tuple(cast(list[str], model.values.get("y_units", [])))
        return Prediction(table, summary, y_units, (*noted, *_changed_blocks(doc, ad, registry)))
    except VibeChemError:
        raise
    except Exception as exc:  # noqa: BLE001  (a hostile state can make any block fail; this is the package boundary)
        _log.warning("package prediction failed", exc_info=True)
        raise _invalid("state", index=0, detail=repr(exc)[:200]) from None


def _changed_blocks(
    doc: Mapping[str, Any], ad: Applicability, registry: Registry
) -> list[VibeChemWarning]:
    """One warning per block type before the model that has changed since the file was written.
    The data block does nothing here, and the model predicts with its stored coefficients."""
    found = {
        issue.params["block_id"]: VibeChemWarning(issue.code, issue.params)
        for issue in Pipeline(doc, registry).validate()
        if issue.code == PIPELINE_BLOCK_VERSION_CHANGED
        and issue.node_id not in (ad.model_node, ad.input_node)
    }
    return list(found.values())


def _apply_nodes(
    doc: Mapping[str, Any], states: Mapping[str, State], data: SpectralDataset, registry: Registry
) -> dict[tuple[str, str], object]:
    """Every node's data outputs by ``(node_id, port_id)``, the data source replaced by ``data``."""
    nodes = {n["node_id"]: n for n in doc["nodes"]}
    into: dict[str, list[Mapping[str, Any]]] = {nid: [] for nid in nodes}
    for e in doc["edges"]:
        into[e["to_node"]].append(e)
    order = graphlib.TopologicalSorter(
        {nid: {e["from_node"] for e in edges} for nid, edges in into.items()}
    ).static_order()
    out: dict[tuple[str, str], object] = {}
    for nid in order:
        node, block_id = nodes[nid], nodes[nid]["block_id"]
        if block_id == DATASET_BLOCK:
            out[nid, "spectra"] = data
            continue
        block, meta = registry.get(block_id)(), registry.meta(block_id)
        kinds = {p.port_id: p.port_type for p in meta.inputs}
        kwargs: dict[str, Any] = {
            e["to_port"]: states[e["from_node"]]
            if kinds[e["to_port"]] in _STATE_TYPES
            else out[e["from_node"], e["from_port"]]
            for e in into[nid]
        }
        if meta.fitted:
            kwargs["state"] = states[nid]
        if "rng" in inspect.signature(block.apply).parameters:
            kwargs["rng"] = np.random.default_rng(0)
        params = cast(Any, parse_params(block.params_type, node.get("params", {})))  # pyright: ignore[reportUnknownVariableType]
        index = [i for i, s in enumerate(states) if s == nid]
        try:
            with WARNINGS_LOCK:  # its warnings must not land in another thread's record
                result: Any = block.apply(**kwargs, params=params)
        except VibeChemError as exc:
            if exc.code != BLOCK_INPUT_AXIS_MISMATCH:
                raise
            # the raw axis is the training one, so the states do not fit each other (R136)
            raise _invalid("state", index=index[0] if index else 0, detail=f"{nid}: {dict(exc.params)}"[:200]) from None  # fmt: skip
        except (KeyError, IndexError, TypeError, ValueError, np.linalg.LinAlgError) as exc:
            raise _invalid("state", index=index[0] if index else 0, detail=repr(exc)[:200]) from None  # fmt: skip
        ports = output_names(Task("", "", "run", ()), meta)
        values = dict(result) if len(ports) > 1 else dict.fromkeys(ports, result)
        out |= {(nid, port): value for port, value in values.items()}
    return out
