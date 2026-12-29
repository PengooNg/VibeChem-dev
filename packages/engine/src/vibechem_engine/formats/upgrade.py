# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/formats/upgrade.py
"""Old validation blocks and canvas groups as their Phase 7 forms (ADR-013, ADR-015).

:func:`upgrade_to_validation_v3` rewrites a pipeline document:

- a fold block with ``validate.cv`` → one ``validate.validation`` node with that fold test;
- with ``validate.nested_cv`` → the same, the inner folds inside the outer test;
- the ``search_space`` of ``validate.grid_search`` or ``validate.nested_cv`` → one ``one_of``
  group per slot before the model (``allow_none`` for an empty option); options that tune
  the model become ``try`` values, or a ``one_of`` of models when they are not a full grid.
  A grid search has one set of folds, so its test has no inner test: the same folds choose
  and judge, as before;
- a visual group → a frame. ``collapsed`` and ``promoted_params`` have no place in a frame.

A group member has one edge from each node before the group. One edge out of a group is an edge
of the whole group, so a node outside any group gets one, from the first member.

The validation node keeps the id of the old one, so its results stay wired. Its test names the
old fold block as ``seed_node``, so shuffled folds are drawn as before. A validation
block that cannot be said this way (no fold block on its ``folds`` port, an unknown block, a
slot that mixes steps and model settings) is left as it is, as are ``validate.test_set``
and ``validate.permutation``; a fold block that something still reads stays with them.
"""

from __future__ import annotations

import itertools
import json
import logging
import math
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from vibechem_engine.formats._files import FormatError, validate
from vibechem_engine.formats.migrations import migrate
from vibechem_engine.formats.pipeline import PIPELINE_FILE_INVALID, PipelineFile

if TYPE_CHECKING:
    from vibechem_core.block import SearchOption
    from vibechem_core.registry import Registry

__all__ = ["upgrade_to_validation_v3", "upgraded"]

_log = logging.getLogger(__name__)

_CV = "validate.cv"
_NESTED = "validate.nested_cv"
_GRID = "validate.grid_search"
_STEP_WIDTH = 260.0  # canvas distance between two new nodes, as in the built-in templates
_ROW_HEIGHT = 140.0

type Doc = dict[str, Any]


def upgraded(pipeline: PipelineFile, *, old_format: bool) -> PipelineFile:
    """``pipeline`` in the Phase 7 forms when it is of an old format or holds an old
    validation block that converts; else ``pipeline`` itself."""
    old = _count_old(pipeline)
    if not old and not old_format:
        return pipeline
    try:
        new = upgrade_to_validation_v3(pipeline.model_dump(mode="json"))
    except FormatError:  # a valid file always opens
        _log.warning("pipeline %s cannot be upgraded", pipeline.pipeline_id, exc_info=True)
        return pipeline
    return new if old_format or _count_old(new) < old else pipeline


def _count_old(pipeline: PipelineFile) -> int:
    return sum(n.block_id in (_CV, _NESTED, _GRID) for n in pipeline.nodes)


def upgrade_to_validation_v3(
    doc: Mapping[str, Any], registry: Registry | None = None
) -> PipelineFile:
    """``doc`` (a pipeline document of format 1, 2 or 3) in the Phase 7 forms (module
    docstring). ``registry`` gives ports and versions; default: all built-in blocks.

    ``FormatError`` (``PIPELINE_FILE_INVALID``) when ``doc`` is not a valid pipeline.
    """
    if registry is None:
        from vibechem_core.blocks import default_registry  # noqa: PLC0415  (heavy)

        registry = default_registry()
    migrated = migrate("pipeline", dict(doc), PIPELINE_FILE_INVALID)
    new = validate(PipelineFile, migrated, PIPELINE_FILE_INVALID).model_dump(mode="json")
    used = {
        *(n["node_id"] for n in new["nodes"]),
        *(e["edge_id"] for e in new["edges"]),
        *(g["group_id"] for g in new["groups"]),
        *(f["frame_id"] for f in new["frames"]),
        *(a["id"] for a in new["annotations"]),
    }
    _groups_to_frames(new, used)
    fold_nodes: dict[str, None] = {}
    for node in [n for n in new["nodes"] if n["block_id"] in (_CV, _NESTED, _GRID)]:
        if source := _to_validation(new, node, registry, used):
            fold_nodes[source] = None
    for node_id in fold_nodes:
        if all(e["from_node"] != node_id for e in new["edges"]):
            _remove_node(new, node_id, used)
    return validate(PipelineFile, new, PIPELINE_FILE_INVALID)


def _fresh(wanted: str, used: set[str]) -> str:
    name, n = wanted, 1
    while name in used:
        n += 1
        name = f"{wanted}{n}"
    used.add(name)
    return name


