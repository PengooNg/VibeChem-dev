# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/pipeline.py
"""The Python API of a pipeline: load a ``.vcp.json`` file, validate it, run it (T2.11).

``Pipeline`` is also exported as ``vibechem.Pipeline``. It ties the pieces together:
``formats.load_pipeline`` (file), ``compiler.compile_pipeline`` (graph + leakage issues),
``blocks`` parameter check, ``runners.run_pipeline`` (execution on a ``ProcessExecutor``).
"""

from __future__ import annotations

import os
import tempfile
from collections.abc import Collection, Mapping
from pathlib import Path
from typing import Any

import numpy as np

from vibechem_core.block import BLOCK_PARAM_INVALID, BlockMeta, parse_params
from vibechem_core.blocks import default_registry
from vibechem_core.blocks.data.dataset import DATASET_PORT, dataset_output_ports
from vibechem_core.data import Results, SpectralDataset
from vibechem_core.errors import ErrorParam, VibeChemError
from vibechem_core.registry import Registry
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.executor import Executor, ProcessExecutor, default_workers
from vibechem_engine.formats import PipelineFile, load_pipeline
from vibechem_engine.graph import (
    GraphIssue,
    known_metas,
    target_issues,
    unchosen_lv_issues,
    unsupervised_model_issues,
)
from vibechem_engine.ports import edge_rule, is_compatible
from vibechem_engine.runners import PipelineRun, run_pipeline

type NodeData = SpectralDataset | Mapping[str, SpectralDataset]
"""The data of one ``dataset_id``: one dataset, or its outputs by port id (§4.3)."""

__all__ = [
    "DATASET_BLOCK",
    "PIPELINE_BLOCK_VERSION_CHANGED",
    "PIPELINE_BLOCK_VERSION_MISMATCH",
    "PIPELINE_CONVERSION_UNSUPPORTED",
    "DataMismatch",
    "Pipeline",
    "PipelineInvalid",
    "results_of",
]

PIPELINE_CONVERSION_UNSUPPORTED = "PIPELINE_CONVERSION_UNSUPPORTED"
PIPELINE_BLOCK_VERSION_MISMATCH = "PIPELINE_BLOCK_VERSION_MISMATCH"
PIPELINE_BLOCK_VERSION_CHANGED = "PIPELINE_BLOCK_VERSION_CHANGED"

DATASET_BLOCK = "data.dataset"
"""``block_id`` of the data source block (DATA_MODEL.md §2.3)."""


class PipelineInvalid(VibeChemError, ValueError):
    """The pipeline has an error issue; nothing ran. ``code`` and ``params`` are those of the
    first one."""


class DataMismatch(ValueError):
    """``run`` got data for a ``dataset_id`` no node uses, or none for one a node needs."""


