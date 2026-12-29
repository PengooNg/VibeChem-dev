# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/stats/_common.py
"""Shared input extraction and grouping helpers for the ``stats.*`` blocks."""

from __future__ import annotations

import math
from typing import cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, BLOCK_PARAM_INVALID
from vibechem_core.blocks.explore.integrate import nearest_point
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.stats import BLOCK_STATS_INSUFFICIENT_SAMPLES
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam, ParamError

__all__ = [
    "extract_group_labels",
    "extract_numeric_series",
    "finite_or_raise",
    "group_indices",
    "insufficient",
    "pair_rows",
]


def insufficient(test: str, reason: str, **extra: ErrorParam) -> BlockInputError:
    """A ``BLOCK_STATS_INSUFFICIENT_SAMPLES`` error carrying the test and reason."""
    return BlockInputError(
        BLOCK_STATS_INSUFFICIENT_SAMPLES, {"test": test, "reason": reason, **extra}
    )


def finite_or_raise(
    test: str,
    statistic: float,
    p_value: float,
    *,
    reason: str = "zero_variance",
    **extra: ErrorParam,
) -> tuple[float, float]:
    """Return ``(statistic, p_value)`` or raise if either is not finite."""
    if not (math.isfinite(statistic) and math.isfinite(p_value)):
        raise insufficient(test, reason, **extra)
    return statistic, p_value


def extract_numeric_series(
    spectra: SpectralDataset,
    target: str,
    column: str,
    wavelength: float,
    *,
    param_prefix: str = "",
) -> tuple[NDArray[np.float64], str, str | None]:
    """Extract one numeric 1-D series from ``y``, ``metadata`` or a wavelength column.

    Returns ``(values, column_name, unit)``. Rejects missing inputs with
    ``BLOCK_INPUT_REQUIREMENT_MISSING``/``BLOCK_PARAM_INVALID`` (also a wavelength more than
    one axis step outside the axis) and any non-finite value with ``BLOCK_MISSING_VALUES``.
    """
    if target == "y":
        if spectra.y is None:
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "y"}
            )
        columns = list(spectra.y_columns)
        if not columns:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": f"{param_prefix}column", "reason": "constraint"},
            )
        if column == "":
            idx = 0
        else:
            if column not in columns:
                raise ParamError(
                    BLOCK_PARAM_INVALID,
                    {"param_id": f"{param_prefix}column", "reason": "constraint"},
                )
            idx = columns.index(column)
        values = np.asarray(spectra.y[:, idx], dtype=np.float64).reshape(-1)
        name = columns[idx]
        unit = spectra.y_units[idx] if idx < len(spectra.y_units) else ""
        unit_out = unit if unit else None
    elif target == "metadata":
        meta = spectra.metadata or {}
        if column == "" or column not in meta:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": f"{param_prefix}column", "reason": "constraint"},
            )
        raw = meta[column]
        if raw.dtype.kind not in "biuf":
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {"param_id": f"{param_prefix}column", "reason": "constraint"},
            )
        values = np.asarray(raw, dtype=np.float64).reshape(-1)
        name = column
        unit_out = None
    elif target == "wavelength":
        axis = spectra.axis.values
        idx = nearest_point(axis, wavelength, f"{param_prefix}wavelength")
        values = np.asarray(spectra.X[:, idx], dtype=np.float64).reshape(-1)
        name = f"{float(axis[idx]):g}"
        unit_out = spectra.signal_unit
    else:
        raise ParamError(
            BLOCK_PARAM_INVALID, {"param_id": f"{param_prefix}target", "reason": "not_a_choice"}
        )
    if not np.isfinite(values).all():
        raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
    return values, name, unit_out


def _metadata_label(value: object, *, param_id: str) -> str:
    """Format one metadata cell as a non-empty group label (matching ``explore.snr``)."""
    if isinstance(value, np.generic):
        value = cast(object, value.item())
    if isinstance(value, bool | int):
        return str(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ParamError(BLOCK_PARAM_INVALID, {"param_id": param_id, "reason": "constraint"})
        return str(int(value)) if value.is_integer() and abs(value) < 2**53 else repr(value)
    label = str(value)
    if not label.strip():
        raise ParamError(BLOCK_PARAM_INVALID, {"param_id": param_id, "reason": "constraint"})
    return label


def extract_group_labels(
    spectra: SpectralDataset,
    group_by: str,
    group_column: str,
    *,
    param_id: str = "group_column",
) -> list[str]:
    """Resolve per-row group labels from ``classes``, ``group_ids``, metadata or ``all``."""
    if group_by == "all":
        return ["all"] * spectra.n_samples
    if group_by == "group_ids":
        labels = spectra.group_ids
        if labels is None or any(not g for g in labels):
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "groups"}
            )
        return list(labels)
    if group_by == "classes":
        labels = spectra.classes
        if labels is None or any(not c for c in labels):
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "classes"}
            )
        return list(labels)
    if group_by == "metadata":
        meta = spectra.label_columns()
        if not group_column or group_column not in meta:
            raise ParamError(BLOCK_PARAM_INVALID, {"param_id": param_id, "reason": "constraint"})
        return [_metadata_label(v, param_id=param_id) for v in meta[group_column].tolist()]
    raise ParamError(BLOCK_PARAM_INVALID, {"param_id": "group_by", "reason": "not_a_choice"})


def group_indices(labels: list[str]) -> list[tuple[str, NDArray[np.intp]]]:
    """``(group label, member positions)`` in first-appearance order."""
    order: list[str] = []
    members: dict[str, list[int]] = {}
    for i, label in enumerate(labels):
        if label not in members:
            members[label] = []
            order.append(label)
        members[label].append(i)
    return [(label, np.asarray(members[label], dtype=np.intp)) for label in order]


def pair_rows(
    spectra: SpectralDataset, idx_a: NDArray[np.intp], idx_b: NDArray[np.intp]
) -> tuple[NDArray[np.intp], NDArray[np.intp], str]:
    """The rows of two groups in pair order, and what pairs them.

    ``"group_ids"``: both groups hold the same replicate IDs, each once, so row *i* of either
    result has the same ID (an empty one names no replicate). ``"row_order"``: there are no such
    IDs; the *i*-th rows are a pair.
    """
    if spectra.group_ids is not None:
        at = {spectra.group_ids[int(i)]: int(i) for i in idx_b}
        ids = [spectra.group_ids[int(i)] for i in idx_a]
        if all(ids) and len(at) == len(idx_b) == len(ids) and set(ids) == set(at):
            return idx_a, np.asarray([at[i] for i in ids], dtype=np.intp), "group_ids"
    return idx_a, idx_b, "row_order"
