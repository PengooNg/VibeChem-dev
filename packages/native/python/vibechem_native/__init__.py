# SPDX-License-Identifier: GPL-3.0-or-later
# packages/native/python/vibechem_native/__init__.py
"""Optional C++20 kernels with automatic fallback to NumPy references.

``BACKEND`` is ``"native"`` when the compiled extension ``vibechem_native._core``
imports, otherwise ``"python"`` and every kernel runs its NumPy reference
(TECH_STACK.md §5, ADR-002). Results match within floating-point rounding.
"""

import logging
import operator
import os
from pathlib import Path

import numpy as np
from numpy.typing import ArrayLike, NDArray

from vibechem_native._reference import row_mean_reference

logger = logging.getLogger(__name__)


def _extension_on_disk() -> bool:
    for entry in __path__:
        directory = Path(entry)
        if any(directory.glob("_core*.pyd")) or any(directory.glob("_core*.so")):
            return True
    return False


try:
    from vibechem_native import _core
except (ImportError, OSError) as exc:  # extension not built, hidden, or ABI/DLL broken
    _core = None
    if _extension_on_disk():
        logger.warning(
            "vibechem_native extension exists on disk but failed to import; "
            "using NumPy fallback: %s",
            exc,
            exc_info=True,
        )
    else:
        logger.info("vibechem_native extension unavailable, using NumPy fallback: %s", exc)

BACKEND = "python" if _core is None else "native"

__all__ = ["BACKEND", "ks_farthest", "ks_order", "row_mean"]


def row_mean(X: ArrayLike, n_threads: int = 1) -> NDArray[np.float64]:
    """Mean of each row of a 2-D array.

    Parameters
    ----------
    X : array_like, shape (n_rows, n_cols)
        Values; converted to C-contiguous float64. ``n_cols`` must be > 0.
    n_threads : int, default 1
        Worker threads for the native kernel, capped at the CPU count (ignored by
        the fallback). Must be an integer >= 1 on both backends.

    Returns
    -------
    ndarray of float64, shape (n_rows,)

    Raises
    ------
    ValueError
        If ``X`` is complex, not 2-D, has no columns, or ``n_threads < 1``.
    TypeError
        If ``n_threads`` is not an integer.
    """
    n_threads = operator.index(n_threads)
    if np.iscomplexobj(X):
        raise ValueError("row_mean needs real values, got a complex array")
    X_c = np.ascontiguousarray(X, dtype=np.float64)
    if X_c.ndim != 2 or X_c.shape[1] == 0:
        raise ValueError(f"row_mean needs a 2-D array with at least one column, got {X_c.shape}")
    if n_threads < 1:
        raise ValueError(f"n_threads must be >= 1, got {n_threads}")
    if _core is None:
        return row_mean_reference(X_c)
    out = np.empty(X_c.shape[0], dtype=np.float64)
    _core.row_mean(X_c, out, min(n_threads, _cpus()))
    return out


def _cpus() -> int:
    """CPUs this process may use: affinity and cpusets count, CFS quotas do not (R75;
    Python >= 3.13, else the machine's count)."""
    count = getattr(os, "process_cpu_count", os.cpu_count)()
    return count or 1


def _ks_inputs(
    Zc: ArrayLike, sq: ArrayLike, same: ArrayLike, Y: ArrayLike, n_threads: int
) -> tuple[NDArray[np.float64], NDArray[np.float64], NDArray[np.int64], NDArray[np.float64], int]:
    if _core is None:
        raise RuntimeError("vibechem_native extension unavailable")
    n_threads = operator.index(n_threads)
    if n_threads < 1:
        raise ValueError(f"n_threads must be >= 1, got {n_threads}")
    Zc_c = np.ascontiguousarray(Zc, dtype=np.float64)
    sq_c = np.ascontiguousarray(sq, dtype=np.float64)
    Y_c = np.ascontiguousarray(Y, dtype=np.float64)
    if not (np.isfinite(Zc_c).all() and np.isfinite(sq_c).all() and np.isfinite(Y_c).all()):
        raise ValueError("the Kennard-Stone kernel needs finite values")
    same_c = np.ascontiguousarray(same, dtype=np.int64)
    return Zc_c, sq_c, same_c, Y_c, min(n_threads, _cpus())


