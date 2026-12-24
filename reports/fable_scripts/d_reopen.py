"""Isolates the reopen difference: src > kfold/pls > cv, run, reopen in a new process, run again."""

import json
import tempfile
from pathlib import Path

from common import ROOT
from engine import Engine, Project

tmp = Path(tempfile.mkdtemp(prefix="fable_reopen_"))
e = Engine()
pr = Project(e, tmp / "p.vibechem")
D = pr.load(ROOT / "testdata/datasets/gasoline_nir.csv")
S = "src.spectra>"
d = pr.pipeline({"src": ("data.dataset", {"dataset_id": D["dataset_id"]}), "m": ("model.pls", {"n_components": 6}), "kf": ("validate.kfold", {}), "cv": ("validate.cv", {}), "gs": ("validate.grid_search", {"search_space": [[None, {"block_id": "preprocess.snv", "params": {}}]], "n_jobs": 1})},
                [S + "m.spectra", S + "kf.spectra", "m.model>cv.model", "kf.folds>cv.folds", "m.model>gs.model", "kf.folds>gs.folds"])


def show(pr, d, label, **k):
    r = pr.run(d, **k)
    for n in d["nodes"]:
        for q in pr.outputs(d, n["node_id"])["outputs"]:
            if q["port_type"] == "Results":
                m = q["summary"].get("metrics") or q["summary"]
                print(label, n["node_id"], n["block_id"], "seed", r["seed"], {a: m[a] for a in list(m)[:3]}, "n_lv", m.get("n_lv"))


print("stored format", d.get("format_version"), "revision", d["revision"])
show(pr, d, "first ")
show(pr, d, "again ", mode="full")
pr.ok("POST", "/close")
pr = Project(e, tmp / "p.vibechem", create=False)
q = pr.ok("GET", f"/pipelines/{d['pipeline_id']}")
print("manifest upgrade info:", {k: v for k, v in pr.manifest.items() if k not in ("datasets",)})
print("after reopen: format", q.get("format_version"), "revision", q["revision"], [(n["node_id"], n["block_id"], n["block_version"]) for n in q["nodes"]], q.get("groups"))
for a in d["nodes"]:
    for b in q["nodes"]:
        if a["node_id"] == b["node_id"] and a != b:
            print("changed", json.dumps(a)[:300], "\n   ->", json.dumps(b)[:600])
print(json.dumps(q["edges"])[:900])
show(pr, q, "reopen", mode="full")
e.stop()
