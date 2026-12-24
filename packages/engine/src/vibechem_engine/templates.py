# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/templates.py
"""Built-in pipeline templates and pipeline instantiation (DATA_MODEL.md §2.6, §6.7).

Three built-in templates ship with the engine: NIR PLS with nested CV, PCA exploration
and PLS-DA classification. They are written as dictionaries and validated as
:class:`~vibechem_engine.formats.template.TemplateFile` on first use, so importing this
module stays cheap (no numpy or core blocks). :func:`instantiate` copies a template's
nodes, edges, groups and frames for a new pipeline and fills every ``data.dataset``
node's ``dataset_id`` when one is given.
"""

from __future__ import annotations

from functools import cache
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from vibechem_engine.formats.pipeline import Node
    from vibechem_engine.formats.template import TemplateFile

    BUILTIN_TEMPLATES: tuple[TemplateFile, ...]

__all__ = ["BUILTIN_TEMPLATES", "builtin_templates", "instantiate"]

_NIR_PLS: dict[str, Any] = {
    "format_version": 1,
    "template_id": "tpl_nir_pls",
    "title_key": "templates.nir_pls.title",
    "name": None,
    "description_key": "templates.nir_pls.description",
    "task": "regression",
    "nodes": (
        {
            "node_id": "nd_src",
            "block_id": "data.dataset",
            "block_version": "1.0.0",
            "params": {"dataset_id": "dataset"},
            "position": {"x": 40, "y": 120},
            "label": None,
        },
        {
            "node_id": "nd_snv",
            "block_id": "preprocess.snv",
            "block_version": "1.0.0",
            "params": {},
            "position": {"x": 300, "y": 120},
            "label": None,
        },
        {
            "node_id": "nd_sg",
            "block_id": "preprocess.savgol",
            "block_version": "1.0.0",
            "params": {"window": 15, "polyorder": 2, "deriv": 1},
            "position": {"x": 560, "y": 120},
            "label": None,
        },
        {
            "node_id": "nd_pls",
            "block_id": "model.pls",
            "block_version": "1.2.0",
            "params": {"n_components": 8, "n_components_mode": "search_max"},
            "position": {"x": 820, "y": 120},
            "label": None,
        },
        {
            "node_id": "nd_folds",
            "block_id": "validate.kfold",
            "block_version": "1.0.0",
            "params": {"k": 5, "shuffle": True, "seed": 0},
            "position": {"x": 300, "y": 320},
            "label": None,
        },
        {
            "node_id": "nd_cv",
            "block_id": "validate.nested_cv",
            "block_version": "1.0.0",
            "params": {
                "inner_folds": {
                    "block_id": "validate.kfold",
                    "params": {"k": 3, "shuffle": True, "seed": 0},
                },
                "n_jobs": 1,
            },
            "position": {"x": 1080, "y": 220},
            "label": None,
        },
    ),
    "edges": (
        {
            "edge_id": "eg_1",
            "from_node": "nd_src",
            "from_port": "spectra",
            "to_node": "nd_snv",
            "to_port": "spectra",
        },
        {
            "edge_id": "eg_2",
            "from_node": "nd_snv",
            "from_port": "spectra",
            "to_node": "nd_sg",
            "to_port": "spectra",
        },
        {
            "edge_id": "eg_3",
            "from_node": "nd_sg",
            "from_port": "spectra",
            "to_node": "nd_pls",
            "to_port": "spectra",
        },
        {
            "edge_id": "eg_4",
            "from_node": "nd_src",
            "from_port": "spectra",
            "to_node": "nd_folds",
            "to_port": "spectra",
        },
        {
            "edge_id": "eg_5",
            "from_node": "nd_pls",
            "from_port": "model",
            "to_node": "nd_cv",
            "to_port": "model",
        },
        {
            "edge_id": "eg_6",
            "from_node": "nd_folds",
            "from_port": "folds",
            "to_node": "nd_cv",
            "to_port": "folds",
        },
    ),
    "groups": (),
    "frames": (),
}

