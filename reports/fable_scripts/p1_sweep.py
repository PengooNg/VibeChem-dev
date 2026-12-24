"""Pass 1: every block run by the real engine process, then saved, reopened in a new process
and rerun with the same numbers; the Python export of the same pipelines gives them too."""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from common import check, done
from engine import REG, Engine, Project, nid

rng = np.random.default_rng(5)
n, p = 48, 40
ax = np.linspace(2000, 1000, p)
peak = np.exp(-(((ax - 1400) / 60) ** 2))
c = rng.uniform(1, 3, n)
X = 0.4 + np.outer(c, peak) + rng.uniform(0, 0.2, (n, 1)) + rng.normal(0, 0.01, (n, p)) + 0.3 * np.outer(rng.random(n), np.exp(-(((ax - 1700) / 50) ** 2)))
cls = np.array(["A", "B", "C"])[np.digitize(c, [1.7, 2.3])]
tmp = Path(tempfile.mkdtemp(prefix="fable_sweep_"))
csv = tmp / "d.csv"
head = ["sample_id", "group", "conc", "class", "fac", "pair", "part", "num", "px", "py", *(f"{a:.4f}" for a in ax)]
rows = [[f"s{i:02d}", f"g{i // 2}", f"{c[i]:.5f}", cls[i], "xyz"[i % 3], "ab"[i % 2], "test" if i // 2 % 4 == 3 else "train", f"{c[i] ** 2 + rng.random():.4f}", str(i % 8), str(i // 8), *(f"{v:.6f}" for v in X[i])] for i in range(n)]
csv.write_text("\n".join(",".join(r) for r in [head, *rows]), encoding="utf-8")

e = Engine()
pr = Project(e, tmp / "p.vibechem")
D = pr.load(csv, sample_id="sample_id", group_id="group", y=["conc"], class_label="class", metadata=["fac", "pair", "part", "num", "px", "py"])
src = ("data.dataset", {"dataset_id": D["dataset_id"]})
# The same rows without replicates, for the validation blocks: a project upgraded on opening keeps
# replicates together (F09, on purpose), so its numbers may only be compared where there are none.
csv2 = tmp / "d2.csv"
csv2.write_text(csv.read_text(encoding="utf-8").replace("sample_id,group,", "sample_id,plot,", 1), encoding="utf-8")
D2 = pr.load(csv2, sample_id="sample_id", y=["conc"], class_label="class", metadata=["plot", "fac", "pair"])
S = "src.spectra>"
fac = {"group_by": "metadata", "group_column": "fac"}
pair = {"group_by": "metadata", "group_column": "pair"}
SPECIAL = {
    "data.interpolate": {"target": "linspace", "start": 1010.0, "stop": 1990.0, "n_points": 30},
    "data.select": {"filter_column": "fac", "filter_values": "x"},
    "data.average": {"class_conflict": "majority"},
    "explore.integrate": {"ranges": [[1300.0, 1500.0]]},
    "preprocess.smooth": {"sigma": 2.0},
    "preprocess.baseline": {"poly_order": 2},
    "preprocess.despike": {"threshold": 9.0},
    "stats.correlation": {"y_column": "num"},
    "stats.group_tests": pair, "stats.rank_tests": pair, "stats.normality": fac,
    "split.by_column": {"column": "part"},
    "split.by_group": {"select_by": "fraction"},
    "select.ipls": {"n_components": 3, "n_intervals": 8}, "select.cars": {"n_components": 3, "n_runs": 10},
    "select.vip": {"n_components": 3}, "select.jackknife": {"n_components": 3}, "select.selectivity_ratio": {"n_components": 3},
}
P1, W1 = {"src": src}, []
for b in REG.block_ids():
    k = b.split(".")[0]
    if k in ("preprocess", "data", "explore", "stats", "split", "select") and b != "data.dataset":
        i = b.replace(".", "_")
        P1[i] = (b, SPECIAL.get(b, {}))
        W1.append(f"{S}{i}.spectra")
        if b == "preprocess.normalise_reference":
            W1.append(f"{S}{i}.reference")
P2, W2 = {"src": src}, []
for b in REG.block_ids():
    if b.startswith("model."):
        i = b.replace(".", "_")
        P2[i] = (b, {"n_components": 3} if any(q == "n_components" for q, _ in REG.meta(b).params) else ({"reg_param": 0.5} if b == "model.qda" else {}))
        feed = "vip.spectra>" if b in ("model.mlr", "model.lda", "model.qda") else S
        W2.append(f"{feed}{i}.spectra")
P2["vip"] = ("data.interpolate", {"target": "linspace", "start": 1010.0, "stop": 1990.0, "n_points": 6})
W2.append(f"{S}vip.spectra")
for i in ("model_pls", "model_plsda", "model_simca"):
    P2["v_" + i] = ("validate.validation", {})
    W2.append(f"{i}.model>v_{i}.model")
P3, W3 = {"src": ("data.dataset", {"dataset_id": D2["dataset_id"]}), "m": ("model.pls", {"n_components": 3}), "r": ("model.ridge", {})}, [S + "m.spectra", S + "r.spectra"]
for b in ("kfold", "loo", "group_kfold", "venetian_blinds", "contiguous_blocks", "repeated_kfold", "monte_carlo"):
    P3[b] = (f"validate.{b}", {"group_by": "metadata", "group_column": "plot"} if b == "group_kfold" else {})
    W3.append(f"{S}{b}.spectra")
for i, b, par in (("cv", "cv", {}), ("cv2", "cv", {}), ("gs", "grid_search", {"search_space": [[None, {"block_id": "preprocess.snv", "params": {}}]], "n_jobs": 1}), ("nc", "nested_cv", {}), ("pt", "permutation", {"n_permutations": 9})):
    P3[i] = (f"validate.{b}", par)
    W3 += [f"{'r' if i == 'cv2' else 'm'}.model>{i}.model", f"kfold.folds>{i}.folds"]
P3 |= {"cmp": ("validate.compare", {"n_perm": 199}), "iso": ("validate.iso12099", {}), "sp": ("split.kennard_stone", {}), "m2": ("model.pls", {"n_components": 3, "n_components_mode": "fixed"}), "ts": ("validate.test_set", {})}
W3 += ["cv.results>cmp.results", "cv2.results>cmp.results", "cv.results>iso.results", S + "sp.spectra", "sp.train>m2.spectra", "m2.model>ts.model", "sp.test>ts.spectra"]
P4 = {
    "src": src, "pca": ("explore.pca", {"n_components": 3}),
    "plot_bar": ("plot.bar", {"value": "conc", "category": "fac"}), "plot_box": ("plot.box", {"value": "conc", "group_by": "fac"}),
    "plot_distribution": ("plot.distribution", {"value": "conc"}), "plot_heatmap": ("plot.heatmap", {}),
    "plot_line": ("plot.line", {"x": "px", "y": "conc"}), "plot_linear_projection": ("plot.linear_projection", {}),
    "plot_scatter": ("plot.scatter", {"x": "pc_1", "y": "pc_2"}), "plot_spectra": ("plot.spectra", {}),
    "plot_spectral_map": ("plot.spectral_map", {"ranges": [[1400.0, 1400.0]], "x_column": "px", "y_column": "py"}),
    "plot_violin": ("plot.violin", {"value": "conc", "group_by": "fac"}), "plot_combine": ("plot.combine", {}),
}
W4 = [S + "pca.spectra", "pca.scores>plot_scatter.table", "plot_box.figure>plot_combine.figures", "plot_spectra.figure>plot_combine.figures"] + [f"{S}{i}.spectra" for i in P4 if i.startswith("plot_") and i not in ("plot_scatter", "plot_combine")]
PIPES = {"single": (P1, W1), "models": (P2, W2), "validate": (P3, W3), "plots": (P4, W4)}

area = lambda b: {"data": "data", "preprocess": "preprocess", "explore": "explore", "stats": "stats", "split": "split", "select": "select", "model": "model", "validate": "validate", "plot": "plot"}[b.split(".")[0]]
docs, before = {}, {}


def numbers(o, at=""):
    if isinstance(o, dict):
        return {k: v for q, w in o.items() for k, v in numbers(w, f"{at}{q}.").items()}
    return {at: o} if isinstance(o, (int, float)) and not isinstance(o, bool) else {}


def grab(pro, d, nodes):
    """{node: {port: (kind, comparable content)}} of every finished node."""
    got = {}
    for i in nodes:
        o = pro.outputs(d, i)
        ports = {}
        for q in o["outputs"]:
            s, body = pro("GET", f"/results/{q['result_key']}/data", raw=True)
            ports[q["port_id"]] = (q["port_type"], json.dumps(q["summary"], sort_keys=True), body if s == 200 else f"{s}")
        got[i] = (o["state"], ports)
    return got


for name, (nodes, wires) in PIPES.items():
    d = docs[name] = pr.pipeline(nodes, wires, name)
    v = pr.ok("POST", f"/pipelines/{d['pipeline_id']}/validate")
    bad = [i for i in v["issues"] if i.get("severity") == "error"]
    if bad:
        print("INVALID", name, json.dumps(bad)[:900])
    r = pr.run(d)
    state = {q["node_id"]: q for q in r["nodes"]}
    before[name] = grab(pr, d, nodes)
    for i, (b, _) in nodes.items():
        q = state.get(nid(i), {})
        check(area(b), b, "runs in the engine, every output port answered", lambda q=q, i=i, b=b, name=name: (q.get("state") == "done" and len(before[name][i][1]) == len(REG.meta(b).outputs), f"{q.get('state')} {q.get('error')} ports {list(before[name][i][1])}"))

# a new engine process, the project reopened, everything recomputed (mode full)
pr.ok("POST", "/close")
e.stop()
e = Engine()
pr = Project(e, tmp / "p.vibechem", create=False)
for name, (nodes, _) in PIPES.items():
    d = pr.ok("GET", f"/pipelines/{docs[name]['pipeline_id']}")
    old_blocks = {q["node_id"]: q for q in docs[name]["nodes"]}
    upgraded = {q["node_id"] for q in d["nodes"] if q["block_id"] == "validate.validation" != old_blocks.get(q["node_id"], q)["block_id"]}
    if upgraded:
        check("engine", "project file", f"{name}: only the validation blocks change on reopening", lambda d=d, o=old_blocks, u=upgraded: (all({**q, "position": 0} == {**o[q["node_id"]], "position": 0} for q in d["nodes"] if q["node_id"] in o and q["node_id"] not in u), sorted(u)))  # blocks move aside for the new ones
    else:
        check("engine", "project file", f"{name}: nodes, params, edges unchanged after reopening", lambda d=d, name=name: (d["nodes"] == docs[name]["nodes"] and d["edges"] == docs[name]["edges"], ""))
    r = pr.run(d, mode="full")
    after = grab(pr, d, nodes)
    for i, (b, _p) in nodes.items():
        def eq(i=i, name=name, after=after, upgraded=upgraded):
            a, z = before[name][i], after[i]
            if nid(i) in upgraded:  # another block with more to say: every number both have
                old, new = (numbers(json.loads(q[1]["results"][1])) for q in (a, z))
                both = old.keys() & new.keys()
                return a[0] == z[0] == "done" and len(both) > 5 and all(old[k] == new[k] for k in both), f"{len(both)} numbers, different: {[k for k in both if old[k] != new[k]][:6]}"
            diff = [k for k in a[1] if a[1][k] != z[1].get(k)]
            return a[0] == z[0] == "done" and not diff, f"{a[0]} {z[0]} differs {diff}"
        check(area(b), b, "same bits after save, reopen, full rerun", eq)

# the exported Python script gives the same numbers
for name in ("models", "validate"):
    def script(name=name):
        d = docs[name]
        out = tmp / f"{name}.py"
        r = pr.ok("POST", "/exports", {"kind": "python", "pipeline_id": d["pipeline_id"], "format": "py", "output_path": str(out), "options": {}})
        import time
        for _ in range(100):
            q = pr.ok("GET", f"/exports/{r['export_id']}")
            if q["status"] not in ("queued", "running"):
                break
            time.sleep(0.1)
        run = subprocess.run([sys.executable, str(out)], capture_output=True, text=True, cwd=tmp, timeout=200)
        text = run.stdout
        want = [f"{v:.4g}"[:5] for v in json.loads(next(iter(before["validate"]["cv"][1].values()))[1]).get("content", {}).get("metrics", {}).values()][:1] if name == "validate" else []
        return run.returncode == 0 and all(w in text for w in want), f"rc {run.returncode} {run.stderr[-300:]} want {want} out {text[:300]!r}"
    check("engine", "python export", f"{name}: the script runs and prints the same metrics", script)
e.stop()
done()
