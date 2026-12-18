# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/datasets.py
"""Two-step import and dataset routes (DATA_MODEL.md §2.5).

``POST …/imports`` reads the files with the core readers (``read_files``: format
detection, multi-file concatenation, suggested roles) and keeps the table in the
session; ``POST …/imports/{import_id}/commit`` applies the confirmed roles, refuses
non-finite X or Y (``DATASET_VALUES_NOT_FINITE``, R74) and writes ``data/<dataset_id>/``
(``project.datasets``). Datasets are listed, read and deleted (``DATASET_IN_USE`` when a
pipeline's ``data.dataset`` node names it, unless ``?force=true``).
"""

from __future__ import annotations

import hashlib
import math
import shutil
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any, Literal

import numpy as np
from fastapi import APIRouter, Response
from numpy.typing import NDArray
from pydantic import BaseModel, ConfigDict, Field

from vibechem_core.data import Axis, AxisUnit, SpectralDataset
from vibechem_core.errors import ErrorParam
from vibechem_core.io import TableImport, merge_metadata, read_files
from vibechem_engine.api.models import (
    DatasetInfo,
    DatasetList,
    ImportPreview,
    MergedDataset,
    documented,
)
from vibechem_engine.api.projects import Session, absolute, invalid
from vibechem_engine.errors import ApiError
from vibechem_engine.formats import load_pipeline
from vibechem_engine.ids import new_id
from vibechem_engine.pipeline import DATASET_BLOCK
from vibechem_engine.project import not_writable
from vibechem_engine.project.datasets import (
    DATASET_IN_USE,
    DATASET_NOT_FOUND,
    DATASET_VALUES_NOT_FINITE,
    dataset_info,
    load_dataset,
    save_dataset,
)

__all__ = ["IMPORT_NOT_FOUND", "PREVIEW_ROWS", "Commit", "Inspect", "make_datasets_router"]

IMPORT_NOT_FOUND = "IMPORT_NOT_FOUND"
PREVIEW_ROWS = 10
"""Rows of ``preview_rows`` in the inspect response."""


class Inspect(BaseModel):
    """``POST …/imports`` body."""

    model_config = ConfigDict(extra="forbid", strict=True)
    paths: Annotated[list[Annotated[str, Field(min_length=1)]], Field(min_length=1)]
    format_hint: Literal[
        "auto", "csv", "tsv", "xlsx", "jcamp", "spc", "spa", "perkinelmer", "wdf", "opus"
    ] = "auto"


class SpectralRange(BaseModel):
    """``roles.spectral_columns`` of the commit body."""

    model_config = ConfigDict(extra="forbid", strict=True, populate_by_name=True)
    first: Annotated[str, Field(alias="from")]
    to: str


class Roles(BaseModel):
    """``roles`` of the commit body."""

    model_config = ConfigDict(extra="forbid", strict=True)
    sample_id: str | None
    group_id: str | None
    y: list[str]
    class_label: str | None
    metadata: list[str]
    spectral_columns: SpectralRange
    axis_unit: AxisUnit
    signal_unit: Annotated[str, Field(min_length=1)]


class Commit(BaseModel):
    """``POST …/imports/{import_id}/commit`` body."""

    model_config = ConfigDict(extra="forbid", strict=True)
    name: Annotated[str, Field(min_length=1)]
    roles: Roles
    # shortcut: no interpolation yet, only null; add the target axis with the interpolation step.
    interpolate_to: None = None


class MergeOptions(BaseModel):
    """``options`` of the metadata-merge body (§2.5)."""

    model_config = ConfigDict(extra="forbid", strict=True)
    sample_id: str | None = None
    metadata: list[str] | None = None


class MergeMetadata(BaseModel):
    """``POST …/datasets/{dataset_id}/metadata`` body (§2.5)."""

    model_config = ConfigDict(extra="forbid", strict=True)
    paths: Annotated[list[Annotated[str, Field(min_length=1)]], Field(min_length=1)]
    format_hint: Literal[
        "auto", "csv", "tsv", "xlsx", "jcamp", "spc", "spa", "perkinelmer", "wdf", "opus"
    ] = "auto"
    name: Annotated[str, Field(min_length=1)]
    options: MergeOptions = MergeOptions()