def _groups_to_frames(doc: Doc, used: set[str]) -> None:
    """Visual groups (no ``kind``) become frames; executable groups stay."""
    for group in [g for g in doc["groups"] if "kind" not in g]:
        frame_id = _fresh("frm_" + group["group_id"].removeprefix("grp_"), used)
        frame = {"frame_id": frame_id, "label": group["label"], "node_ids": group["node_ids"]}
        doc["frames"].append(frame)
    doc["groups"] = [g for g in doc["groups"] if "kind" in g]


def _to_validation(doc: Doc, node: Doc, registry: Registry, used: set[str]) -> str | None:
    """Turn ``node`` into a ``validate.validation`` node; the id of the fold node it read,
    or ``None`` (nothing changed) when it cannot be said as one."""
    from vibechem_core.blocks.validate import ValidationBlock  # noqa: PLC0415  (heavy)
    from vibechem_core.blocks.validate.grid_search import DEFAULT_SEARCH_SPACE  # noqa: PLC0415
    from vibechem_core.blocks.validate.nested_cv import LV_ONLY  # noqa: PLC0415
    from vibechem_core.blocks.validate.validation import FOLD_BLOCKS  # noqa: PLC0415

    kinds = {block.block_id: kind for kind, block in FOLD_BLOCKS.items()}
    inputs = {e["to_port"]: e for e in doc["edges"] if e["to_node"] == node["node_id"]}
    model_edge, folds_edge = inputs.get("model"), inputs.get("folds")
    if model_edge is None or folds_edge is None:
        return None
    folds = next(n for n in doc["nodes"] if n["node_id"] == folds_edge["from_node"])
    if folds["block_id"] not in kinds:
        return None
    params = dict(node["params"])
    # random draws follow a node id: the test keeps that of the fold block, and its numbers
    test: Doc = {"id": "t1", "type": kinds[folds["block_id"]], "params": folds["params"], "seed_node": folds["node_id"]}  # fmt: skip
    if node["block_id"] == _NESTED:
        inner = params.pop("inner_folds", {"block_id": "validate.kfold"})
        if not isinstance(inner, dict) or inner.get("block_id") not in kinds:  # pyright: ignore[reportUnknownMemberType]
            return None
        test["inner"] = {"id": "t2", "type": kinds[inner["block_id"]], "params": inner.get("params", {})}  # fmt: skip  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]
    params.pop("n_jobs", None)  # how many workers, not what is calculated
    if node["block_id"] != _CV:
        default = DEFAULT_SEARCH_SPACE if node["block_id"] == _GRID else LV_ONLY
        space = params.pop("search_space", default.to_json())
        if not _expand_search(doc, model_edge, space, registry, used):
            return None
    node.update(
        block_id=ValidationBlock.block_id,
        block_version=ValidationBlock.version,
        params=params,
        tests=[test],
    )
    doc["edges"].remove(folds_edge)
    return folds["node_id"]