_EXPLORE_PCA: dict[str, Any] = {
    "format_version": 1,
    "template_id": "tpl_explore_pca",
    "title_key": "templates.explore_pca.title",
    "name": None,
    "description_key": "templates.explore_pca.description",
    "task": "exploration",
    "nodes": (
        {
            "node_id": "nd_src",
            "block_id": "data.dataset",
            "block_version": "1.0.0",
            "params": {"dataset_id": "dataset"},
            "position": {"x": 40, "y": 120},
            "label": None,
        },
        {
            "node_id": "nd_snv",
            "block_id": "preprocess.snv",
            "block_version": "1.0.0",
            "params": {},
            "position": {"x": 300, "y": 120},
            "label": None,
        },
        {
            "node_id": "nd_pca",
            "block_id": "explore.pca",
            "block_version": "1.0.0",
            "params": {"n_components": 5},
            "position": {"x": 560, "y": 120},
            "label": None,
        },
    ),
    "edges": (
        {
            "edge_id": "eg_1",
            "from_node": "nd_src",
            "from_port": "spectra",
            "to_node": "nd_snv",
            "to_port": "spectra",
        },
        {
            "edge_id": "eg_2",
            "from_node": "nd_snv",
            "from_port": "spectra",
            "to_node": "nd_pca",
            "to_port": "spectra",
        },
    ),
    "groups": (),
    "frames": (),
}

_CLASSIFICATION_PLSDA: dict[str, Any] = {
    "format_version": 1,
    "template_id": "tpl_classification_plsda",
    "title_key": "templates.classification_plsda.title",
    "name": None,
    "description_key": "templates.classification_plsda.description",
    "task": "classification",
    "nodes": (
        {
            "node_id": "nd_src",
            "block_id": "data.dataset",
            "block_version": "1.0.0",
            "params": {"dataset_id": "dataset"},
            "position": {"x": 40, "y": 120},
            "label": None,
        },
        {
            "node_id": "nd_snv",
            "block_id": "preprocess.snv",
            "block_version": "1.0.0",
            "params": {},
            "position": {"x": 300, "y": 120},
            "label": None,
        },
        {
            "node_id": "nd_plsda",
            "block_id": "model.plsda",
            "block_version": "1.0.0",
            "params": {"n_components": 6, "n_components_mode": "search_max"},
            "position": {"x": 560, "y": 120},
            "label": None,
        },
        {
            "node_id": "nd_folds",
            "block_id": "validate.kfold",
            "block_version": "1.0.0",
            "params": {"k": 5, "shuffle": True, "seed": 0},
            "position": {"x": 300, "y": 320},
            "label": None,
        },
        {
            "node_id": "nd_cv",
            "block_id": "validate.cv",
            "block_version": "1.1.1",
            "params": {},
            "position": {"x": 820, "y": 220},
            "label": None,
        },
    ),
    "edges": (
        {
            "edge_id": "eg_1",
            "from_node": "nd_src",
            "from_port": "spectra",
            "to_node": "nd_snv",
            "to_port": "spectra",
        },
        {
            "edge_id": "eg_2",
            "from_node": "nd_snv",
            "from_port": "spectra",
            "to_node": "nd_plsda",
            "to_port": "spectra",
        },
        {
            "edge_id": "eg_3",
            "from_node": "nd_src",
            "from_port": "spectra",
            "to_node": "nd_folds",
            "to_port": "spectra",
        },
        {
            "edge_id": "eg_4",
            "from_node": "nd_plsda",
            "from_port": "model",
            "to_node": "nd_cv",
            "to_port": "model",
        },
        {
            "edge_id": "eg_5",
            "from_node": "nd_folds",
            "from_port": "folds",
            "to_node": "nd_cv",
            "to_port": "folds",
        },
    ),
    "groups": (),
    "frames": (),
}

_BUILTIN_DOCS: tuple[dict[str, Any], ...] = (_NIR_PLS, _EXPLORE_PCA, _CLASSIFICATION_PLSDA)


@cache
def builtin_templates() -> tuple[TemplateFile, ...]:
    """The built-in templates in display order, validated on first call."""
    from vibechem_engine.formats._files import validate  # noqa: PLC0415
    from vibechem_engine.formats.template import (  # noqa: PLC0415
        TEMPLATE_FILE_INVALID,
        TemplateFile,
    )

    return tuple(validate(TemplateFile, doc, TEMPLATE_FILE_INVALID) for doc in _BUILTIN_DOCS)


def instantiate(template: TemplateFile, dataset_id: str | None = None) -> dict[str, Any]:
    """``nodes``, ``edges``, ``groups`` and ``frames`` of ``template`` for a new
    ``PipelineFile``; when ``dataset_id`` is given every ``data.dataset`` node gets it."""
    nodes: list[Node] = []
    for node in template.nodes:
        if node.block_id == "data.dataset" and dataset_id is not None:
            nodes.append(
                node.model_copy(update={"params": {**node.params, "dataset_id": dataset_id}})
            )
        else:
            nodes.append(node)
    return {
        "nodes": tuple(nodes),
        "edges": template.edges,
        "groups": template.groups,
        "frames": template.frames,
    }


def __getattr__(name: str) -> Any:
    if name == "BUILTIN_TEMPLATES":
        return builtin_templates()
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