@dataclass(frozen=True)
class _Pending:
    project_id: str
    table: TableImport
    source_files: list[dict[str, str]]


def _cell(value: Any) -> str:
    # numeric columns lost their text at read: 12.0 is written back as "12"
    if isinstance(value, float):
        if math.isnan(value):
            return ""
        return str(int(value)) if value.is_integer() and abs(value) < 2**53 else repr(value)
    return str(value)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _numeric(table: TableImport, name: str) -> bool:
    return table.columns[name].dtype.kind == "f"


def _check_roles(table: TableImport, roles: Roles) -> list[str]:
    """The spectral column names; ``REQUEST_INVALID`` at ``body.roles.<field>`` otherwise."""
    names = list(table.columns)
    singles = {"sample_id": roles.sample_id, "group_id": roles.group_id,
               "class_label": roles.class_label}  # fmt: skip
    named: list[tuple[str, str]] = [(f, c) for f, c in singles.items() if c is not None]
    named += [("y", c) for c in roles.y] + [("metadata", c) for c in roles.metadata]
    for field_name, column in named:
        if column not in table.columns:
            raise invalid(("body", "roles", field_name), f"No column {column!r}")
    run = roles.spectral_columns
    for column in (run.first, run.to):
        if column not in table.columns:
            raise invalid(("body", "roles", "spectral_columns"), f"No column {column!r}")
    first, last = names.index(run.first), names.index(run.to)
    spectral = names[first : last + 1]
    if not spectral or not all(_numeric(table, c) for c in spectral):
        raise invalid(
            ("body", "roles", "spectral_columns"),
            "from and to must bound a run of numeric columns in file order",
        )
    used = [c for _, c in named] + spectral
    if len(set(used)) != len(used):
        raise invalid(("body", "roles"), "A column has more than one role")
    for column in roles.y:
        if not _numeric(table, column):
            raise invalid(("body", "roles", "y"), f"Column {column!r} is not numeric")
    return spectral


def _not_finite(
    role: str, columns: list[str], values: NDArray[np.float64], *, allow_nan: bool = False
) -> ApiError | None:
    bad = np.isinf(values) if allow_nan else ~np.isfinite(values)
    if not bad.any():
        return None
    column = columns[int(np.flatnonzero(bad.any(axis=0))[0])]
    return ApiError(
        422,
        DATASET_VALUES_NOT_FINITE,
        "Empty or non-finite values",
        {"role": role, "count": int(bad.sum()), "column": column},
    )


def _dataset(table: TableImport, roles: Roles, dataset_id: str) -> SpectralDataset:
    spectral = _check_roles(table, roles)
    X = np.column_stack([table.columns[c] for c in spectral]).astype(np.float64)
    y = np.column_stack([table.columns[c] for c in roles.y]).astype(np.float64) if roles.y else None
    # D4 / N1 (Quan 2026-12-14): allow NaN in X so data.impute and data.interpolate can consume
    # imported datasets; still reject +/-inf in X and any non-finite value in y.
    error = _not_finite("X", spectral, X, allow_nan=True) or (
        y is not None and _not_finite("y", roles.y, y, allow_nan=False)
    )
    if error:
        raise error

    def text(column: str | None) -> list[str] | None:
        return None if column is None else [_cell(v) for v in table.columns[column].tolist()]

    n = table.n_rows
    try:
        axis = Axis([float(c) for c in spectral], roles.axis_unit)
        return SpectralDataset(
            X,
            axis,
            signal_unit=roles.signal_unit,
            sample_ids=text(roles.sample_id) or [f"s{i + 1}" for i in range(n)],
            row_index=np.arange(n),
            source_id=dataset_id,
            group_ids=text(roles.group_id),
            y=y,
            y_columns=roles.y,
            y_units=[""] * len(roles.y),
            classes=text(roles.class_label),
            class_column=roles.class_label,
            metadata={c: table.columns[c] for c in roles.metadata} or None,
        )
    except ValueError as exc:  # e.g. repeated sample IDs, an axis that is not monotonic
        raise invalid(("body", "roles"), str(exc)) from exc


