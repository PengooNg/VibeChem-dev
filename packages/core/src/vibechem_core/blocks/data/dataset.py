# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/data/dataset.py
"""
Block:          Dataset (data source)
Class:          data
Ports:          (no inputs)
                out -> spectra : Spectra, or one Spectra port per id in ``output_ports``
Reference:      none
METHODS:        none (no computation; DATA_MODEL.md §2.3 "Data source block")
Implementation: own code
Fitted:         No
Reviewer:       Quan
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, port
from vibechem_core.errors import ErrorParam, ParamError

DATASET_PORT = "spectra"
"""The output port of a data node without ``output_ports``: the dataset's first range."""

RESERVED_PORTS = frozenset({"train", "test"})
"""Not allowed in ``output_ports``: the leakage rules read these names as row subsets."""

_PORT_ID = re.compile(r"[a-z][a-z0-9_]*")


@dataclass(frozen=True)
class DatasetParams:
    dataset_id: str = Param("dataset", essential=True)
    output_ports: str = Param("")


def dataset_output_ports(params: Mapping[str, Any]) -> tuple[str, ...]:
    """The output port ids of a data node with ``params`` (DATA_MODEL.md §4.3).

    Raises ``ParamError`` (``BLOCK_PARAM_INVALID``) unless ``output_ports`` is blank or a
    comma-separated list of different snake_case ids, none of them in ``RESERVED_PORTS``.
    """
    value = params.get("output_ports", "")
    if not isinstance(value, str):
        wrong: dict[str, ErrorParam] = {"param_id": "output_ports", "reason": "type"}
        if isinstance(value, int | float):
            wrong["value"] = value
        raise ParamError(BLOCK_PARAM_INVALID, wrong)
    if not value.strip():
        return (DATASET_PORT,)
    ports = tuple(p.strip() for p in value.split(","))
    if len(set(ports)) < len(ports) or not all(
        _PORT_ID.fullmatch(p) and p not in RESERVED_PORTS for p in ports
    ):
        problem: dict[str, ErrorParam] = {
            "param_id": "output_ports",
            "reason": "constraint",
            "constraint": "different snake_case port ids, not train or test",
            "value": value,
        }
        raise ParamError(BLOCK_PARAM_INVALID, problem)
    return ports


class Dataset(Block):
    """Source of a pipeline: the engine supplies the dataset named by ``dataset_id``."""

    block_id = "data.dataset"
    version = "1.0.0"
    icon = "glyph-dataset"
    fitted = False
    inputs = ()
    outputs = (port(DATASET_PORT, "Spectra"),)
    params_type = DatasetParams

    def apply(self, **kwargs: Any) -> Any:  # noqa: ARG002
        # The runner takes a data node's output from ``sources``; reaching here is a bug.
        raise RuntimeError("data.dataset is supplied by the engine and never runs")
