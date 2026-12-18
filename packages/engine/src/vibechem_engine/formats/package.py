# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/formats/package.py
"""Build a model package from a pipeline and predict with it (DATA_MODEL.md §6.4, §2.10; T6.13a).

:func:`build_package` runs the pipeline up to a PLS node, keeps the node and everything
upstream of it (a split block is replaced by a wire from its input to its ``train``
consumers) with its fitted states, and computes the applicability domain in PLS score
space. :func:`predict` replaces the data source node by new data, runs the nodes in graph
order with the stored states and flags every row outside the T² or Q limit. It trusts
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

from vibechem_core.block import Block, State, parse_params
from vibechem_core.blocks import default_registry
from vibechem_core.blocks.explore.pca import _q_limit  # pyright: ignore[reportPrivateUsage]
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, VibeChemError, VibeChemWarning
from vibechem_core.registry import Registry
from vibechem_engine import __version__
from vibechem_engine.compiler import Task
from vibechem_engine.compiler.leakage import ancestors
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
from vibechem_engine.pipeline import DATASET_BLOCK, Pipeline
from vibechem_engine.runners.cached import output_names

__all__ = [
    "MODEL_AXIS_MISMATCH",
    "MODEL_SIGNAL_UNIT_MISMATCH",
    "PackageError",
    "Prediction",
    "build_package",
    "check_exportable",
    "predict",
]

_log = logging.getLogger(__name__)

MODEL_AXIS_MISMATCH = "MODEL_AXIS_MISMATCH"
MODEL_SIGNAL_UNIT_MISMATCH = "MODEL_SIGNAL_UNIT_MISMATCH"
EXPORTABLE_MODELS = frozenset({"model.pls", "model.pcr", "model.mlr"})
_CV_BLOCK = "validate.cv"
_UPSTREAM_CLASSES = frozenset({"data", "preprocess", "split"})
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
    package_doc: dict[str, Any]  # the cut pipeline without split blocks: what is stored
    input_node: str
    dataset_id: str
    train_edge: Mapping[str, Any]  # the edge into the model node's ``spectra`` input
    lv_picker: str | None  # the validate.cv node whose ``model`` output is packaged (search_max)


@dataclass(frozen=True)
class Prediction:
    """``table`` is the §2.10 result table; ``summary`` its ``applicability`` object."""

    table: dict[str, NDArray[Any]]
    summary: dict[str, Any]


def _plan(doc: Mapping[str, Any], node_id: str, registry: Registry) -> _Plan:
    nodes = {n["node_id"]: n for n in doc["nodes"]}
    node = nodes.get(node_id)
    if node is None:
        raise PackageError("Unknown node id", "node_id")
    if node["block_id"] not in EXPORTABLE_MODELS:
        raise PackageError(f"{node['block_id']} cannot be exported as a model package", "node_id")
    keep = ancestors(doc["edges"], node_id)
    sources: list[str] = []
    for nid in keep - {node_id}:
        block_id = nodes[nid]["block_id"]
        block_class = registry.meta(block_id).block_class if block_id in registry else None
        if block_class not in _UPSTREAM_CLASSES:
            raise PackageError(f"{block_id} upstream of the model cannot be packaged", "node_id")
        if block_id == DATASET_BLOCK:
            sources.append(nid)
        elif nodes[nid].get("params", {}).get("target") == "y":
            # a y-scaler needs Y at prediction and moves the Y range into scaled units
            raise PackageError("A block that scales Y upstream of the model cannot be packaged", "node_id")  # fmt: skip
        elif block_class != "split" and _takes_rng(registry.get(block_id)):
            raise PackageError(f"{block_id} is random: the package would not repeat its draw", "node_id")  # fmt: skip
    if len(sources) != 1:
        raise PackageError("The model needs exactly one data source node upstream", "node_id")
    cut: dict[str, Any] = {
        **doc,
        "nodes": [n for n in doc["nodes"] if n["node_id"] in keep],
        "edges": [e for e in doc["edges"] if e["to_node"] in keep],
    }
    edges: list[dict[str, Any]] = list(cut["edges"])
    for nid in [n for n in keep if registry.meta(nodes[n]["block_id"]).block_class == "split"]:
        fed = [e for e in edges if e["to_node"] == nid]
        outs = [e for e in edges if e["from_node"] == nid]
        if len(fed) != 1 or any(e["from_port"] != "train" for e in outs):
            raise PackageError("A split upstream of the model may only feed it its train rows", "node_id")  # fmt: skip
        wired = fed[0]
        edges = [e for e in edges if e is not wired and e not in outs]
        edges += [
            {**e, "from_node": wired["from_node"], "from_port": wired["from_port"]} for e in outs
        ]
    package_doc = {
        **cut,
        "nodes": [n for n in cut["nodes"] if registry.meta(n["block_id"]).block_class != "split"],
        "edges": edges,
    }
    fed = [e for e in cut["edges"] if e["to_node"] == node_id and e["to_port"] == "spectra"]
    dataset_id = nodes[sources[0]].get("params", {}).get("dataset_id")
    if len(fed) != 1 or not isinstance(dataset_id, str) or not dataset_id:
        raise PackageError("The model needs one spectra input and a data source with a dataset", "node_id")  # fmt: skip
    train_edge = fed[0]
    picker = _lv_picker(doc, node, nodes, registry)
    if picker is not None:  # run the CV too: its model output is the one at the chosen LV count
        run_keep = ancestors(doc["edges"], picker)
        cut = {
            **doc,
            "nodes": [n for n in doc["nodes"] if n["node_id"] in run_keep],
            "edges": [e for e in doc["edges"] if e["to_node"] in run_keep],
        }
    return _Plan(cut, package_doc, sources[0], dataset_id, train_edge, picker)


def _lv_picker(
    doc: Mapping[str, Any], node: Mapping[str, Any], nodes: Mapping[str, Any], registry: Registry
) -> str | None:
    """The ``validate.cv`` node that picks a ``search_max`` model's LV count (RISKS R141).

    In ``search_max`` mode ``n_components`` is only the most the search tries, so the
    model's own state holds too many components; ``None`` for a fixed count.
    """
    default = getattr(registry.get(node["block_id"]).params_type(), "n_components_mode", "fixed")
    if node.get("params", {}).get("n_components_mode", default) != "search_max":
        return None
    pickers = {
        e["to_node"]
        for e in doc["edges"]
        if e["from_node"] == node["node_id"]
        and e["from_port"] == "model"
        and nodes[e["to_node"]]["block_id"] == _CV_BLOCK
    }
    if len(pickers) != 1:
        raise PackageError(
            "n_components_mode is search_max: wire the model into one validate.cv to pick "
            "the LV count, or set n_components_mode to fixed",
            "node_id",
        )
    return pickers.pop()


def _takes_rng(block: type[Block]) -> bool:
    return any("rng" in inspect.signature(m).parameters for m in (block.fit, block.apply))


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
    run = Pipeline(plan.doc, registry).run({plan.dataset_id: data}, seed=seed, executor=executor)
    if run.status != "succeeded":
        first = next(iter(run.errors.items()), None)
        raise PackageError(f"The run {run.status}" + ("" if first is None else f": {first[0]}: {first[1]!r}"))  # fmt: skip
    nodes: list[dict[str, Any]] = []
    entries: list[StateEntry] = []
    states: list[State] = []
    # Step 1: a search_max model is packaged as its CV refit, cut to the LV count CV chose
    state = (
        run.state(node_id)
        if plan.lv_picker is None
        else cast(State, run.output(plan.lv_picker, "model"))
    )
    for node in plan.package_doc["nodes"]:
        meta = registry.meta(node["block_id"])
        nodes.append({**node, "block_version": meta.version})
        if meta.fitted:
            entries.append(StateEntry(node_id=node["node_id"], block_id=meta.block_id, block_version=meta.version))  # fmt: skip
            states.append(state if node["node_id"] == node_id else run.state(node["node_id"]))
    train = cast(
        SpectralDataset, run.output(plan.train_edge["from_node"], plan.train_edge["from_port"])
    )
    now = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        # canvas groups and frames name nodes of the whole pipeline: the package keeps none (ADR-012)
        pipeline = PipelineFile.model_validate_json(
            json.dumps({**plan.package_doc, "nodes": nodes, "groups": [], "frames": []})
        )
        manifest = ModelManifest(
            format_version=1,
            name=name,
            vibechem_version=__version__,
            trained_at=now,
            pipeline=pipeline,
            states=tuple(entries),
            applicability=_applicability(
                state, train, data, node_id, plan.input_node, confidence
            ),
        )
    except ValidationError as exc:
        raise PackageError(f"The package is not valid: {exc.errors()[0]['msg']}") from None
    return ModelPackage(manifest, states)


def _applicability(
    state: State, train: SpectralDataset, data: SpectralDataset, model_node: str, input_node: str,
    confidence: float,
) -> Applicability:  # fmt: skip
    a = state.arrays
    n, n_lv = a["scores"].shape
    if train.y is None:
        raise PackageError("The model's training data has no Y")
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
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            q_limit = _q_limit(eigenvalues, confidence)
        approximated = any(isinstance(w.message, VibeChemWarning) for w in caught)
    return Applicability(
        model_node=model_node, input_node=input_node, n_train=n, n_components=n_lv,
        confidence=confidence, axis=AxisSpec(unit=data.axis.unit, values=tuple(map(float, data.axis.values))),
        signal_unit=data.signal_unit,
        y_columns=tuple(cast(list[str], state.values["y_columns"])),
        y_min=tuple(map(float, train.y.min(axis=0))), y_max=tuple(map(float, train.y.max(axis=0))),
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
        raise _invalid("pipeline", detail="the nodes are not the model and its data/preprocess inputs")  # fmt: skip
    if any(
        n.get("params", {}).get("target") == "y"
        for n in doc["nodes"]
        if n["node_id"] != ad.model_node
    ):
        raise _invalid("pipeline", detail="a block scaling Y upstream of the model cannot be used")
    if sum(e["to_node"] == ad.model_node and e["to_port"] == "spectra" for e in doc["edges"]) != 1:
        raise _invalid("pipeline", detail="the model needs exactly one spectra input")
    fitted = {nid for nid, b in nodes.items() if registry.meta(b).fitted}
    if fitted != {s.node_id for s in m.states}:
        raise _invalid("state", index=0, detail="the states do not match the fitted nodes")
    index = [s.node_id for s in m.states].index(ad.model_node)
    state = package.states[index]
    p, k, n_lv = len(ad.axis.values), len(ad.y_columns), ad.n_components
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
    arrays = state.arrays
    finite = all(np.isfinite(arrays[name]).all() for name in _PLS_ARRAYS)
    if not (finite and (arrays["x_std"] > 0).all() and (arrays["scores"] ** 2).sum() > 0):
        raise _invalid("state", index=index, detail="arrays are not finite, x_std is not above 0, or the scores are zero")  # fmt: skip
    return ad


def predict(
    package: ModelPackage, data: SpectralDataset, registry: Registry | None = None
) -> Prediction:
    """Predict ``data`` with ``package`` and flag the rows outside its applicability domain.

    Raises ``FormatError``: ``MODEL_AXIS_MISMATCH`` for another axis,
    ``MODEL_SIGNAL_UNIT_MISMATCH`` for another signal unit, ``MODEL_PACKAGE_INVALID``
    for a package that cannot be used.
    """
    registry = registry or default_registry()
    ad = _check(package, registry)
    doc = package.manifest.pipeline.model_dump(mode="json")
    nodes_by_id = {n["node_id"]: n["block_id"] for n in doc["nodes"]}
    model_block_id = nodes_by_id.get(ad.model_node)
    if model_block_id not in EXPORTABLE_MODELS:
        raise FormatError(
            MODEL_PACKAGE_INVALID,
            {
                "reason": "pipeline",
                "detail": f"Predict requires a PLS, PCR or MLR regression model, got {model_block_id}",
            },
        )
    expected = Axis(ad.axis.values, ad.axis.unit)
    same = (
        data.axis.unit == expected.unit
        and data.axis.p == expected.p
        and bool(np.allclose(data.axis.values, expected.values, rtol=1e-6, atol=1e-12))
    )
    if not same:
        raise FormatError(
            MODEL_AXIS_MISMATCH, {"expected": _describe(expected), "found": _describe(data.axis)}
        )
    if data.signal_unit != ad.signal_unit:
        raise FormatError(
            MODEL_SIGNAL_UNIT_MISMATCH, {"expected": str(ad.signal_unit), "found": data.signal_unit}
        )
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
        outputs = _apply_nodes(doc, states, data, registry)
        model_in = next(
            e for e in doc["edges"] if e["to_node"] == ad.model_node and e["to_port"] == "spectra"
        )
        x = cast(SpectralDataset, outputs[model_in["from_node"], model_in["from_port"]])
        table = dict(cast(Mapping[str, NDArray[Any]], outputs[ad.model_node, "predictions"]))
        pls = states[ad.model_node].arrays

        # Step 3: T² and Q of the new rows in PLS score space
        x0 = (x.X - pls["x_mean"]) / pls["x_std"]
        scores = x0 @ pls["rotations"]
        variance = (pls["scores"] ** 2).sum(axis=0) / (ad.n_train - 1)
        live = variance > 0
        t2 = (scores[:, live] ** 2 / variance[live]).sum(axis=1)
        q = ((x0 - scores @ pls["loadings"].T) ** 2).sum(axis=1)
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
        return Prediction(table, summary)
    except VibeChemError:
        raise
    except Exception as exc:  # noqa: BLE001  (a hostile state can make any block fail; this is the package boundary)
        _log.warning("package prediction failed", exc_info=True)
        raise _invalid("state", index=0, detail=repr(exc)[:200]) from None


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
            result: Any = block.apply(**kwargs, params=params)
        except VibeChemError:
            raise
        except (KeyError, IndexError, TypeError, ValueError, np.linalg.LinAlgError) as exc:
            raise _invalid("state", index=index[0] if index else 0, detail=repr(exc)[:200]) from None  # fmt: skip
        ports = output_names(Task("", "", "run", ()), meta)
        values = dict(result) if len(ports) > 1 else dict.fromkeys(ports, result)
        out |= {(nid, port): value for port, value in values.items()}
    return out
