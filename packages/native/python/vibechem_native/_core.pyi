# SPDX-License-Identifier: GPL-3.0-or-later
# Type stub for the compiled extension (bindings/module.cpp); keep in sync by hand.
import numpy as np
from numpy.typing import NDArray

def row_mean(X: NDArray[np.float64], out: NDArray[np.float64], n_threads: int = 1) -> None: ...
def ks_farthest(
    Zc: NDArray[np.float64],
    sq: NDArray[np.float64],
    same: NDArray[np.int64],
    Y: NDArray[np.float64],
    max_x: float,
    max_y: float,
    n_threads: int = 1,
    tie: float = 0.0,
) -> tuple[float, int, int]: ...
def ks_order(
    Zc: NDArray[np.float64],
    sq: NDArray[np.float64],
    same: NDArray[np.int64],
    Y: NDArray[np.float64],
    max_x: float,
    max_y: float,
    order: NDArray[np.int64],
    n_first: int,
    n_threads: int = 1,
    tie: float = 0.0,
) -> None: ...
def raise_in_worker(n_threads: int) -> None: ...
