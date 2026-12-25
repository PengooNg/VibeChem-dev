# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/cli/test_cli.py
"""``vibechem`` command line and ``vibechem.Pipeline`` (T2.11 "Done when").

Gasoline rows 1-50, leave-one-out PLS with 3 LV: the CLI's RMSECV must equal the published
value (Mevik & Wehrens 2007, testdata/expected/gasoline_nir_pls.json).
"""

from __future__ import annotations

import csv
import json
import subprocess
import sys
from dataclasses import replace
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

from vibechem import Pipeline, results_of
from vibechem_core.blocks import default_registry
from vibechem_core.io import read_table
from vibechem_core.reference_datasets import load_expected
from vibechem_core.testing import assert_reference
from vibechem_engine.cli import main
from vibechem_engine.cli.data import dataset_from_file, dataset_from_table
from vibechem_engine.formats import load_pipeline

CSV = Path(__file__).parents[4] / "testdata" / "datasets" / "gasoline_nir.csv"
SOURCE = "Mevik & Wehrens 2007, testdata/expected/gasoline_nir_pls.json"


def _node(node_id: str, block_id: str, params: dict[str, Any]) -> dict[str, Any]:
    version = default_registry().meta(block_id).version
    return {"node_id": node_id, "block_id": block_id, "block_version": version, "params": params,
            "position": {"x": 0, "y": 0}, "label": None}  # fmt: skip


def _document(
    pls: dict[str, Any] | None = None, *, edges: list[tuple[str, ...]] | None = None
) -> dict[str, Any]:
    wires = edges or [("nd_a", "spectra", "nd_f", "spectra"), ("nd_a", "spectra", "nd_p", "spectra"),
                      ("nd_p", "model", "nd_c", "model"), ("nd_f", "folds", "nd_c", "folds")]  # fmt: skip
    return {
        "format_version": 1, "pipeline_id": "ppl_1", "name": "gasoline", "revision": 0,
        "nodes": [_node("nd_a", "data.dataset", {"dataset_id": "gas"}),
                  _node("nd_f", "validate.loo", {}),
                  _node("nd_p", "model.pls", pls if pls is not None else {"n_components": 3}),
                  _node("nd_c", "validate.cv", {})],
        "edges": [{"edge_id": f"eg_{i}", "from_node": a, "from_port": b, "to_node": c, "to_port": d}
                  for i, (a, b, c, d) in enumerate(wires)],
        "created_at": "2026-11-28T00:00:00Z", "updated_at": "2026-11-28T00:00:00Z",
    }  # fmt: skip


@pytest.fixture(scope="module")
def table(tmp_path_factory: pytest.TempPathFactory) -> Path:
    lines = CSV.read_text(encoding="utf-8").splitlines()[:51]  # header + samples 1-50
    path = tmp_path_factory.mktemp("data") / "gas50.csv"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def _write(tmp_path: Path, doc: dict[str, Any]) -> Path:
    path = tmp_path / "p.vcp.json"
    path.write_text(json.dumps(doc), encoding="utf-8")
    return path


