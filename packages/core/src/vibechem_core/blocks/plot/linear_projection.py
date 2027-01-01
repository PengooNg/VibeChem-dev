# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/plot/linear_projection.py
"""
Block:          Linear projection (biplot)
Class:          plot
Ports:          in  -> spectra | table | results : Spectra | Table | Results (one of them)
                out -> figure   : Figure
                out -> selected : Spectra (from a Spectra input), else Table
Reference:      Gabriel (1971), Biometrika 58(3), 453-467 (biplot)
METHODS:        docs/METHODS.md#pca (scores, loadings and their sign)
Implementation: own NumPy code on ``scipy.linalg.eigh``
Fitted:         No (a view of the connected rows; ``explore.pca`` gives a model to reuse)
Reviewer:       Quan

Samples (scores) and variables (loading vectors) on two principal components of the chosen
columns. The vectors are stretched by one common factor to fit the scores, so only their
directions and relative lengths mean something; the longest ``n_vectors`` are returned.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast

import numpy as np

from vibechem_core.block import Block, Param
from vibechem_core.blocks.plot._common import (
    OUTPUTS,
    TABLE_INPUTS,
    Item,
    PlotParams,
    Table,
    axis_label,
    invalid,
    load,
    make_figure,
    matrix,
    mean_sd,
)
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Results, SpectralDataset
from vibechem_core.errors import BlockInputError


@dataclass(frozen=True)
class _Data:
    columns: str = Param("", essential=True, control="column_picker")
    color_by: str = Param("", essential=True, control="column_picker")
    label_by: str = Param("", essential=True, control="column_picker")
    scaling: str = Param(
        "autoscale", choices=("autoscale", "centre"), essential=True, control="segmented"
    )
    x_component: int = Param(1, min=1, max=20)
    y_component: int = Param(2, min=1, max=20)
    n_vectors: int = Param(20, min=0, max=500, control="slider")


@dataclass(frozen=True)
class LinearProjectionParams(PlotParams, _Data):
    pass


class LinearProjectionPlot(Block):
    block_id = "plot.linear_projection"
    version = "1.0.0"
    icon = "glyph-plot-linear-projection"
    fitted = False
    cost = "light"
    inputs = TABLE_INPUTS
    outputs = OUTPUTS
    references = ("gabriel1971biplot", "virtanen2020scipy")
    params_type = LinearProjectionParams

    def apply(
        self,
        params: LinearProjectionParams,
        spectra: SpectralDataset | None = None,
        table: Table | None = None,
        results: Results | None = None,
    ) -> dict[str, Any]:
        from scipy import linalg  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        data = load(spectra, table, results)
        selection, selected = data.select(params)
        names, M = matrix(data, params.columns)
        if not np.isfinite(M).all():
            raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": data.port_id})

        # Step 1: Divide the columns by their SD (autoscale), then centre them; a constant
        # column has nothing to show and becomes exactly 0
        constant = np.ptp(M, axis=0) == 0
        divisor = np.ones(M.shape[1])
        if params.scaling == "autoscale":
            divisor = np.where(constant, 1.0, mean_sd(M)[1])
        scaled = np.where(constant, 0.0, M / divisor)
        centred = scaled - scaled.mean(axis=0)

        # Step 2: The first components from the eigenvectors of the smaller of X X' and X' X;
        # eigenvalues within rounding noise of zero (also from the centring) are no components
        # shortcut: a component below about 1e-13 of the variance is noise here; use an SVD
        # (as explore.pca, much slower) if anyone has to see one
        wide = centred.shape[1] > centred.shape[0]
        gram = centred @ centred.T if wide else centred.T @ centred
        m, total = gram.shape[0], float(np.trace(gram))
        axes = (params.x_component, params.y_component)
        k = min(max(axes), m)
        found: Any = cast(Any, linalg).eigh(gram, subset_by_index=[m - k, m - 1])
        values, vectors = (np.asarray(a, dtype=np.float64)[..., ::-1] for a in found)
        eps = float(np.finfo(np.float64).eps) * max(M.shape)
        rank = int((values > max(10 * eps * total, (eps * np.linalg.norm(scaled)) ** 2)).sum())
        for param_id, a in zip(("x_component", "y_component"), axes, strict=True):
            if a > rank:
                raise invalid(param_id, f"at most {rank} components in these columns", str(a))
        at = np.array(axes) - 1
        loadings = vectors[:, at]
        if wide:
            loadings = centred.T @ loadings / np.sqrt(values[at])
        scores = centred @ loadings

        # Step 3: The largest-|p| element of each loading is positive (METHODS.md#pca)
        sign = np.sign(loadings[np.abs(loadings).argmax(axis=0), np.arange(2)])
        scores, loadings = scores * sign, loadings * sign

        # Step 4: Longest vectors, stretched to the largest score
        length = np.linalg.norm(loadings, axis=1)
        longest = np.argsort(-length, kind="stable")[: params.n_vectors]
        factor = float(np.abs(scores).max() / length.max())

        # Step 5: One series of samples per colour group, and one of vectors
        scale = bool(params.color_by) and data.is_scale("color_by", params.color_by)
        color = data.number("color_by", params.color_by) if scale else None
        labels = data.labels("label_by", params.label_by) if params.label_by else None
        series: list[Item] = [
            {"type": "points", "panel": 0, "name": name, "x": scores[g, 0], "y": scores[g, 1],
             "rows": data.rows[g], "color": None if color is None else color[g],
             "labels": None if labels is None else labels[g]}
            for name, g in data.groups("color_by", "" if scale else params.color_by)
        ]  # fmt: skip
        series.append(
            {"type": "vectors", "panel": 0, "names": names[longest],
             "x": loadings[longest, 0] * factor, "y": loadings[longest, 1] * factor,
             "loadings": loadings[longest]}
        )  # fmt: skip
        encodings = {
            "color_by": params.color_by or None, "color_scale": scale,
            "label_by": params.label_by or None, "components": list(axes),
            "explained_variance_ratio": values[at] / total, "vector_factor": factor,
            "n_variables": int(names.size),
        }  # fmt: skip
        figure = make_figure(
            "linear_projection", params, series, selection=selection, encodings=encodings,
            x=axis_label(f"pc_{axes[0]}"), y=axis_label(f"pc_{axes[1]}"),
        )  # fmt: skip
        return {"figure": figure, "selected": selected}
