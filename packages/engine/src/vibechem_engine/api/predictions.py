# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/predictions.py
"""Predict mode routes (DATA_MODEL.md §2.10; TASKS.md T6.13a).

``POST /projects/{project_id}/predictions`` reads a model package, predicts a dataset of
the project with it and returns the result at once (``202``, as ``GET``): a package and
one dataset are small next to a run. The predictions table is stored in the project cache
under a result key of its own and registered as a ``Table`` result, so the results routes
(``…/results/{key}/data``, ``…/preview``) serve it. Results of this engine session only.
"""

from __future__ import annotations

import hashlib
import json
import threading
from pathlib import Path
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict

from vibechem_engine.api.errors import REQUEST_INVALID
from vibechem_engine.api.exports import usable_path
from vibechem_engine.api.models import PredictionResult, documented
from vibechem_engine.api.projects import Session, invalid
from vibechem_engine.api.records import Producer
from vibechem_engine.api.runs import Runs
from vibechem_engine.errors import ApiError
from vibechem_engine.formats import read_model
from vibechem_engine.formats.package import fits_axis, predict
from vibechem_engine.ids import new_id
from vibechem_engine.project import cache_dir, not_writable
from vibechem_engine.project.datasets import DATASET_NOT_FOUND, dataset_info, load_dataset_outputs
from vibechem_engine.runners.cached import encode

__all__ = ["make_predictions_router"]


class StartPrediction(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    model_path: str
    dataset_id: str


def make_predictions_router(session: Session, runs: Runs) -> APIRouter:
    router = APIRouter()
    lock = threading.Lock()
    done: dict[str, tuple[str, dict[str, Any]]] = {}  # prediction_id -> (project_id, body)

    @router.post(
        "/projects/{project_id}/predictions", status_code=202, **documented(PredictionResult, 202)
    )
    def create(project_id: str, body: StartPrediction) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            path, project = session.opened(project_id)
            if body.dataset_id not in project.datasets:
                raise ApiError(404, DATASET_NOT_FOUND, "Unknown dataset",
                               {"dataset_id": body.dataset_id})  # fmt: skip
            model_path = usable_path(body.model_path.strip(), "model_path")
            if not model_path.is_file():
                raise invalid(("body", "model_path"), "Not a file")
            cap = session.settings.cache_cap_bytes
        # the session lock is not held while the package is read and applied (other requests wait on it)
        try:
            package = read_model(model_path)
        except OSError as exc:
            raise invalid(
                ("body", "model_path"), f"Cannot read the file: {exc.strerror or exc}"
            ) from None
        # the output with the model's axis, else the first one: predict names the mismatch
        outputs = list(load_dataset_outputs(path, body.dataset_id).values())
        ad = package.manifest.applicability
        data = next((d for d in outputs if ad is not None and fits_axis(ad, d.axis)), outputs[0])
        result = predict(package, data)
        result_key = _store(
            runs, project_id, cap, path, package, model_path, body.dataset_id, result.table
        )
        m = package.manifest
        out: dict[str, Any] = {
            "prediction_id": new_id("prd"),
            "status": "succeeded",
            "model": {"name": m.name, "vibechem_version": m.vibechem_version,
                      "trained_at": m.trained_at},
            "result_key": result_key,
            "applicability": result.summary,
            "y_units": list(result.y_units),
            "warnings": [{"code": w.code, "params": dict(w.params)} for w in result.warnings],
        }  # fmt: skip
        with lock:
            done[out["prediction_id"]] = (project_id, out)
        return out

    @router.get(
        "/projects/{project_id}/predictions/{prediction_id}", **documented(PredictionResult)
    )
    def get(project_id: str, prediction_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            session.opened(project_id)
        with lock:
            found = done.get(prediction_id)
        if found is None or found[0] != project_id:
            raise ApiError(404, REQUEST_INVALID, "Unknown prediction id",
                           {"detail": f"Prediction not found: {prediction_id}"})  # fmt: skip
        return found[1]

    return router


def _store(
    runs: Runs, project_id: str, cap_bytes: int, path: Path, package: Any, model_path: Path,
    dataset_id: str, table: dict[str, Any],
) -> str:  # fmt: skip
    """Write ``table`` to the project cache and register it as a ``Table`` result."""
    seen = (
        model_path.stat()
    )  # size and mtime name the file without reading a package of up to 2 GiB
    data_key = str(dataset_info(path, dataset_id)["result_key"])
    mark = json.dumps(
        ["prediction", str(model_path), seen.st_size, seen.st_mtime_ns, data_key]
    ).encode()
    key = "res_" + hashlib.sha256(mark).hexdigest()
    try:
        runs.open_cache(project_id, cap_bytes).put(key, encode(table))
    except OSError as exc:
        raise not_writable(cache_dir(project_id), exc) from exc
    ad = package.manifest.applicability
    entry = next(e for e in package.manifest.states if e.node_id == ad.model_node)
    with runs.lock:
        runs.records.producers[project_id, key] = Producer(
            ad.model_node, entry.block_id, entry.block_version, "Table", {}
        )
    return str(key)