def _expand_search(
    doc: Doc, model_edge: Doc, space: object, registry: Registry, used: set[str]
) -> bool:
    """Write ``space`` as groups and values to try around the model of ``model_edge``.
    ``False``, with nothing changed, when it cannot be written so."""
    from vibechem_core.block import search_space_value  # noqa: PLC0415  (heavy)
    from vibechem_core.blocks.validate.grid_search import spectra_output  # noqa: PLC0415

    model: Doc = next(n for n in doc["nodes"] if n["node_id"] == model_edge["from_node"])
    slots = search_space_value(space)
    if slots is None or model["block_id"] not in registry:
        return False
    first_port = registry.meta(model["block_id"]).inputs[0].port_id
    feed = next(
        (
            e
            for e in doc["edges"]
            if e["to_node"] == model["node_id"] and e["to_port"] == first_port
        ),
        None,
    )
    if feed is None:
        return False

    # Step 1: a slot is either a choice of steps or a choice of settings of the model
    steps: list[tuple[list[SearchOption], bool]] = []  # (options, may be left out)
    tuning: list[list[Mapping[str, Any]]] = []
    for slot in slots.slots:
        options = [o for o in slot if o is not None]
        if not options:
            continue
        tunes = [o.block_id == model["block_id"] for o in options]
        if all(tunes):
            tuning.append([{} if o is None else o.params for o in slot])
        elif any(tunes) or any(
            o.block_id not in registry or spectra_output(registry.meta(o.block_id)) is None
            for o in options
        ):
            return False
        else:
            steps.append((options, len(options) < len(slot)))

    # Step 2: the model settings the search tried, as values to try or as several models
    base: Doc = model["params"]
    merged = (
        {**base, **{k: v for part in combo for k, v in part.items()}}
        for combo in itertools.product(*tuning)
    )
    variants = list({_key(v): v for v in merged}.values())
    varying: dict[str, list[Any]] = {}
    for name in dict.fromkeys(k for v in variants for k in v):
        values = list({_key(v[name]): v[name] for v in variants if name in v}.values())
        if len(values) > 1 or any(name not in v for v in variants):
            varying[name] = values
    full_grid = all(name in v for v in variants for name in varying) and math.prod(
        len(values) for values in varying.values()
    ) == len(variants)
    if full_grid:
        kept = {k: base[k] for k in varying if k in base}
        variants = [{**variants[0], **kept}]
    if not steps and len(variants) == 1 and variants[0] == base and not varying:
        return True

    # Step 3: a model that something else reads stays as it is; the search gets its own copy
    others = [e for e in doc["edges"] if e["from_node"] == model["node_id"] and e is not model_edge]
    x, y = model["position"]["x"], model["position"]["y"]
    stem = model_edge["to_node"].removeprefix("nd_")
    extra = [e for e in doc["edges"] if e["to_node"] == model["node_id"] and e is not feed]
    for node in doc["nodes"]:  # room for the new steps
        if node["position"]["x"] >= x:
            node["position"]["x"] += _STEP_WIDTH * len(steps)

    def add_edge(source: tuple[str, str], node_id: str, port_id: str) -> None:
        doc["edges"].append(
            {"edge_id": _fresh(f"eg_{stem}", used), "from_node": source[0],
             "from_port": source[1], "to_node": node_id, "to_port": port_id}
        )  # fmt: skip

    if others:
        model = {**model, "node_id": _fresh(f"nd_{stem}m", used)}
        model["position"] = {"x": x + _STEP_WIDTH * len(steps), "y": y + _ROW_HEIGHT}
        doc["nodes"].append(model)
        for edge in extra:
            add_edge((edge["from_node"], edge["from_port"]), model["node_id"], edge["to_port"])
        model_edge["from_node"] = model["node_id"]
    else:
        doc["edges"].remove(feed)

    # Step 4: one node per option, one group per slot, in slot order
    before = [(feed["from_node"], feed["from_port"])]
    for i, (options, optional) in enumerate(steps):
        after: list[tuple[str, str]] = []
        grouped = optional or len(options) > 1
        for j, option in enumerate(options):
            meta = registry.meta(option.block_id)
            node_id = _fresh(f"nd_{stem}s{i}o{j}", used)
            doc["nodes"].append(
                {"node_id": node_id, "block_id": option.block_id, "block_version": meta.version,
                 "params": dict(option.params), "label": None,
                 "position": {"x": x + _STEP_WIDTH * i, "y": y + _ROW_HEIGHT * j}}
            )  # fmt: skip
            for source in before if grouped else before[:1]:
                add_edge(source, node_id, meta.inputs[0].port_id)
            after.append((node_id, str(spectra_output(meta))))
        before = after
        if grouped:
            doc["groups"].append(
                {"group_id": _fresh(f"grp_{stem}s{i}", used), "kind": "one_of",
                 "members": [n for n, _ in after], "allow_none": optional}
            )  # fmt: skip

    # Step 5: the model, or one copy per variant in a group, each wired into Validation
    models = [model]
    for i, _ in enumerate(variants[1:], start=1):
        copy: Doc = {**model, "node_id": _fresh(f"nd_{stem}m{i}", used)}
        copy["position"] = {"x": model["position"]["x"], "y": model["position"]["y"] + _ROW_HEIGHT * i}  # fmt: skip
        doc["nodes"].append(copy)
        for edge in extra:
            add_edge((edge["from_node"], edge["from_port"]), copy["node_id"], edge["to_port"])
        add_edge((copy["node_id"], model_edge["from_port"]), model_edge["to_node"], "model")
        models.append(copy)
    for node, params in zip(models, variants, strict=True):
        node["params"] = params
        for source in before if len(models) > 1 else before[:1]:
            add_edge(source, node["node_id"], first_port)
    if full_grid and varying:
        model["try"] = varying
    if len(models) > 1:
        members = [m["node_id"] for m in models]
        doc["groups"].append(
            {"group_id": _fresh(f"grp_{stem}m", used), "kind": "one_of", "members": members}
        )
    return True


def _key(value: object) -> str:
    return json.dumps(value, sort_keys=True)


def _remove_node(doc: Doc, node_id: str, used: set[str]) -> None:
    """Drop a fold node nothing reads; its notes stay on the canvas as a text box."""
    node = next(n for n in doc["nodes"] if n["node_id"] == node_id)
    if node["notes"]:
        note = {"id": _fresh("nt_" + node_id.removeprefix("nd_"), used), "kind": "text"}
        doc["annotations"].append({**note, **node["position"], "text": node["notes"]})
    doc["nodes"].remove(node)
    doc["edges"] = [e for e in doc["edges"] if e["to_node"] != node_id]
    for frame in doc["frames"]:
        frame["node_ids"] = [n for n in frame["node_ids"] if n != node_id]
