# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/baseline.py
# Ported from quasars/orange-spectroscopy orangecontrib/spectroscopy/preprocess/__init__.py
# (RubberbandBaseline, LinearBaseline) and .../preprocess/utils.py (linear_baseline,
# edge_baseline) at commit df9246d7d6d7537b18ef5852e30c6ce212ebc92c (GPL-3.0-or-later).
# Original copyright: Canadian Light Source, Biolab UL, Soleil, Elettra and contributors.
# Changes: Orange Table plumbing replaced by SpectralDataset; NaNs never reach the block
# (METHODS.md N1) so bottleneck/NaN masking is gone; the lower hull only (peak_dir
# PeakNegative, `sub` = View and the `zero_points` option are not ported); a spectrum
# ConvexHull cannot triangulate uses the edge line (osp returns it unchanged);
# `interp1d` replaced by `np.interp`.
"""
Block:          Baseline correction (polynomial, ALS, airPLS, SNIP, rubber-band, linear)
Class:          preprocess
Ports:          in  -> spectra : Spectra
                out -> spectra : Spectra
Reference:      Eilers & Boelens (2005) (AsLS); Zhang, Chen & Liang (2010), Analyst 135,
                1138-1146 (airPLS); Ryan et al. (1988), Nucl. Instrum. Methods B 34,
                396-402 (SNIP); Morhac et al. (2008), Appl. Spectrosc. 62, 91-106 (SNIP clipping)
METHODS:        docs/METHODS.md#baseline
Implementation: wraps pybaselines 1.2.1 (BSD-3) ``Baseline.poly``/``asls``/``airpls``/``snip``
                for four methods; ``rubberband`` and ``linear`` are ports of
                Orange-Spectroscopy (GPL-3.0-or-later) ``RubberbandBaseline`` and
                ``LinearBaseline`` (THIRD_PARTY.md)
Fitted:         No (each spectrum's baseline comes from that spectrum; safe inside CV)
Reviewer:       Quan

Every method sorts the axis ascending, estimates the baseline, and restores the input
column order, so a descending wavenumber axis gives the same corrected spectrum as an
ascending one. Blocks never receive NaN (METHODS.md N1), so the NaN handling of the
sources is not ported.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, port
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import ErrorParam, ParamError

METHODS = ("polynomial", "als", "airpls", "snip", "rubberband", "linear")
_PYBASELINES_METHODS = {  # our method name -> (pybaselines call, parameters passed below)
    "polynomial": "poly",
    "als": "asls",
    "airpls": "airpls",
    "snip": "snip",
}


@dataclass(frozen=True)
class BaselineParams:
    method: str = Param(
        "polynomial", choices=METHODS, essential=True, control="segmented", preview=True
    )
    poly_order: int = Param(
        5,
        min=1,
        visible_if=("method", ("polynomial",)),
        essential=True,
        control="segmented",
        preview=True,
    )
    lam: float = Param(
        1e6,
        min=1e-8,
        visible_if=("method", ("als", "airpls")),
        essential=True,
        control="slider",
        preview=True,
    )
    p: float = Param(
        0.01,
        min=1e-4,
        max=0.5,
        visible_if=("method", ("als",)),
        essential=True,
        control="slider",
        preview=True,
    )
    iterations: int = Param(50, min=1, visible_if=("method", ("als", "airpls")), preview=True)
    window: int = Param(
        40,
        min=1,
        unit="points",
        visible_if=("method", ("snip",)),
        essential=True,
        control="slider",
        preview=True,
    )


def _constraint(param_id: str, value: int | str, max_allowed: int | None = None) -> ParamError:
    details: dict[str, ErrorParam] = {"param_id": param_id, "reason": "constraint", "value": value}
    if max_allowed is not None:
        details["max_allowed"] = max_allowed
    return ParamError(BLOCK_PARAM_INVALID, details)


def _pybaselines_baseline(
    y: NDArray[np.float64], fitter: Any, params: BaselineParams
) -> NDArray[np.float64]:
    """One row of the chosen pybaselines method (1-D API, one call per spectrum)."""
    name = _PYBASELINES_METHODS[params.method]
    baseline: NDArray[np.float64]
    if name == "poly":
        baseline = fitter.poly(y, poly_order=params.poly_order)[0]
    elif name == "asls":
        baseline = fitter.asls(y, lam=params.lam, p=params.p, max_iter=params.iterations)[0]
    elif name == "airpls":
        baseline = fitter.airpls(y, lam=params.lam, max_iter=params.iterations)[0]
    else:
        baseline = fitter.snip(y, max_half_window=params.window)[0]
    return baseline


def _edge_line(y: NDArray[np.float64], x: NDArray[np.float64]) -> NDArray[np.float64]:
    """Straight line through the first and the last point (osp ``edge_baseline``)."""
    if x.size < 2:
        return y.copy()
    fraction = (x - x[0]) / (x[-1] - x[0])
    return y[0] + (y[-1] - y[0]) * fraction


def _lower_hull_baseline(y: NDArray[np.float64], x: NDArray[np.float64]) -> NDArray[np.float64]:
    """Lower convex hull of the spectrum, linearly interpolated (osp ``RubberbandBaseline``).

    Qhull lists a 2-D hull counter-clockwise: rolled to start at the leftmost vertex and cut
    at the rightmost, the vertices are the lower chain, ascending in x.
    """
    from scipy.spatial import ConvexHull, QhullError  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

    try:
        vertices = ConvexHull(np.column_stack((x, y))).vertices
    except (QhullError, ValueError):
        # Fewer than three points, or every point on one line: the hull is the edge line
        return _edge_line(y, x)
    chain = np.roll(vertices, -vertices.argmin())
    chain = chain[: chain.argmax() + 1]
    return np.interp(x, x[chain], y[chain])


class BaselineCorrection(Block):
    block_id = "preprocess.baseline"
    version = "1.0.0"
    icon = "glyph-baseline"
    references = ("eilers2005asls", "zhang2010airpls", "ryan1988snip", "morhac2008snip")
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)
    params_type = BaselineParams

    def apply(self, spectra: SpectralDataset, params: BaselineParams) -> SpectralDataset:
        from pybaselines import Baseline as PyBaseline  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        X = spectra.X
        n = spectra.n_variables
        method = params.method

        # Step 1: Reject parameters the method cannot use on an axis this short
        if method == "polynomial" and params.poly_order >= n:
            raise _constraint("poly_order", params.poly_order, n - 1)
        if method in ("als", "airpls") and n < 3:  # the second-difference penalty needs 3 points
            raise _constraint("method", method)
        if method == "snip" and params.window > (n - 1) // 2:
            raise _constraint("window", params.window, (n - 1) // 2)

        # Step 2: Sort the axis ascending (a descending wavenumber axis is common)
        order = np.argsort(spectra.axis.values, kind="stable")
        X_sorted = X[:, order]

        # Step 3: Estimate every spectrum's baseline with the chosen method
        x = spectra.axis.values[order]
        fitter: Any = PyBaseline(x_data=x) if method in _PYBASELINES_METHODS else None  # pyright: ignore[reportUnknownVariableType]
        baseline = np.empty_like(X)
        for row in range(X.shape[0]):
            if method == "rubberband":
                baseline[row] = _lower_hull_baseline(X_sorted[row], x)
            elif method == "linear":
                baseline[row] = _edge_line(X_sorted[row], x)
            else:
                baseline[row] = _pybaselines_baseline(X_sorted[row], fitter, params)

        # Step 4: Subtract the baseline and restore the input column order
        corrected = np.empty_like(X)
        corrected[:, order] = X_sorted - baseline

        return spectra.with_X(corrected, step=f"Baseline(method={method})")
