# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/errors.py
"""Every API error as problem+json with ``code`` and ``message_key`` (DATA_MODEL.md §1, §7).

- :class:`ApiError` (and any other ``VibeChemError``, e.g. ``FormatError``) → its code;
  ``ApiError`` carries its HTTP status, other coded errors are ``422``.
- Request validation (``RequestValidationError``) → ``422 REQUEST_INVALID`` with
  ``params.errors`` = ``[{location, detail}]``; a body that is not JSON → ``400``.
- Framework HTTP errors (unknown path ``404``, wrong method ``405``) → ``REQUEST_INVALID``
  with their status and ``params.detail``.
- Anything else → ``500 ENGINE_INTERNAL_ERROR`` with a ``trace_id``, logged with the
  traceback. Caught by :class:`InternalErrors`, a middleware inside CORS, because
  Starlette sends ``Exception`` handlers' responses from its outermost middleware,
  where the CORS headers are never added (the renderer would see a network error).
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from vibechem_core.errors import ErrorParam, VibeChemError
from vibechem_engine.api.security import problem
from vibechem_engine.ids import new_id

__all__ = [
    "ENGINE_INTERNAL_ERROR",
    "REQUEST_INVALID",
    "ApiError",
    "InternalErrors",
    "install_error_handlers",
]

logger = logging.getLogger(__name__)

REQUEST_INVALID = "REQUEST_INVALID"
ENGINE_INTERNAL_ERROR = "ENGINE_INTERNAL_ERROR"


class ApiError(VibeChemError):
    """A coded error answered with ``status`` (the "HTTP" column of DATA_MODEL.md §7)."""

    def __init__(
        self, status: int, code: str, title: str, params: Mapping[str, ErrorParam] | None = None
    ) -> None:
        super().__init__(code, params)
        self.status = status
        self.title = title


def _coded(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, VibeChemError)
    if isinstance(exc, ApiError):
        return problem(exc.status, exc.code, exc.title, exc.params)
    return problem(422, exc.code, exc.code, exc.params)


def _invalid(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)
    errors: list[dict[str, Any]] = [
        {"location": ".".join(str(p) for p in e.get("loc", ())), "detail": str(e.get("msg", ""))}
        for e in exc.errors()
    ]
    status = 400 if any(e.get("type") == "json_invalid" for e in exc.errors()) else 422
    return problem(status, REQUEST_INVALID, "Invalid request", {"errors": errors})


def _http(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, HTTPException)
    return problem(
        exc.status_code,
        REQUEST_INVALID,
        "Invalid request",
        {"detail": str(exc.detail)},
        headers=exc.headers,
    )


def install_error_handlers(app: FastAPI) -> None:
    """Register the coded, validation and HTTP error handlers and :class:`InternalErrors`.

    Call before ``install_security`` so :class:`InternalErrors` runs inside CORS.
    """
    app.add_exception_handler(VibeChemError, _coded)
    app.add_exception_handler(RequestValidationError, _invalid)
    app.add_exception_handler(HTTPException, _http)
    app.add_middleware(InternalErrors)


class InternalErrors:
    """Turn an uncaught exception into ``500 ENGINE_INTERNAL_ERROR`` with a ``trace_id``.

    If the response had already started, the exception is re-raised (nothing else can
    be sent); it is still logged with its ``trace_id``.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = False

        async def send_tracked(message: Message) -> None:
            nonlocal started
            started = started or message["type"] == "http.response.start"
            await send(message)

        try:
            await self.app(scope, receive, send_tracked)
        except Exception:
            trace_id = new_id("tr")
            logger.exception(
                "unhandled error in %s %s (%s)", scope["method"], scope["path"], trace_id
            )
            if started:
                raise
            response = problem(500, ENGINE_INTERNAL_ERROR, "Engine error", trace_id=trace_id)
            await response(scope, receive, send)