class Pipeline:
    """A pipeline document (DATA_MODEL.md §2.6) with its block registry.

    Parameters
    ----------
    document : PipelineFile or mapping
        The pipeline; a mapping must have the shape of the file (``nodes``, ``edges``).
    registry : Registry, optional
        Blocks the nodes refer to; default: all built-in blocks.
    """

    def __init__(
        self, document: PipelineFile | Mapping[str, Any], registry: Registry | None = None
    ) -> None:
        doc = document.model_dump(mode="json") if isinstance(document, PipelineFile) else document
        self.document: Mapping[str, Any] = doc
        self.registry = registry if registry is not None else default_registry()

    @classmethod
    def load(cls, path: str | os.PathLike[str], registry: Registry | None = None) -> Pipeline:
        """Read a pipeline file; ``FormatError`` (``PIPELINE_FILE_INVALID``) if it is invalid."""
        return cls(load_pipeline(path), registry)

    @property
    def dataset_ids(self) -> tuple[str, ...]:
        """``dataset_id`` of every ``data.dataset`` node, sorted, without repeats."""
        return tuple(sorted({_dataset_id(n) for n in self._sources()}))

    def validate(self, contents: Mapping[str, Collection[str]] | None = None) -> list[GraphIssue]:
        """Every problem found without running: blocks, versions, parameters, ports, cycles,
        implicit conversions, leakage, unsupervised models in validation blocks, LV counts nobody chose.

        ``contents`` says what each dataset has (``"y"``, ``"classes"``), by ``dataset_id``;
        with it, a block that needs a target its dataset lacks is an issue too. A dataset
        that is not listed is not judged.

        Raises ``ValueError`` when the document is malformed (as ``compile_pipeline`` does).
        """
        return self.validate_with_status(contents)[0]

    def validate_with_status(
        self, contents: Mapping[str, Collection[str]] | None = None
    ) -> tuple[list[GraphIssue], bool]:
        """Like :meth:`validate`, also returning whether the compiler's leakage rules ran (R80)."""
        issues: list[GraphIssue] = []
        nodes_by_id: dict[str, Mapping[str, Any]] = {}
        for node in self.document["nodes"]:
            nodes_by_id[node["node_id"]] = node
            if node["block_id"] not in self.registry:
                continue  # PIPELINE_BLOCK_UNKNOWN comes from the graph rules
            meta = self.registry.meta(node["block_id"])
            issues += _version_issues(node, meta)
            try:
                parse_params(
                    self.registry.get(node["block_id"]).params_type, node.get("params", {})
                )
            except VibeChemError as error:
                issues.append(GraphIssue(error.code, node["node_id"], params=error.params))
        issues += self._promoted_param_issues(nodes_by_id)
        compiled = compile_pipeline(self.document, self.registry)
        # a bad ``output_ports`` type is found by the parameter check and by the graph rules
        issues += [i for i in compiled.issues if i not in issues]
        issues += self._conversion_issues()
        issues += unsupervised_model_issues(self.document, self.registry)
        issues += unchosen_lv_issues(self.document, self.registry)
        known = contents or {}
        sources = {
            n["node_id"]: known[d] for n in self._sources() if (d := _dataset_id(n)) in known
        }
        return issues + target_issues(
            self.document, self.registry, sources
        ), compiled.leakage_checked

    def _promoted_param_issues(
        self, nodes_by_id: Mapping[str, Mapping[str, Any]]
    ) -> list[GraphIssue]:
        """Validate promoted parameters on v2 groups against the inner block's schema (ADR-012)."""
        issues: list[GraphIssue] = []
        for group in self.document.get("groups", ()):
            for item in group.get("promoted_params", ()):
                node = nodes_by_id.get(item["node_id"])
                if node is None or node["block_id"] not in self.registry:
                    continue
                valid_params = {name for name, _ in self.registry.meta(node["block_id"]).params}
                if item["param"] not in valid_params:
                    issues.append(
                        GraphIssue(
                            BLOCK_PARAM_INVALID,
                            item["node_id"],
                            params={"param_id": item["param"], "reason": "unknown"},
                        )
                    )
        return issues

    def _conversion_issues(self) -> list[GraphIssue]:
        # shortcut: implicit §4.4 conversions are refused until runners execute them (R71 b, R60 a).
        types = known_metas(self.document, self.registry)
        issues: list[GraphIssue] = []
        for e in self.document["edges"]:
            src, dst = types.get(e["from_node"]), types.get(e["to_node"])
            if src is None or dst is None:
                continue
            from_type = next(
                (p.port_type for p in src.outputs if p.port_id == e["from_port"]), None
            )
            to_type = next((p.port_type for p in dst.inputs if p.port_id == e["to_port"]), None)
            rule = (
                edge_rule(from_type, to_type)
                if from_type and to_type and is_compatible(from_type, to_type)
                else None  # unknown ports and mismatches are graph issues
            )
            if rule is not None:
                params: dict[str, ErrorParam] = {
                    "from_type": from_type,
                    "to_type": to_type,
                    "rule": rule,
                }
                issues.append(
                    GraphIssue(PIPELINE_CONVERSION_UNSUPPORTED, e["to_node"], e["to_port"], params)
                )
        return issues

    def run(
        self,
        data: Mapping[str, NodeData] | None = None,
        *,
        seed: int = 0,
        max_workers: int | None = None,
        executor: Executor | None = None,
    ) -> PipelineRun:
        """Run the pipeline; ``data`` maps each ``dataset_id`` to its dataset, or to its
        outputs by port id (``load_dataset_outputs``) when a node names ``output_ports``.

        Raises ``DataMismatch`` for a ``dataset_id`` without data, data no node uses, outputs
        a node names but ``data`` lacks, or outputs of one dataset with different rows, and
        ``PipelineInvalid`` for a pipeline with error issues (``validate``); both are ``ValueError``. A failed node does not raise: see
        ``PipelineRun.status`` and ``PipelineRun.errors``. Without ``executor`` a process
        pool of ``max_workers`` (default: the physical cores) runs the tasks.
        """
        data = data or {}
        missing = sorted(set(self.dataset_ids) - set(data))
        unused = sorted(set(data) - set(self.dataset_ids))
        if missing or unused:
            raise DataMismatch(f"data missing for {missing}, not used by any node: {unused}")
        contents = {dataset_id: _targets(_first(value)) for dataset_id, value in data.items()}
        errors = [i for i in self.validate(contents) if i.severity == "error"]
        if errors:
            codes = ", ".join(sorted({i.code for i in errors}))
            invalid = PipelineInvalid(errors[0].code, errors[0].params)
            invalid.args = (f"pipeline is invalid: {codes}",)
            raise invalid
        compiled = compile_pipeline(self.document, self.registry)
        sources = {n["node_id"]: _node_outputs(n, data[_dataset_id(n)]) for n in self._sources()}
        if executor is not None:
            return run_pipeline(
                compiled, self.document, self.registry, sources, executor, root_seed=seed
            )
        with tempfile.TemporaryDirectory(prefix="vibechem_") as spill:
            workers = max_workers or default_workers()
            with ProcessExecutor(workers, Path(spill)) as pool:
                return run_pipeline(
                    compiled, self.document, self.registry, sources, pool, root_seed=seed
                )

    def _sources(self) -> list[Mapping[str, Any]]:
        return [n for n in self.document["nodes"] if n["block_id"] == DATASET_BLOCK]


