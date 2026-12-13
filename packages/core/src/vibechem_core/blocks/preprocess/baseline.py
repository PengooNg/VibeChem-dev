# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/preprocess/baseline.py
"""
Block:          Baseline correction (polynomial, ALS, airPLS, SNIP, rubber-band, linear)
Class:          preprocess
Ports:          in  -> spectra : Spectra
                out -> spectra : Spectra
Reference:      Eilers & Boelens (2005), Anal. Chem. 77, 573-577 (AsLS);
                Zhang, Chen & Liang (2010), Sci. China Chem. 53, 1572-1578 (airPLS);
                Ryan et al. (1988), Nucl. Instrum. Methods B 34, 396-402 (SNIP);
                Morhac et al. (2008), Appl. Spectrosc. 62, 91-106 (SNIP clipping)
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

import numpy as np
from numpy.typing import NDArray
from pybaselines import Baseline as PyBaseline  # pyright: ignore[reportMissingTypeStubs]

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, port
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import ParamError

METHODS = ("polynomial", "als", "airpls", "snip", "rubberband", "linear")
_PYBASELINES_METHODS = {  # our method name -> (pybaselines call, parameters passed below)
    "polynomial": "poly",
    "als": "asls",
    "airpls": "airpls",
    "snip": "snip",
}


@dataclass(frozen=True)
class BaselineParams:
    method: str = Param("polynomial", choices=METHODS)
    poly_order: int = Param(5, min=1, visible_if=("method", ("polynomial",)))
    lam: float = Param(1e6, min=1e-8, visible_if=("method", ("als", "airpls")))
    p: float = Param(0.01, min=1e-4, max=0.5, visible_if=("method", ("als",)))
    iterations: int = Param(50, min=1, visible_if=("method", ("als", "airpls")))
    window: int = Param(40, min=1, unit="points", visible_if=("method", ("snip",)))


def _constraint(param_id: str, value: int | str) -> ParamError:
    return ParamError(
        BLOCK_PARAM_INVALID, {"param_id": param_id, "reason": "constraint", "value": value}
    )


def _pybaselines_baseline(
    y: NDArray[np.float64], x: NDArray[np.float64], params: BaselineParams
) -> NDArray[np.float64]:
    """One row of the chosen pybaselines method (1-D API, one call per spectrum)."""
    fitter = PyBaseline(x_data=x)  # pyright: ignore[reportUnknownVariableType]
    name = _PYBASELINES_METHODS[params.method]
    baseline: NDArray[np.float64]
    if name == "poly":
        baseline = fitter.poly(y, poly_order=params.poly_order)[0]  # pyright: ignore[reportUnknownMemberType, reportUnknownVariableType]
    elif name == "asls":
        baseline = fitter.asls(  # pyright: ignore[reportUnknownMemberType, reportUnknownVariableType]
            y, lam=params.lam, p=params.p, max_iter=params.iterations
        )[0]
    elif name == "airpls":
        baseline = fitter.airpls(  # pyright: ignore[reportUnknownMemberType, reportUnknownVariableType]
            y, lam=params.lam, max_iter=params.iterations
        )[0]
    else:
        baseline = fitter.snip(  # pyright: ignore[reportUnknownMemberType, reportUnknownVariableType]
            y, max_half_window=params.window
        )[0]
    return baseline  # pyright: ignore[reportUnknownVariableType]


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
        X = spectra.X
        n = spectra.n_variables
        method = params.method

        # Step 1: Reject parameters the method cannot use on an axis this short
        if method == "polynomial" and params.poly_order >= n:
            raise _constraint("poly_order", params.poly_order)
        if method in ("als", "airpls") and n < 3:  # the second-difference penalty needs 3 points
            raise _constraint("method", method)
        if method == "snip" and params.window > (n - 1) // 2:
            raise _constraint("window", params.window)

        # Step 2: Sort the axis ascending (a descending wavenumber axis is common)
        order = np.argsort(spectra.axis.values, kind="stable")
        X_sorted = X[:, order]

        # Step 3: Estimate every spectrum's baseline with the chosen method
        baseline = np.empty_like(X)
        for row in range(X.shape[0]):
            baseline[row] = _pybaselines_baseline(X_sorted[row], spectra.axis.values[order], params)

        # Step 4: Subtract the baseline and restore the input column order
        corrected = np.empty_like(X)
        corrected[:, order] = X_sorted - baseline

        return spectra.with_X(corrected, step=f"Baseline(method={method})")