def _info(data: SpectralDataset, name: str, source_files: list[dict[str, str]]) -> dict[str, Any]:
    values = data.axis.values
    lo, hi, p = float(values.min()), float(values.max()), data.n_variables
    groups = set(data.group_ids or ())
    return {
        "dataset_id": data.source_id,
        "name": name,
        "n_samples": data.n_samples,
        "n_variables": p,
        "axis": {
            "unit": data.axis.unit,
            "min": lo,
            "max": hi,
            "step": (hi - lo) / (p - 1) if p > 1 else 0.0,
        },
        "signal_unit": data.signal_unit,
        "y_columns": list(data.y_columns),
        "class_columns": [] if data.class_column is None else [data.class_column],
        "metadata_columns": list(data.metadata or {}),
        "has_groups": data.group_ids is not None,
        "n_groups": len(groups),
        "source_files": source_files,
        "created_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def _users(path: Path, pipelines: tuple[str, ...], dataset_id: str) -> list[str]:
    """Pipelines with a ``data.dataset`` node reading ``dataset_id``."""
    users: list[str] = []
    for pipeline_id in pipelines:
        doc = load_pipeline(path / "pipelines" / f"{pipeline_id}.vcp.json")
        if any(
            n.block_id == DATASET_BLOCK and n.params.get("dataset_id") == dataset_id
            for n in doc.nodes
        ):
            users.append(pipeline_id)
    return users


def make_datasets_router(session: Session) -> APIRouter:
    """Router for the §2.5 import and dataset routes of the open project in ``session``."""
    router = APIRouter()

    def known(project_id: str, dataset_id: str) -> Path:
        path, project = session.opened(project_id)
        if dataset_id not in project.datasets:
            raise ApiError(404, DATASET_NOT_FOUND, "Unknown dataset", {"dataset_id": dataset_id})
        return path

    @router.post("/projects/{project_id}/imports", **documented(ImportPreview))
    def inspect(project_id: str, body: Inspect) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        paths = [absolute(p, "paths", i) for i, p in enumerate(body.paths)]
        # shortcut: reads under the lock and may take > 1 s on big files (§1); move to a job
        # if imports of large files block the UI.
        with session.lock:
            session.opened(project_id)
            try:
                table = read_files(paths, body.format_hint)
                source_files = [{"path": p.as_posix(), "sha256": _sha256(p)} for p in paths]
            except OSError as exc:
                raise invalid(
                    ("body", "paths"), f"Cannot read {exc.filename}: {exc.strerror}"
                ) from exc
            import_id = new_id("imp")
            session.imports[import_id] = _Pending(project_id, table, source_files)
        columns = list(table.columns.values())
        return {
            "import_id": import_id,
            "detected_format": table.detected_format,
            "n_rows": table.n_rows,
            "n_columns": table.n_columns,
            "columns": list(table.columns),
            "preview_rows": [
                [_cell(c[i].item()) for c in columns]
                for i in range(min(PREVIEW_ROWS, table.n_rows))
            ],
            "suggested_roles": table.suggested_roles,
            "warnings": list(table.warnings),
            "needs_interpolation": table.needs_interpolation,
        }

    @router.post(
        "/projects/{project_id}/imports/{import_id}/commit",
        status_code=201,
        **documented(DatasetInfo, 201),
    )
    def commit(project_id: str, import_id: str, body: Commit) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            path, project = session.opened(project_id)
            pending = session.imports.get(import_id)
            if not isinstance(pending, _Pending) or pending.project_id != project_id:
                raise ApiError(404, IMPORT_NOT_FOUND, "Unknown import", {"import_id": import_id})
            dataset_id = new_id("ds")
            data = _dataset(pending.table, body.roles, dataset_id)
            try:
                info = save_dataset(
                    path, dataset_id, data, _info(data, body.name, pending.source_files)
                )
            except OSError as exc:
                raise not_writable(path, exc) from exc
            try:
                session.save(datasets=(*project.datasets, dataset_id))
            except ApiError:
                shutil.rmtree(path / "data" / dataset_id, ignore_errors=True)  # no unlisted folder
                raise
            del session.imports[import_id]
            return info

    @router.post(
        "/projects/{project_id}/datasets/{dataset_id}/metadata",
        status_code=201,
        **documented(MergedDataset, 201),
    )
    def merge_metadata_route(  # pyright: ignore[reportUnusedFunction]
        project_id: str, dataset_id: str, body: MergeMetadata
    ) -> dict[str, Any]:
        """Merge a metadata table into a new dataset (§2.5 metadata merge, T6.03b)."""
        with session.lock:
            path = known(project_id, dataset_id)
            project = session.opened(project_id)[1]
            paths = [absolute(p, "paths", i) for i, p in enumerate(body.paths)]
            try:
                table = read_files(paths, body.format_hint)
                source_files = [{"path": p.as_posix(), "sha256": _sha256(p)} for p in paths]
            except OSError as exc:
                raise invalid(
                    ("body", "paths"), f"Cannot read {exc.filename}: {exc.strerror}"
                ) from exc
            sample_column = (
                body.options.sample_id
                if body.options.sample_id is not None
                else table.suggested_roles["sample_id"]
            )
            if sample_column is None:
                raise invalid(("body", "options", "sample_id"), "Name the table's sample-ID column")
            if body.options.metadata is not None:
                columns = list(body.options.metadata)
            else:
                spectral_info = table.suggested_roles["spectral_columns"]
                all_names = list(table.columns)
                spectral_set: set[str] = (
                    set(
                        all_names[
                            all_names.index(spectral_info["from"]) : all_names.index(
                                spectral_info["to"]
                            )
                            + 1
                        ]
                    )
                    if spectral_info is not None
                    else set()
                )
                columns = [c for c in all_names if c != sample_column and c not in spectral_set]
            if not columns:
                raise invalid(("body", "options", "metadata"), "Name at least one metadata column")
            if len(set(columns)) != len(columns):
                raise invalid(("body", "options", "metadata"), "A column is named twice")
            data = load_dataset(path, dataset_id)
            try:
                result = merge_metadata(
                    data.sample_ids,
                    data.metadata,
                    table,
                    sample_id_column=sample_column,
                    metadata_columns=columns,
                )
            except ValueError as exc:
                raise invalid(("body", "options"), str(exc)) from exc
            merged_id = new_id("ds")
            merged = replace(data, metadata=result.metadata, source_id=merged_id)
            info = dataset_info(path, dataset_id)
            info.update(
                dataset_id=merged_id,
                name=body.name,
                metadata_columns=list(result.metadata),
                source_files=[*info["source_files"], *source_files],
                created_at=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
            )
            try:
                saved = save_dataset(path, merged_id, merged, info)
            except OSError as exc:
                raise not_writable(path, exc) from exc
            try:
                session.save(datasets=(*project.datasets, merged_id))
            except ApiError:
                shutil.rmtree(path / "data" / merged_id, ignore_errors=True)
                raise
            return {
                **saved,
                "merge": {
                    "matched": result.matched,
                    "unmatched_dataset": list(result.unmatched_dataset),
                    "unmatched_table": list(result.unmatched_table),
                    "columns": list(columns),
                },
            }

    @router.get("/projects/{project_id}/datasets", **documented(DatasetList))
    def datasets(project_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            path, project = session.opened(project_id)
            return {"datasets": [dataset_info(path, d) for d in project.datasets]}

    @router.get("/projects/{project_id}/datasets/{dataset_id}", **documented(DatasetInfo))
    def dataset(project_id: str, dataset_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            return dataset_info(known(project_id, dataset_id), dataset_id)

    @router.delete("/projects/{project_id}/datasets/{dataset_id}", status_code=204)
    def delete(project_id: str, dataset_id: str, force: bool = False) -> Response:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            path = known(project_id, dataset_id)
            project = session.opened(project_id)[1]
            users = _users(path, project.pipelines, dataset_id)
            if users and not force:
                raise ApiError(
                    409,
                    DATASET_IN_USE,
                    "Dataset is used by a pipeline",
                    {"dataset_id": dataset_id, "pipeline_ids": list[ErrorParam](users)},
                )
            session.save(datasets=tuple(d for d in project.datasets if d != dataset_id))
            # the folder goes after project.json no longer lists it; a leftover folder is harmless
            shutil.rmtree(path / "data" / dataset_id, ignore_errors=True)
        return Response(status_code=204)

    return router
