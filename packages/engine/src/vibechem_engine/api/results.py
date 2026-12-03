# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/results.py
"""Node outputs, results and cache routes (DATA_MODEL.md §2.6, §2.8, §2.11, T4.02c).

A result key is known once a run of this engine session produced it
(:mod:`~vibechem_engine.api.records`); its value is read from the project cache (or, for
a data source node, from ``data/<dataset_id>/``) without counting as a use of the cache
entry. Preview (§2.8) is the preview service's step.
"""

from __future__ import annotations

import logging
import math
from collections.abc import Mapping
from pathlib import Path
from typing import Any, cast

import numpy as np
from fastapi import APIRouter

from vibechem_core.block import State
from vibechem_core.data import FoldSet, Results, SpectralDataset
from vibechem_engine.api.pipelines import PIPELINE_NOT_FOUND
from vibechem_engine.api.projects import Session, invalid
from vibechem_engine.api.records import Port, Producer
from vibechem_engine.api.runs import Runs
from vibechem_engine.errors import ApiError
from vibechem_engine.formats import load_pipeline
from vibechem_engine.project.datasets import load_dataset
from vibechem_engine.runners.cached import decode

__all__ = ["make_results_router", "summary"]

_log = logging.getLogger(__name__)


_DTYPES = {"f": "float64", "i": "int64", "u": "int64", "b": "bool"}  # else "string"


def _finite(value: Any) -> Any:
    """``value`` with every non-finite float as ``None`` (JSON has no NaN)."""
    if isinstance(value, float):
        return float(value) if math.isfinite(value) else None
    if isinstance(value, Mapping):
        return {k: _finite(v) for k, v in cast(Mapping[str, Any], value).items()}
    if isinstance(value, list | tuple):
        return [_finite(v) for v in cast(list[Any], value)]
    return value


def summary(value: object, producer: Producer) -> dict[str, Any]:
    """The type-specific ``content`` of a result summary (DATA_MODEL.md §4.2)."""
    if isinstance(value, State):  # Model / Transform: the cached State holds no more
        return {"producer": {"block_id": producer.block_id,
                "block_version": producer.block_version, "params": dict(producer.params)}}  # fmt: skip
    if isinstance(value, SpectralDataset):
        axis = value.axis
        return {
            "shape": list(value.X.shape),
            "axis": {"unit": axis.unit, "min": float(axis.values.min()),
                     "max": float(axis.values.max())},
            "signal_unit": value.signal_unit,
            "y_columns": list(value.y_columns),
            "has_classes": value.classes is not None,
            "has_groups": value.group_ids is not None,
            "has_spatial": value.spatial is not None,
        }  # fmt: skip
    if isinstance(value, FoldSet):
        return {
            "scheme": value.scheme,
            "n_folds": len({f.fold for f in value.folds}),
            "n_repeats": len({f.repeat for f in value.folds}),
            "n_samples": value.n_samples,
            "groups_respected": value.groups_respected,
        }
    if isinstance(value, Results):
        return {"kind": value.kind, "metrics": _finite(value.metrics), "y_unit": value.y_unit,
                "leakage_safe": value.leakage_safe}  # fmt: skip
    table = cast(Mapping[str, Any], value)  # a Table: column -> array
    columns = [(name, np.asarray(column)) for name, column in table.items()]
    return {
        "shape": [len(columns[0][1]) if columns else 0, len(columns)],
        "columns": [{"name": n, "dtype": _DTYPES.get(a.dtype.kind, "string"), "unit": None}
                    for n, a in columns],
    }  # fmt: skip


def make_results_router(session: Session, runs: Runs) -> APIRouter:
    """Router for the node output, result and cache routes of the open project."""
    router = APIRouter()

    def read(path: Path, key: str, dataset_id: str | None) -> object | None:
        """The value stored under ``key``, or ``None`` if it cannot be read any more."""
        try:
            if dataset_id is not None:
                return load_dataset(path, dataset_id)
            cache = runs.cache(path, session.settings.cache_cap_bytes)
            state = None if cache is None else cache.peek(key)
            return None if state is None else decode(state)[0]
        except Exception:  # noqa: BLE001  (a damaged result: gone, the next run recomputes it)
            _log.warning("result %s cannot be read", key, exc_info=True)
            return None

    @router.get("/projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/outputs")
    def outputs(project_id: str, pipeline_id: str, node_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            path, project = session.opened(project_id)
            if pipeline_id not in project.pipelines:
                raise ApiError(404, PIPELINE_NOT_FOUND, "Unknown pipeline",
                               {"pipeline_id": pipeline_id})  # fmt: skip
            doc = load_pipeline(path / "pipelines" / f"{pipeline_id}.vcp.json").model_dump(mode="json")  # fmt: skip
        if all(n["node_id"] != node_id for n in doc["nodes"]):
            raise invalid(("path", "node_id"), "Unknown node id")
        state, record = runs.node_view(
            path, project, doc, node_id, session.settings.cache_cap_bytes
        )
        found: list[dict[str, Any]] = []
        ports: tuple[Port, ...] = () if record is None else record.ports
        for port in ports:
            assert record is not None
            key = port.result_key
            value = None if key is None else read(path, key, record.dataset_id)
            producer = None if key is None else runs.records.producers.get(key)
            if value is None or producer is None:
                state = "stale" if state == "done" else state
                continue
            found.append({"port_id": port.port_id, "port_type": port.port_type, "result_key": key,
                          "summary": summary(value, producer)})  # fmt: skip
        return {"node_id": node_id, "state": state, "outputs": found}

    return router
