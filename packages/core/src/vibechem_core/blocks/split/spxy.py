# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/split/spxy.py
"""
Block:          SPXY hold-out split (Kennard-Stone on a joint X-y distance)
Class:          split
Ports:          in  -> spectra : Spectra (requires y)
                out -> folds   : Folds
                out -> train   : Spectra
                out -> test    : Spectra
Reference:      Galvao et al. (2005), Talanta 67(4), 736-740
METHODS:        docs/METHODS.md#spxy, #kennard-stone, #group-aware-split
Implementation: port of the pengoo SPXY distance (Dx/max + Dy/max), Kennard-Stone loop
                from ``split.kennard_stone``
Fitted:         No (row selection is a design step; nothing is fitted on test rows)
Reviewer:       Quan

``start = nearest_mean`` starts with the row whose joint distance to the mean,
||z - mean z|| / max d_x + ||y - mean y|| / max d_y, is smallest. With groups, each
group is replaced by its mean spectrum and mean y.
"""

from __future__ import annotations

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, Block, port
from vibechem_core.blocks.split import (
    BLOCK_CONSTANT_RESPONSE,
    SPLIT_OUTPUTS,
    SplitOutputs,
    holdout,
    n_test_units,
    require_two_groups,
    sampling_units,
    unit_means,
)
from vibechem_core.blocks.split.kennard_stone import (
    KennardStoneParams,
    direct_rows,
    distance_space,
    farthest,
    gram_rows,
    ks_select,
    max_dist,
)
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError


class SPXY(Block):
    block_id = "split.spxy"
    version = "1.1.0"  # R76 tie rule can change the selection (R105 a)
    icon = "glyph-spxy"
    references = ("galvao2005spxy", "kennard1969", "esbensen2010validation")
    fitted = False
    inputs = (port("spectra", "Spectra", requires=("y",)),)
    outputs = SPLIT_OUTPUTS
    params_type = KennardStoneParams

    def apply(self, spectra: SpectralDataset, params: KennardStoneParams) -> SplitOutputs:
        if spectra.y is None:  # the engine checks ``requires``; direct calls still need y
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "y"}
            )
        units = sampling_units(spectra, params.group_aware)
        X, y = unit_means(spectra.X, units), unit_means(spectra.y, units)
        require_two_groups(X.shape[0], params.group_aware and spectra.group_ids is not None)
        n_test = n_test_units(params, X.shape[0])

        # Step 1: d_x on the Kennard-Stone distance space (rows on demand, no n x n matrix)
        n = X.shape[0]
        z = distance_space(X, params)
        x_rows, x_to_mean, gram = gram_rows(z)

        # Step 2: d_y = Euclidean distance between response rows
        y_rows = direct_rows(y)

        # Step 3: Normalise each by its maximum (all y equal -> error, no fall-back to KS)
        # on the unit means, up to rounding: groups can share one mean y while rows differ,
        # and means of the same values summed in another order differ in the last bits
        max_x, max_y = farthest(x_rows, n, gram)[0], max_dist(y_rows, n)
        if max_y <= 1e-10 * float(np.abs(spectra.y).max()):
            raise BlockInputError(BLOCK_CONSTANT_RESPONSE, {"port_id": "spectra"})
        max_x = max_x or 1.0  # identical spectra: the x term is 0 for every pair

        # Step 4: Sum
        def d_xy(idx: NDArray[np.intp]) -> NDArray[np.float64]:
            return x_rows(idx) / max_x + y_rows(idx) / max_y

        to_mean = x_to_mean / max_x + np.linalg.norm(y - y.mean(axis=0), axis=1) / max_y

        # Step 5: Kennard-Stone order on d_xy (native kernel when built); the first n_train
        # units form the training set
        train, backend = ks_select(d_xy, to_mean, params.start, n - n_test, gram, y, (max_x, max_y))
        test_units = np.ones(X.shape[0], dtype=bool)
        test_units[train] = False
        step = f"SPXY(start={params.start}, space={params.space}, backend={backend})"
        return holdout(spectra, test_units, units, params.group_aware, None, step)
