# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_exports_figure.py
"""Figure exports: SVG, PNG, PDF, EPS and TIFF with preflight (DATA_MODEL.md §2.9, T6.12a)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from PIL import Image

from vibechem_engine.figures import FigureSpec, render_figure

from .test_datasets import Project, check_error
from .test_exports import _wait_export  # pyright: ignore[reportPrivateUsage]


@pytest.fixture(scope="module", autouse=True)
def _warm_matplotlib() -> None:  # pyright: ignore[reportUnusedFunction]
    """Pay matplotlib's first-use font cache scan (many seconds on macOS) outside the 5 s export wait."""
    spec = FigureSpec.model_validate(
        {"panels": [{"kind": "line", "series": [{"x": [0.0, 1.0], "y": [0.0, 1.0]}]}]}
    )
    render_figure(spec, "png")


def _options(**changes: Any) -> dict[str, Any]:
    options: dict[str, Any] = {
        "template": "single",
        "panels": [
            {
                "kind": "line",
                "x_label": "Wavenumber (cm⁻¹)",
                "y_label": "Absorbance",
                "invert_x": True,
                "series": [
                    {
                        "label": "mean",
                        "x": [4000.0, 3998.0, 3996.0],
                        "y": [0.12, 0.13, 0.11],
                    }
                ],
            }
        ],
    }
    options.update(changes)
    return options


def _export(proj: Project, fmt: str, out: Path, options: dict[str, Any]) -> Any:
    body = {"kind": "figure", "format": fmt, "output_path": str(out), "options": options}
    return proj.client.post(f"{proj.url}/exports", json=body, headers=proj.auth)


def _post_body(proj: Project, body: dict[str, Any]) -> Any:
    return proj.client.post(f"{proj.url}/exports", json=body, headers=proj.auth)


@pytest.mark.parametrize(
    ("fmt", "name"),
    [
        ("svg", "figure.svg"),
        ("png", "figure.png"),
        ("pdf", "figure.pdf"),
        ("eps", "figure.eps"),
        ("tiff", "figure.tiff"),
        ("tiff", "figure.tif"),
    ],
)
def test_each_figure_format_exports_with_a_matching_preflight(
    client: Any, auth: dict[str, str], tmp_path: Path, fmt: str, name: str
) -> None:
    proj = Project(client, auth, tmp_path / "fig.vibechem")
    out = tmp_path / "exports" / "nested" / name
    response = _export(proj, fmt, out, _options())
    assert response.status_code == 202, response.text
    export_id = response.json()["export_id"]
    assert export_id.startswith("exp_")
    done = _wait_export(proj, export_id)
    assert done["status"] == "succeeded", done
    assert done["error"] is None
    assert done["output_path"] == str(out)
    assert out.is_file()

    preflight = done["preflight"]
    assert preflight is not None
    assert set(preflight) == {
        "width_mm",
        "height_mm",
        "width_px",
        "height_px",
        "dpi",
        "min_font_pt",
        "file_size_bytes",
        "warnings",
    }
    # single template 85 mm wide, one panel: height 85 * 0.75 = 63.75 mm, 300 dpi
    width_px = round(85.0 / 25.4 * 300)
    height_px = round(63.75 / 25.4 * 300)
    assert preflight["width_px"] == width_px
    assert preflight["height_px"] == height_px
    assert preflight["width_mm"] == pytest.approx(width_px / 300 * 25.4)
    assert preflight["height_mm"] == pytest.approx(height_px / 300 * 25.4)
    assert preflight["dpi"] == 300
    assert preflight["min_font_pt"] == 8
    assert preflight["warnings"] == []
    assert preflight["file_size_bytes"] == out.stat().st_size
    if fmt == "png":
        with Image.open(out) as image:
            assert image.size == (preflight["width_px"], preflight["height_px"])


