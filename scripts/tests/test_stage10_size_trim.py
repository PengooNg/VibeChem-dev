# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/tests/test_stage10_size_trim.py
"""Tests for Stage 10.1 installer size trim (plan_phase7.md §12.5): font and locale cuts."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "app"
OUT = APP / "out" / "renderer"


def test_electron_builder_keeps_only_vibechem_electron_locales() -> None:
    config = yaml.safe_load((APP / "electron-builder.yml").read_text(encoding="utf-8"))
    assert config["electronLanguages"] == ["en-US", "en-GB", "ja", "vi", "zh-CN"]


def _built_assets() -> Path:
    assets = OUT / "assets"
    if not assets.is_dir() or not any(assets.glob("*.css")):
        pnpm = shutil.which("pnpm")  # full path: Windows cannot start the bare name of a .cmd
        if pnpm is None or not (APP / "node_modules").is_dir():
            pytest.skip("app build output missing and pnpm/node_modules unavailable")
        build = subprocess.run(
            [pnpm, "--dir", "app", "build"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
        assert build.returncode == 0, build.stdout + build.stderr
    return assets


def test_renderer_bundle_drops_woff_and_noto_serif_jp_but_keeps_woff2() -> None:
    assets = _built_assets()
    names = [path.name for path in assets.iterdir() if path.is_file()]
    left_woff = [name for name in names if name.endswith(".woff")]
    left_noto = [name for name in names if name.startswith("noto-serif-jp")]
    assert left_woff == [], f"unexpected .woff assets: {left_woff[:5]}"
    assert left_noto == [], f"unexpected noto-serif-jp assets: {left_noto[:5]}"
    assert any(name.endswith(".woff2") for name in names)

    css = "\n".join(path.read_text(encoding="utf-8") for path in sorted(assets.glob("*.css")))
    assert "Noto Serif JP" not in css
    assert "noto-serif-jp" not in css
    assert 'format("woff")' not in css
    assert "format('woff')" not in css
    assert 'format("woff2")' in css or "format('woff2')" in css
    assert "IBM Plex Sans JP" in css
