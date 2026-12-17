# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/app.py
"""FastAPI application factory for the engine API (DATA_MODEL.md §2).

Routes under ``/api/v1``: system, settings, blocks and port types (``routes.py``),
projects (``projects.py``), imports and datasets (``datasets.py``), templates (``templates.py``), pipelines (``pipelines.py``), runs
(``runs.py``), node outputs, results and cache (``results.py``), exports (``exports.py``), predictions (``predictions.py``) and the
``/events`` WebSocket (``events.py``). Every error is problem+json (``errors.py``).
"""

from __future__ import annotations

from fastapi import FastAPI

from vibechem_core.blocks import default_registry
from vibechem_engine import __version__
from vibechem_engine.api.datasets import make_datasets_router
from vibechem_engine.api.errors import install_error_handlers
from vibechem_engine.api.events import EventHub, make_events_router
from vibechem_engine.api.exports import Exports, make_exports_router
from vibechem_engine.api.openapi import install_openapi
from vibechem_engine.api.pipelines import make_pipelines_router
from vibechem_engine.api.predictions import make_predictions_router
from vibechem_engine.api.projects import Session, make_projects_router
from vibechem_engine.api.results import make_results_router
from vibechem_engine.api.routes import make_router
from vibechem_engine.api.runs import Runs, make_runs_router
from vibechem_engine.api.security import install_security
from vibechem_engine.api.templates import make_templates_router

__all__ = ["API_PREFIX", "create_app"]

API_PREFIX = "/api/v1"


def create_app(token: str, *, dev: bool = False) -> FastAPI:
    """Build the engine API.

    Parameters
    ----------
    token : str
        Session token; every request needs ``Authorization: Bearer <token>``.
    dev : bool
        Dev mode (``VIBECHEM_DEV=1``): also allow the Vite dev server origin.
    """
    # No Swagger/ReDoc pages: they load assets from a CDN (no network calls).
    # /openapi.json stays (token-protected) for the generated UI client (T0.10).
    app = FastAPI(title="VibeChem engine", version=__version__, docs_url=None, redoc_url=None)
    install_error_handlers(app)  # before security: its middleware must sit inside CORS
    install_security(app, token, dev=dev)
    registry = default_registry()
    session = Session()
    hub = EventHub()
    runs = Runs(hub, registry)
    exports = Exports(hub)
    app.include_router(make_router(registry, session), prefix=API_PREFIX)
    app.include_router(make_projects_router(session), prefix=API_PREFIX)
    app.include_router(make_datasets_router(session), prefix=API_PREFIX)
    app.include_router(make_templates_router(session), prefix=API_PREFIX)
    app.include_router(make_pipelines_router(session, runs.stale_nodes), prefix=API_PREFIX)
    app.include_router(make_runs_router(session, runs), prefix=API_PREFIX)
    app.include_router(make_results_router(session, runs), prefix=API_PREFIX)
    app.include_router(make_exports_router(session, runs, exports), prefix=API_PREFIX)
    app.include_router(make_predictions_router(session, runs), prefix=API_PREFIX)
    app.include_router(make_events_router(hub, token), prefix=API_PREFIX)
    install_openapi(app)
    return app
