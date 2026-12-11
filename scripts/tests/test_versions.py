# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/tests/test_versions.py
"""Every package version equals the app version (R121, T5.05d).

The app version in ``app/package.json`` is the single source of truth: the Python package
versions go into every cache key (``vibechem_engine.cache.VERSIONS``) and into Copy
diagnostics, so they must move with each release.
"""

from __future__ import annotations

import json
import re
import tomllib
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
APP_VERSION: str = json.loads((ROOT / "app" / "package.json").read_text(encoding="utf-8"))[
    "version"
]


@pytest.mark.parametrize("package", ["core", "engine", "native"])
def test_python_package_version_is_the_app_version(package: str) -> None:
    path = ROOT / "packages" / package / "pyproject.toml"
    version = tomllib.loads(path.read_text(encoding="utf-8"))["project"]["version"]
    assert version == APP_VERSION, f"{path.relative_to(ROOT)} has {version}, app has {APP_VERSION}"


def test_citation_version_is_the_app_version() -> None:
    text = (ROOT / "CITATION.cff").read_text(encoding="utf-8")
    found = re.search(r'^version:\s*"?([^"\s]+)"?\s*$', text, re.MULTILINE)
    assert found is not None, "CITATION.cff has no version line"
    assert found.group(1) == APP_VERSION


def test_changelog_has_a_section_for_the_app_version() -> None:
    text = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    assert f"## [{APP_VERSION}]" in text, f"CHANGELOG.md has no [{APP_VERSION}] section"
