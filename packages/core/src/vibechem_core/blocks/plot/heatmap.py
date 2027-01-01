# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/plot/heatmap.py
"""
Block:          Heat map
Class:          plot
Ports:          in  -> spectra | table | results : Spectra | Table | Results (one of them)
                out -> figure   : Figure
                out -> selected : Spectra (from a Spectra input), else Table
Reference:      Virtanen et al. (2020), Nat. Methods 17, 261-272 (SciPy)
METHODS:        docs/METHODS.md#hierarchical (the clustering that orders rows and columns)
Implementation: wraps ``scipy.cluster.hierarchy.linkage`` and ``leaves_list``
Fitted:         No
Reviewer:       Quan

Samples x variables, or the Pearson correlation matrix of the variables. Clustering only
changes the order and adds the linkage matrix for the dendrogram: Euclidean distances for
values, 1 - r for correlations. A constant variable has no correlation (empty cells).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import Block, Param
from vibechem_core.blocks.plot._common import (
    OUTPUTS,
    TABLE_INPUTS,
    Floats,
    PlotParams,
    Table,
    axis_label,
    invalid,
    load,
    make_figure,
    matrix,
)
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Results, SpectralDataset
from vibechem_core.errors import BlockInputError

# shortcut: pairwise distances and correlations need N² memory (5000 -> 0.2 GB); average the
# rows or cut the axis above it
MAX_PAIRWISE = 5000


@dataclass(frozen=True)
class _Data:
    content: str = Param(
        "values", choices=("values", "correlation"), essential=True, control="segmented"
    )
    columns: str = Param("", essential=True, control="column_picker")
    cluster_rows: bool = Param(False, essential=True)
    cluster_cols: bool = Param(False, essential=True)
    linkage: str = Param("average", choices=("average", "ward", "complete", "single"))
    label_by: str = Param("", control="column_picker")


@dataclass(frozen=True)
class HeatmapParams(PlotParams, _Data):
    pass


def _correlation(M: Floats) -> Floats:
    """Pearson r of every pair of columns; NaN for a constant one."""
    centred = M - M.mean(axis=0)
    constant = np.ptp(M, axis=0) == 0
    unit = centred / np.where(constant, 1.0, np.linalg.norm(centred, axis=0))
    r = np.clip(unit.T @ unit, -1, 1)
    r[constant, :] = r[:, constant] = np.nan
    np.fill_diagonal(r, np.where(constant, np.nan, 1.0))
    return r


def _cluster(observations: Floats, method: str) -> tuple[NDArray[np.intp], Floats | None]:
    """Leaf order and linkage matrix of the rows (or of a condensed distance vector)."""
    from scipy.cluster import hierarchy  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

    if observations.shape[0] < 2 and observations.ndim == 2:
        return np.arange(observations.shape[0], dtype=np.intp), None
    Z: Any = cast(Any, hierarchy).linkage(observations, method=method)
    order: Any = cast(Any, hierarchy).leaves_list(Z)
    return np.asarray(order, dtype=np.intp), np.asarray(Z, dtype=np.float64)


class HeatmapPlot(Block):
    block_id = "plot.heatmap"
    version = "1.0.0"
    icon = "glyph-plot-heatmap"
    references = ("virtanen2020scipy",)
    fitted = False
    cost = "light"
    inputs = TABLE_INPUTS
    outputs = OUTPUTS
    params_type = HeatmapParams
    implementation = ("scipy", "scipy.cluster.hierarchy.linkage")

    def apply(
        self,
        params: HeatmapParams,
        spectra: SpectralDataset | None = None,
        table: Table | None = None,
        results: Results | None = None,
    ) -> dict[str, Any]:
        # Step 1: Samples x variables
        from scipy.spatial.distance import squareform  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        data = load(spectra, table, results)
        selection, selected = data.select(params)
        names, M = matrix(data, params.columns)
        n, p = M.shape
        correlation = params.content == "correlation"
        clustered = params.cluster_rows or params.cluster_cols
        if (correlation or clustered) and not np.isfinite(M).all():
            raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": data.port_id})
        needed = max(
            n if params.cluster_rows and not correlation else 0,
            p if params.cluster_cols or correlation else 0,
        )
        if needed > MAX_PAIRWISE:
            param_id = (
                "content" if correlation else "cluster_rows" if needed == n else "cluster_cols"
            )
            raise invalid(param_id, f"at most {MAX_PAIRWISE} rows or variables")

        rows, cols = np.arange(n, dtype=np.intp), np.arange(p, dtype=np.intp)
        row_linkage = col_linkage = None
        if correlation:
            # Step 2a: Correlation of the variables; one order for both sides, distance 1 - r
            if n < 2:
                raise invalid("content", "a correlation needs at least 2 rows")
            z = _correlation(M)
            if clustered and p > 1:
                if np.isnan(z).any():
                    raise invalid("content", "a constant variable cannot be clustered")
                distance: Any = cast(Any, squareform)(1 - z, checks=False)
                cols, col_linkage = _cluster(np.asarray(distance, dtype=np.float64), params.linkage)
            z = z[np.ix_(cols, cols)]
            y_names, numbers, row_linkage = names[cols], None, col_linkage
        else:
            # Step 2b: Values; rows and columns are ordered separately
            if params.cluster_rows:
                rows, row_linkage = _cluster(M, params.linkage)
            if params.cluster_cols:
                cols, col_linkage = _cluster(M.T, params.linkage)
            z = M[np.ix_(rows, cols)]
            label_by = params.label_by or ("sample_id" if "sample_id" in data.columns else "")
            y_names = data.labels("label_by", label_by)[rows] if label_by else data.rows[rows]
            numbers = data.rows[rows]

        # Step 3: Assemble the figure
        series = [
            {"type": "heatmap", "panel": 0, "z": z, "x": names[cols], "y": y_names, "rows": numbers,
             "row_linkage": row_linkage, "col_linkage": col_linkage}
        ]  # fmt: skip
        spectral = data.spectra is not None and not params.columns
        variable = axis_label(
            key="plot.axis.spectral" if spectral else "plot.axis.variable",
            unit=data.spectra.axis.unit if data.spectra is not None and spectral else None,
        )
        encodings = {"content": params.content, "z_limits": [-1.0, 1.0] if correlation else None}
        figure = make_figure(
            "heatmap", params, series, selection=selection, encodings=encodings,
            x=variable, y=variable if correlation else axis_label(key="plot.axis.sample"),
        )  # fmt: skip
        return {"figure": figure, "selected": selected}
