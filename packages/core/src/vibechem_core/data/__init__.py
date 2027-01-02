# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/data/__init__.py
"""Spectral data model: ``SpectralDataset``, ``Axis``, ``Spatial``, ``FoldSet``, ``Results`` (DATA_MODEL.md §4.2)."""

from vibechem_core.data.axis import AXIS_UNITS, Axis, AxisUnit, Spatial, draws_descending
from vibechem_core.data.dataset import SpectralDataset
from vibechem_core.data.folds import Fold, FoldSet
from vibechem_core.data.results import Results

__all__ = [
    "AXIS_UNITS",
    "Axis",
    "AxisUnit",
    "Fold",
    "FoldSet",
    "Results",
    "Spatial",
    "SpectralDataset",
    "draws_descending",
]