def test_run_prints_the_published_rmsecv(
    tmp_path: Path, table: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    code = main(["run", str(_write(tmp_path, _document())), "--data", f"gas={table}",
                 "--workers", "2", "--json"])  # fmt: skip
    assert code == 0
    metrics = json.loads(capsys.readouterr().out)["nd_c"]
    name = next(k for k in metrics if k.lower() == "rmsecv")
    expected = load_expected("gasoline_nir_pls")
    assert_reference(method="CLI run, LOO PLS 3 LV RMSECV", dataset="gasoline_nir rows 1-50",
                     actual=metrics[name], expected=expected["values"]["rmsep_cv"][3],
                     rtol=expected["tolerance"]["rtol"], atol=0.0, source=SOURCE)  # fmt: skip


def test_python_api_matches_the_cli_and_is_deterministic(tmp_path: Path, table: Path) -> None:
    path = _write(tmp_path, _document())
    pipeline = Pipeline.load(path)
    assert pipeline.dataset_ids == ("gas",)
    assert pipeline.validate() == []
    data = {"gas": dataset_from_file(table, "gas")}
    first = results_of(pipeline.run(data, max_workers=1), pipeline)["nd_c"].metrics
    second = results_of(pipeline.run(data, max_workers=1), pipeline)["nd_c"].metrics
    assert first == second
    assert load_pipeline(path).name == "gasoline"


def test_run_rejects_missing_and_unused_data(table: Path) -> None:
    pipeline = Pipeline(_document())
    gas = dataset_from_file(table, "gas")
    with pytest.raises(ValueError, match=r"missing for \['gas'\]"):
        pipeline.run({})
    with pytest.raises(ValueError, match=r"not used by any node: \['other'\]"):
        pipeline.run({"gas": gas, "other": gas})


def test_validate_reports_a_bad_parameter_and_a_bad_graph(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["validate", str(_write(tmp_path, _document()))]) == 0
    assert capsys.readouterr().out.strip() == "valid"
    assert main(["validate", str(_write(tmp_path, _document({"n_components": 0})))]) == 1
    assert "BLOCK_PARAM_INVALID at nd_p" in capsys.readouterr().out
    cut = _document(edges=[("nd_a", "spectra", "nd_f", "spectra"), ("nd_f", "folds", "nd_c", "folds"),
                           ("nd_a", "spectra", "nd_p", "spectra")])  # fmt: skip
    assert main(["validate", str(_write(tmp_path, cut))]) == 1
    assert "PIPELINE_REQUIRED_INPUT_MISSING" in capsys.readouterr().out


def test_blocks_list_names_every_block(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["blocks", "list"]) == 0
    ids = [line.split("\t")[0] for line in capsys.readouterr().out.splitlines()]
    assert ids == sorted(ids)
    assert {"data.dataset", "preprocess.snv", "model.pls", "validate.cv"} <= set(ids)


@pytest.mark.parametrize(
    "argv",
    [["run", "{p}"], ["run", "{p}", "--data", "gas"], ["run", "{p}", "--data", "gas={t}", "--data", "gas={t}"],
     ["run", "{p}", "--data", "gas={nofile}"], ["run", "{nofile}"], ["validate", "{nofile}"]],
)  # fmt: skip
def test_usage_errors_exit_2_and_run_nothing(
    argv: list[str], tmp_path: Path, table: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    p = _write(tmp_path, _document())
    nofile = tmp_path / "missing"
    args = [a.format(p=p, t=table, nofile=nofile) for a in argv]
    assert main(args) == 2
    assert "vibechem:" in capsys.readouterr().err


def test_invalid_pipelines_exit_1_and_bad_workers_exit_2(
    tmp_path: Path, table: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    cut = _document(edges=[("nd_a", "spectra", "nd_f", "spectra"), ("nd_f", "folds", "nd_c", "folds"),
                           ("nd_a", "spectra", "nd_p", "spectra")])  # fmt: skip
    unknown = _document()
    unknown["nodes"][2]["block_id"] = "model.nope"
    for doc in (cut, unknown):
        assert main(["run", str(_write(tmp_path, doc)), "--data", f"gas={table}"]) == 1
        assert main(["validate", str(_write(tmp_path, doc))]) == 1
    broken = tmp_path / "broken.vcp.json"
    broken.write_text("{}", encoding="utf-8")
    assert main(["validate", str(broken)]) == 1
    assert main(["run", str(_write(tmp_path, _document())), "--workers", "0"]) == 2
    # validate prints issues to stdout: only the 2 runs, the broken file and --workers warn
    assert capsys.readouterr().err.count("vibechem:") == 4


def test_empty_spectral_cells_are_refused(tmp_path: Path) -> None:
    lines = CSV.read_text(encoding="utf-8").splitlines()[:51]
    cells = lines[2].split(",")
    cells[10] = ""  # one empty spectral cell
    lines[2] = ",".join(cells)
    path = tmp_path / "gap.csv"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="empty or non-numeric"):
        dataset_from_file(path, "gas")


def test_cli_refuses_infinite_y_and_tells_empty_y_groups_and_unknown_units(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    """R71 (d): the CLI hides no gap. An empty Y cell stays, as in the import window (N1)."""
    lines = CSV.read_text(encoding="utf-8").splitlines()[:20]
    cells = lines[2].split(",")
    cells[1] = ""  # octane column
    lines[2] = ",".join(cells)
    bad_y = tmp_path / "bad_y.csv"
    bad_y.write_text("\n".join(lines) + "\n", encoding="utf-8")
    with caplog.at_level("WARNING", logger="vibechem_engine.cli.data"):
        kept = dataset_from_file(bad_y, "gas")
    assert kept.y is not None
    assert np.isnan(kept.y[:, 0]).tolist() == [False, True] + [False] * 17
    assert "1 of 19 rows" in caplog.text

    table = read_table(CSV)
    octane = np.array(table.columns["octane"], dtype=float)
    octane[3] = np.inf
    endless = replace(table, columns={**table.columns, "octane": octane})
    with pytest.raises(ValueError, match="infinite"):
        dataset_from_table(endless, "gas")

    # Empty group cell
    bad_g = tmp_path / "bad_g.csv"
    bad_g.write_text(
        "sample_id,group,1000,1010,1020\ns1,g1,1.0,2.0,3.0\ns2,,1.1,2.1,3.1\n",
        encoding="utf-8",
    )
    with caplog.at_level("WARNING", logger="vibechem_engine.cli.data"):
        assert dataset_from_file(bad_g, "gas").group_ids == ("g1", "")
    assert "1 of 2 cells of the group column" in caplog.text

    # Unknown axis unit warns before falling back to index
    good = tmp_path / "good.csv"
    good.write_text(
        "sample_id,1000,1010,1020\ns1,1.0,2.0,3.0\ns2,1.1,2.1,3.1\n",
        encoding="utf-8",
    )
    tbl = read_table(good)
    tbl.suggested_roles["spectral_columns"]["axis_unit"] = "furlongs"  # type: ignore[index]
    with caplog.at_level("WARNING", logger="vibechem_engine.cli.data"):
        ds = dataset_from_table(tbl, "gas")
    assert ds.axis.unit == "index"
    assert any("furlongs" in rec.message for rec in caplog.records)


def test_bad_arguments_exit_2(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["nonsense"]) == 2
    assert main([]) == 2
    capsys.readouterr()
    assert main(["--help"]) == 0


def test_ctrl_c_exits_130_without_a_traceback(
    tmp_path: Path, table: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def interrupted(*_: object, **__: object) -> None:
        raise KeyboardInterrupt

    monkeypatch.setattr(Pipeline, "run", interrupted)
    code = main(["run", str(_write(tmp_path, _document())), "--data", f"gas={table}"])
    assert code == 130
    assert capsys.readouterr().err == "vibechem: interrupted\n"


def _snv_pls(tmp_path: Path) -> Path:
    doc = _document(edges=[("nd_a", "spectra", "nd_f", "spectra")])
    doc["nodes"] = [
        _node("nd_a", "data.dataset", {"dataset_id": "gas"}),
        _node("nd_s", "preprocess.snv", {}),
        _node("nd_p", "model.pls", {"n_components": 3, "n_components_mode": "fixed"}),
    ]
    doc["edges"] = [
        {
            "edge_id": "eg_0",
            "from_node": "nd_a",
            "from_port": "spectra",
            "to_node": "nd_s",
            "to_port": "spectra",
        },
        {
            "edge_id": "eg_1",
            "from_node": "nd_s",
            "from_port": "spectra",
            "to_node": "nd_p",
            "to_port": "spectra",
        },
    ]
    return _write(tmp_path, doc)


def test_a_saved_package_predicts_the_pipeline_values_in_a_fresh_process(
    tmp_path: Path, table: Path
) -> None:

    file, model = _snv_pls(tmp_path), tmp_path / "gas.vcm"
    code = main(["export-model", str(file), "nd_p", "--data", f"gas={table}", "-o", str(model), "--seed", "4"])  # fmt: skip
    assert code == 0
    want_run = Pipeline.load(file).run({"gas": dataset_from_file(table, "gas")}, seed=4, max_workers=1)  # fmt: skip
    want: Any = cast(Any, want_run.output("nd_p", "predictions"))["y_pred_octane"]
    out = tmp_path / "pred.csv"
    script = "import sys; from vibechem_engine.cli import main; sys.exit(main())"
    done = subprocess.run(
        [sys.executable, "-c", script, "predict", str(model), str(table), "-o", str(out)],
        capture_output=True, text=True, check=False, cwd=tmp_path,
    )  # fmt: skip
    assert done.returncode == 0, done.stderr
    assert json.loads(done.stdout)["axis_check"] == "ok"
    with out.open(encoding="utf-8") as handle:
        got = [float(row["y_pred_octane"]) for row in csv.DictReader(handle)]
    assert max(abs(a - float(b)) for a, b in zip(got, want, strict=True)) <= 1e-12


def test_predict_exit_codes(
    tmp_path: Path, table: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    file, model = _snv_pls(tmp_path), tmp_path / "gas.vcm"
    assert main(["export-model", str(file), "nd_s", "--data", f"gas={table}", "-o", str(model)]) == 1  # fmt: skip
    assert main(["export-model", str(file), "nd_p", "-o", str(model)]) == 2  # no --data
    assert main(["predict", str(tmp_path / "none.vcm"), str(table)]) == 2
    bad = tmp_path / "bad.vcm"
    bad.write_bytes(b"not a zip")
    assert main(["predict", str(bad), str(table)]) == 1
    assert "MODEL_PACKAGE_INVALID" in capsys.readouterr().err
