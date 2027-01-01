# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/__init__.py
"""Local HTTP API of the engine (DATA_MODEL.md §1–§2). Start with ``python -m vibechem_engine.api``.

``create_app`` is loaded on first use: ``python -m`` and every loky worker import this package
before ``api/__main__.py``, which must set the BLAS thread count before NumPy loads.
"""

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from vibechem_engine.api.app import API_PREFIX, create_app

__all__ = ["API_PREFIX", "create_app"]


def __getattr__(name: str) -> Any:
    if name not in __all__:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    from vibechem_engine.api import app  # noqa: PLC0415 — lazy, see above

    return getattr(app, name)