def _dataset_id(node: Mapping[str, Any]) -> str:
    return str(node.get("params", {}).get("dataset_id", "dataset"))


def _first(value: NodeData) -> SpectralDataset:
    return value if isinstance(value, SpectralDataset) else next(iter(value.values()))


def _node_outputs(node: Mapping[str, Any], value: NodeData) -> dict[str, SpectralDataset]:
    """The outputs of data node ``node``; ``spectra`` is the first (or only) one of ``value``."""
    first = _first(value)
    given: Mapping[str, SpectralDataset] = {} if isinstance(value, SpectralDataset) else value
    ports = dataset_output_ports(node.get("params", {}))
    if missing := sorted(set(ports) - {DATASET_PORT} - set(given)):
        raise DataMismatch(f"node {node['node_id']!r}: no data for the outputs {missing}")
    found = {p: first if p == DATASET_PORT else given[p] for p in ports}
    # the leakage rules take the outputs of a data node for the same rows
    for port_id, output in found.items():
        if output.source_id != first.source_id or not np.array_equal(
            output.row_index, first.row_index
        ):
            raise DataMismatch(f"node {node['node_id']!r}: output {port_id!r} has other rows")
    return found


def _targets(data: SpectralDataset) -> set[str]:
    """The targets ``data`` has, as ``Pipeline.validate`` takes them."""
    present = {"y": data.y is not None, "classes": data.classes is not None}
    return {name for name, found in present.items() if found}


def _version_issues(node: Mapping[str, Any], meta: BlockMeta) -> list[GraphIssue]:
    """R71 c: another MAJOR version is an error, another MINOR/PATCH a warning, unless nothing
    since the found one changed results (``results_version``, Quan 2026-12-25)."""
    installed = meta.version
    found = node.get("block_version")
    if found is None or found == installed:
        return []  # documents built in Python may leave the version out
    params: dict[str, ErrorParam] = {
        "block_id": node["block_id"],
        "found": found,
        "installed": installed,
    }
    if found.partition(".")[0] != installed.partition(".")[0]:
        return [GraphIssue(PIPELINE_BLOCK_VERSION_MISMATCH, node["node_id"], params=params)]
    if _semver(meta.results_version) <= _semver(found) <= _semver(installed):
        return []
    return [
        GraphIssue(
            PIPELINE_BLOCK_VERSION_CHANGED, node["node_id"], params=params, severity="warning"
        )
    ]


def _semver(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in version.split("."))


def results_of(run: PipelineRun, pipeline: Pipeline) -> dict[str, Results]:
    """``Results`` output of each node of ``pipeline`` that has one, by ``node_id``."""
    node_ids = {n["node_id"] for n in pipeline.document["nodes"]}
    found: dict[str, Results] = {}
    for task_id, output in run.outputs.items():
        node_id = task_id.rsplit(":", 1)[0]
        if node_id not in node_ids:
            continue
        for value in output.values.values():
            if isinstance(value, Results):
                found[node_id] = value
    return found