def _tie(tie: float) -> float:
    tie = float(tie)
    if not (np.isfinite(tie) and tie >= 0.0):
        raise ValueError(f"tie must be finite and >= 0, got {tie}")
    return tie


def ks_farthest(
    Zc: ArrayLike,
    sq: ArrayLike,
    same: ArrayLike,
    Y: ArrayLike,
    max_x: float,
    max_y: float,
    n_threads: int = 1,
    tie: float = 0.0,
) -> tuple[float, int, int]:
    """Largest Kennard-Stone / SPXY distance and the first pair ``(i, j)``, ``i < j``, in
    row-major order whose distance is within ``tie`` of it (native kernel only; inputs
    as in ``ks_order``).

    Raises
    ------
    RuntimeError
        If the extension is not built (``BACKEND == "python"``).
    ValueError
        If the inputs are inconsistent, not finite, fewer than two rows, or
        ``n_threads < 1``.
    """
    Zc_c, sq_c, same_c, Y_c, threads = _ks_inputs(Zc, sq, same, Y, n_threads)
    assert _core is not None
    return _core.ks_farthest(
        Zc_c, sq_c, same_c, Y_c, float(max_x), float(max_y), threads, _tie(tie)
    )


def ks_order(
    Zc: ArrayLike,
    sq: ArrayLike,
    same: ArrayLike,
    Y: ArrayLike,
    max_x: float,
    max_y: float,
    first: list[int],
    n_select: int,
    n_threads: int = 1,
    tie: float = 0.0,
) -> NDArray[np.intp]:
    """Kennard-Stone max-min order of the first ``n_select`` rows (native kernel only).

    The distance is ``d_x / max_x + d_y / max_y``, built from the inputs of
    ``vibechem_core.blocks.split.kennard_stone.gram_rows`` (``Zc``, ``sq``, ``same``)
    and the response rows ``Y`` (``Y`` with zero columns for Kennard-Stone). This
    function has no NumPy fallback of its own: the split blocks hold the reference
    (``vibechem_core.blocks.split.kennard_stone.ks_order``) and call it instead.

    Parameters
    ----------
    Zc : array_like, shape (n, p)
    sq : array_like, shape (n,)
        Squared row norms of ``Zc``.
    same : array_like of int, shape (n,)
        Equal labels mark equal rows (``d_x = 0``).
    Y : array_like, shape (n, k)
    max_x, max_y : float
        Divisors, > 0.
    first : list of int
        One or two distinct start rows.
    n_select : int
        Rows to order, ``len(first) <= n_select <= n``.
    n_threads : int, default 1
        Worker threads, capped at the CPU count; the order does not depend on it.
    tie : float, default 0
        Values within ``tie`` of the largest count as tied; the lowest row wins
        (``vibechem_core.blocks.split.kennard_stone.tie_tol``).

    Returns
    -------
    ndarray of intp, shape (n_select,)

    Raises
    ------
    RuntimeError
        If the extension is not built (``BACKEND == "python"``).
    ValueError
        If the inputs are inconsistent, not finite, or ``n_threads < 1``.
    """
    Zc_c, sq_c, same_c, Y_c, threads = _ks_inputs(Zc, sq, same, Y, n_threads)
    assert _core is not None
    order = np.full(n_select, -1, dtype=np.int64)
    order[: len(first)] = first
    _core.ks_order(
        Zc_c, sq_c, same_c, Y_c, float(max_x), float(max_y), order, len(first), threads, _tie(tie)
    )
    return order.astype(np.intp, copy=False)
