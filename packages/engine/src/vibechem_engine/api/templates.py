# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/templates.py
"""Template route: ``GET /templates`` (DATA_MODEL.md §2.6, §6.7).

Lists the built-in templates first (``tpl_nir_pls``, ``tpl_explore_pca``,
``tpl_classification_plsda``), then the open project's user templates from
``<project>/templates/<template_id>.vct.json`` sorted by file name. With no project open
only the built-ins are listed. A user template file that cannot be read or fails
validation is skipped and logged with a warning; it never fails the list.
"""

from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any

from fastapi import APIRouter

from vibechem_engine.api.models import TemplateList, documented
from vibechem_engine.api.projects import Session
from vibechem_engine.formats import FormatError, ProjectFile, TemplateFile, load_template
from vibechem_engine.formats.template import TEMPLATE_ID_PATTERN
from vibechem_engine.templates import builtin_templates

__all__ = ["TEMPLATE_NOT_FOUND", "find_template", "make_templates_router", "summary"]

TEMPLATE_NOT_FOUND = "TEMPLATE_NOT_FOUND"

logger = logging.getLogger(__name__)
_TEMPLATE_ID = re.compile(TEMPLATE_ID_PATTERN)


def summary(template: TemplateFile) -> dict[str, Any]:
    """One ``GET /templates`` entry (also the save-as-template response)."""
    return {
        "template_id": template.template_id,
        "kind": "builtin" if template.title_key is not None else "user",
        "title_key": template.title_key,
        "name": template.name,
        "description_key": template.description_key,
        "task": template.task,
        "n_nodes": len(template.nodes),
    }


def user_templates(path: Path) -> tuple[list[TemplateFile], list[dict[str, str]]]:
    """The project's readable, valid user templates (sorted by file name) and skipped warnings."""
    folder = path / "templates"
    if not folder.is_dir():
        return [], []
    found: list[TemplateFile] = []
    warnings: list[dict[str, str]] = []
    for file in sorted(folder.glob("*.vct.json"), key=lambda item: item.name):
        try:
            found.append(load_template(file))
        except (OSError, FormatError) as exc:
            logger.warning("Skipping template file %s: %s", file, exc)
            reason = (
                str(exc.params.get("reason", "invalid"))
                if isinstance(exc, FormatError)
                else "read_error"
            )
            warnings.append({"file": file.name, "reason": reason})
    return found, warnings


def find_template(
    current: tuple[Path, ProjectFile] | None, template_id: str
) -> TemplateFile | None:
    """The built-in or open-project user template ``template_id``, or ``None``."""
    for template in builtin_templates():
        if template.template_id == template_id:
            return template
    if current is None or _TEMPLATE_ID.fullmatch(template_id) is None:
        return None
    file = current[0] / "templates" / f"{template_id}.vct.json"
    if not file.is_file():
        return None
    return load_template(file)


def make_templates_router(session: Session) -> APIRouter:
    """Router for ``GET /templates``, reading the open project from ``session``."""
    router = APIRouter()

    @router.get("/templates", **documented(TemplateList))
    def templates() -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            current = session.current
            user, warnings = user_templates(current[0]) if current is not None else ([], [])
        return {
            "templates": [summary(t) for t in (*builtin_templates(), *user)],
            "warnings": warnings,
        }

    return router
