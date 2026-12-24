"""ui_seed.py <folder> [n_chain]: a project with data and a pipeline for the UI scripts."""

import json
import sys
from pathlib import Path

import numpy as np
from engine import Engine, Project

folder = Path(sys.argv[1])
chain = int(sys.argv[2]) if len(sys.argv) > 2 else 0  # extra blocks in rows of ten
folder.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(5)
n, p = 48, 60
ax = np.linspace(2000, 1000, p)
c = rng.uniform(1, 3, n)
X = 0.4 + np.outer(c, np.exp(-(((ax - 1400) / 60) ** 2))) + rng.uniform(0, 0.2, (n, 1)) + rng.normal(0, 0.02, (n, p))
head = ["sample_id", "group", "conc", "class", "fac", *(f"{a:.3f}" for a in ax)]
rows = [[f"s{i:02d}", f"g{i // 2}", f"{c[i]:.5f}", "AB"[int(c[i] > 2)], "xyz"[i % 3], *(f"{v:.6f}" for v in X[i])] for i in range(n)]
csv = folder / "data.csv"
csv.write_text("\n".join(",".join(r) for r in [head, *rows]), encoding="utf-8")
e = Engine()
pr = Project(e, folder / "ui.vibechem")
D = pr.load(csv, name="demo", sample_id="sample_id", group_id="group", y=["conc"], class_label="class", metadata=["fac"])
S = "src.spectra>"
nodes = {"src": ("data.dataset", {"dataset_id": D["dataset_id"]}), "snv": ("preprocess.snv", {}), "pls": ("model.pls", {"n_components": 4}), "val": ("validate.validation", {}), "pca": ("explore.pca", {"n_components": 3}), "spec": ("plot.spectra", {}), "scat": ("plot.scatter", {"x": "pc_1", "y": "pc_2"})}
wires = [S + "snv.spectra", "snv.spectra>pls.spectra", "pls.model>val.model", "snv.spectra>pca.spectra", "snv.spectra>spec.spectra", "pca.scores>scat.table"]
if "two" in sys.argv:  # a second model for the Compare models view
    nodes["pcr"] = ("model.pcr", {"n_components": 4})
    wires += ["snv.spectra>pcr.spectra", "pcr.model>val.model"]
last = "src"
for i in range(chain):
    nodes[f"c{i}"] = ("preprocess.mean_centre", {}) if i % 2 else ("preprocess.snv", {})
    wires.append(f"{last if i % 10 else 'src'}.spectra>c{i}.spectra")
    last = f"c{i}"
d = pr.pipeline(nodes, wires, "main")
pr.ok("POST", "/close")
e.stop()
print(json.dumps({"project": str(folder / "ui.vibechem"), "csv": str(csv), "pipeline": d["pipeline_id"], "dataset": D["dataset_id"]}))
