# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/explore/kmeans.py
"""
Block:          k-Means clustering
Class:          explore
Ports:          in  -> spectra  : Spectra
                out -> clusters : Table
                out -> model    : Model (kind projection)
Reference:      Lloyd (1982), IEEE Trans. Inf. Theory 28(2), 129-137;
                Arthur & Vassilvitskii (2007), Proc. 18th SODA, 1027-1035 (k-means++);
                Pedregosa et al. (2011), JMLR 12, 2825-2830 (scikit-learn)
METHODS:        docs/METHODS.md#kmeans
Implementation: wraps ``sklearn.cluster.KMeans`` (Lloyd algorithm) with a
                ``numpy.random.Generator`` seed
Fitted:         Yes (centroids learned on training rows in ``fit``; ``apply`` assigns
                nearest centroid and Euclidean distance on any spectra with matching axis)
Reviewer:       Quan

``clusters`` has columns ``row_index``, ``sample_id``, ``cluster`` (0-based ``0 .. k - 1``)
and ``distance`` (Euclidean distance to the assigned centroid). Exact distance ties go to
the lowest cluster index (``np.argmin``).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, State, port
from vibechem_core.blocks.preprocess import check_axis
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, AxisUnit, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError

INITS = ("k-means++", "random")


@dataclass(frozen=True)
class KMeansParams:
    n_clusters: int = Param(3, min=1, essential=True, control="slider")
    init: str = Param("k-means++", choices=INITS, control="segmented")
    n_init: int = Param(10, min=1, max=100, advanced=True)
    max_iter: int = Param(300, min=1, max=10000, advanced=True)
    seed: int = Param(0, min=0)


class KMeans(Block):
    block_id = "explore.kmeans"
    version = "1.0.0"
    icon = "glyph-kmeans"
    references = ("lloyd1982kmeans", "arthur2007kmeanspp", "pedregosa2011sklearn")
    fitted = True
    cost = "heavy"
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("clusters", "Table"), port("model", "Model"))
    params_type = KMeansParams
    implementation = ("scikit-learn", "sklearn.cluster.KMeans")

    def fit(
        self,
        spectra: SpectralDataset,
        params: KMeansParams,
        rng: np.random.Generator | None = None,
    ) -> State:
        X = _no_nan(spectra.X)
        n = spectra.n_samples

        # Step 1: Reject k > n_train before fitting
        if params.n_clusters > n:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": "n_clusters",
                    "reason": "constraint",
                    "constraint": f"n_clusters <= {n}",
                },
            )

        # Step 2: Draw a 32-bit integer seed from the Generator (no global random state)
        generator = np.random.default_rng(params.seed) if rng is None else rng
        sklearn_seed = int(generator.integers(2**32))

        # Step 3: Fit scikit-learn KMeans (Lloyd algorithm) on the training spectra
        from sklearn.cluster import KMeans as SklearnKMeans  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

        kmeans_cls: Any = SklearnKMeans
        model: Any = kmeans_cls(
            n_clusters=params.n_clusters,
            init=params.init,
            n_init=params.n_init,
            max_iter=params.max_iter,
            random_state=sklearn_seed,
            algorithm="lloyd",
        )
        model.fit(X)
        centers = np.asarray(model.cluster_centers_, dtype=np.float64)

        # Step 4: Store centroids, inertia, iteration count, axis and seed in State (no pickle)
        return State(
            {
                "n_clusters": params.n_clusters,
                "n_train": n,
                "inertia": float(model.inertia_),
                "n_iter": int(model.n_iter_),
                "axis_unit": spectra.axis.unit,
                "seed": params.seed if rng is None else sklearn_seed,
            },
            {
                "centers": centers,
                "axis": spectra.axis.values,
            },
        )

    def apply(
        self,
        spectra: SpectralDataset,
        params: KMeansParams,  # noqa: ARG002  (fitted centroids live in state)
        state: State,
    ) -> dict[str, NDArray[Any]]:
        # Step 5: Verify axis compatibility and finite spectra
        from scipy.spatial.distance import cdist  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        fitted_axis = Axis(state.arrays["axis"], cast(AxisUnit, state.values["axis_unit"]))
        check_axis("spectra", spectra.axis, fitted_axis)
        X = _no_nan(spectra.X)
        centers = state.arrays["centers"]

        # Step 6: Assign each spectrum to its nearest centroid (Euclidean; ties -> lowest index)
        dists: NDArray[np.float64] = np.asarray(
            cast(Any, cdist)(X, centers, metric="euclidean"), dtype=np.float64
        )
        labels = np.argmin(dists, axis=1).astype(np.int64)
        distances = dists[np.arange(X.shape[0]), labels]

        return {
            "row_index": spectra.row_index,
            "sample_id": np.array(spectra.sample_ids, dtype=np.str_),
            "cluster": labels,
            "distance": distances,
        }


def _no_nan(X: NDArray[np.float64]) -> NDArray[np.float64]:
    """``BLOCK_MISSING_VALUES`` for NaN (direct API calls; the engine drops such rows, N1)."""
    if np.isnan(X).any():
        raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
    return X