def test_figure_provenance_sidecar_matches_spec_and_preflight(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "prov.vibechem")
    out = tmp_path / "figure.png"
    options = _options(provenance=True, dpi=600, font_pt=7)
    response = _export(proj, "png", out, options)
    assert response.status_code == 202, response.text
    done = _wait_export(proj, response.json()["export_id"])
    assert done["status"] == "succeeded", done

    sidecar = Path(f"{out}.vcp.json")
    assert sidecar.is_file()
    body = json.loads(sidecar.read_text(encoding="utf-8"))
    assert body["kind"] == "figure"
    assert body["format"] == "png"
    assert isinstance(body["vibechem_version"], str)
    assert body["vibechem_version"]
    assert body["preflight"] == done["preflight"]
    assert body["spec"] == FigureSpec.model_validate(options).model_dump(mode="json")
    assert body["spec"]["provenance"] is True
    assert body["spec"]["dpi"] == 600
    assert body["spec"]["font_pt"] == 7
    assert body["preflight"]["dpi"] == 600
    assert body["preflight"]["min_font_pt"] == 7


def test_figure_refuses_wrong_suffix_and_output_inside_project(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "paths.vibechem")
    for fmt, name in (("png", "figure.jpg"), ("svg", "figure.png"), ("tiff", "figure.png")):
        out = tmp_path / name
        body = check_error(_export(proj, fmt, out, _options()), 422, "REQUEST_INVALID")
        assert body["params"]["errors"][0]["location"] == "body.output_path"
        assert not out.exists()

    inside = proj.folder / "figure.png"
    body = check_error(_export(proj, "png", inside, _options()), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "body.output_path"
    assert not inside.exists()

    body = check_error(_export(proj, "png", tmp_path / "figure.png", _options(dpi=71)),
                       422, "REQUEST_INVALID")  # fmt: skip
    assert body["params"]["errors"][0]["location"] == "body.options.dpi"


def test_figure_spec_errors_are_reported_at_body_options(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "spec.vibechem")
    out = tmp_path / "figure.svg"

    cases = [
        (_options(dpi=1201), "body.options.dpi"),
        (_options(template="custom"), "body.options.width_mm"),
        (_options(template="single", width_mm=85.0), "body.options.width_mm"),
        (_options(unknown_field=1), "body.options.unknown_field"),
        (_options(panels=[]), "body.options.panels"),
        (
            _options(panels=[{"kind": "line", "series": [{"x": [0.0, 1.0], "y": [0.0]}]}]),
            "body.options.panels.0.series.0.y",
        ),
    ]
    for options, location in cases:
        body = check_error(_export(proj, "svg", out, options), 422, "REQUEST_INVALID")
        assert body["params"]["errors"][0]["location"] == location
        assert not out.exists()


def test_unavailable_export_kinds_and_formats_stay_unavailable(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "unavailable.vibechem")
    out = tmp_path / "out"
    for kind, fmt, path in (
        ("report", "html", out.with_suffix(".html")),
        ("python", "py", out.with_suffix(".py")),
        ("figure", "jpg", out.with_suffix(".jpg")),
    ):
        body = check_error(
            _post_body(
                proj,
                {
                    "kind": kind,
                    "format": fmt,
                    "output_path": str(path),
                    "options": _options(),
                },
            ),
            422,
            "EXPORT_FORMAT_UNAVAILABLE",
        )
        assert body["code"] == "EXPORT_FORMAT_UNAVAILABLE"
        assert not path.exists()


def test_non_figure_export_has_null_preflight(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "data.vibechem")
    dataset_id = proj.import_csv().json()["dataset_id"]
    out = tmp_path / "data.csv"
    response = proj.client.post(
        f"{proj.url}/exports",
        json={
            "kind": "data",
            "format": "csv",
            "output_path": str(out),
            "options": {"dataset_id": dataset_id},
        },
        headers=proj.auth,
    )
    assert response.status_code == 202, response.text
    done = _wait_export(proj, response.json()["export_id"])
    assert done["status"] == "succeeded", done
    assert done["preflight"] is None
    assert out.is_file()

    # queued/running state also carries preflight: null
    initial = response.json()
    assert "preflight" in initial
    assert initial["preflight"] is None
