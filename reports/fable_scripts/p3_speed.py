"""Pass 3: times of the engine on large but realistic data. Run it alone."""

import json
import tempfile
import time
from pathlib import Path

import numpy as np
from common import LOGS
from engine import Engine, Project

T = Path(tempfile.mkdtemp(prefix="fable_speed_"))
rng = np.random.default_rng(0)
rows = []


def timed(name, fn, n=1):
    t = []
    r = None
    for _ in range(n):
        a = time.perf_counter()
        r = fn()
        t.append(time.perf_counter() - a)
    rows.append((sorted(t)[len(t) // 2], name))
    print(f"{rows[-1][0]:8.2f} s  {name}", flush=True)
    return r


def table(path, n, p):
    ax = np.linspace(1000, 2500, p)
    c = rng.random((n, 4))
    X = c @ np.exp(-(((ax - rng.uniform(1100, 2400, (4, 1))) / 80) ** 2)) + rng.normal(0, 0.003, (n, p)) + 0.2
    y = c @ [3, 1, 0.5, 0.2] + rng.normal(0, 0.05, n)
    with path.open("w", encoding="utf-8") as f:
        f.write("sample_id,group,y," + ",".join(f"{a:.3f}" for a in ax) + "\n")
        for i in range(n):
            f.write(f"s{i},g{i // 3},{y[i]:.5f}," + ",".join(f"{v:.6f}" for v in X[i]) + "\n")
    return path


e = Engine()
rows.append((e.ready_s, "engine process start until it answers"))
print(f"{e.ready_s:8.2f} s  engine start (listening after {e.listening_s:.2f} s)")
big, mid = table(T / "big.csv", 2000, 2000), table(T / "mid.csv", 300, 1000)
pr = Project(e, T / "p.vibechem")
B = timed("import CSV 2,000 x 2,000 (inspect + commit)", lambda: pr.load(big, "big", sample_id="sample_id", group_id="group", y=["y"]))
M = timed("import CSV 300 x 1,000", lambda: pr.load(mid, "mid", sample_id="sample_id", group_id="group", y=["y"]))


def export(kind, fmt, options, **k):
    q = pr.ok("POST", "/exports", {"kind": kind, "format": fmt, "output_path": str(T / f"o.{fmt}"), "options": options, **k})
    while (r := pr.ok("GET", f"/exports/{q['export_id']}"))["status"] in ("queued", "running"):
        time.sleep(0.02)
    assert r["status"] == "succeeded", r


timed("export 300 x 1,000 to Excel", lambda: export("data", "xlsx", {"dataset_id": M["dataset_id"]}))
timed("import that Excel file", lambda: pr.ok("POST", "/imports", {"paths": [str(T / "o.xlsx")]}))
S = "src.spectra>"


def pipe(ds_, nodes, wires, name):
    return pr.pipeline({"src": ("data.dataset", {"dataset_id": ds_["dataset_id"]}), **nodes}, wires, name)


def ok(d, **k):
    r = pr.run(d, **k)
    assert r["status"] == "succeeded", str([n for n in r["nodes"] if n.get("error")])[:400]


d = pipe(B, {"snv": ("preprocess.snv", {})}, [S + "snv.spectra"], "a")
timed("first run of a session: SNV on 2,000 x 2,000", lambda: ok(d))
timed("same run again, all from the cache", lambda: ok(d), 3)
key = pr.outputs(d, "snv")["outputs"][0]["result_key"]
timed("preview, 500 lines", lambda: pr("GET", f"/results/{key}/preview?max_lines=500&rows=0-499", raw=True), 3)
timed("preview, density of 2,000 spectra", lambda: pr("GET", f"/results/{key}/preview", raw=True), 3)
timed("live preview of a slider move (big data)", lambda: pr.ok("POST", f"/pipelines/{d['pipeline_id']}/nodes/nd_snv/preview", {"params": {"ddof": 0}, "max_rows": 20, "width": 800}), 3)
for name, (b, q) in {"PCA": ("explore.pca", {}), "hierarchical clustering": ("explore.hierarchical", {}), "Kennard-Stone split": ("split.kennard_stone", {}), "baseline ALS": ("preprocess.baseline", {"method": "als"}), "spectra plot block": ("plot.spectra", {}), "heatmap plot block": ("plot.heatmap", {})}.items():
    x = pipe(B, {"b": (b, q)}, [S + "b.spectra"], name)
    timed(f"{name}, 2,000 x 2,000", lambda x=x: ok(x))
    if b.startswith("plot"):
        k = next(o for o in pr.outputs(x, "b")["outputs"] if o["port_id"] == "figure")["result_key"]
        timed(f"load the {name.split()[0]} figure into the page", lambda k=k: pr("GET", f"/results/{k}/figure", raw=True))
P = {"m": ("model.pls", {"n_components": 10})}
W = [S + "m.spectra", "m.model>v.model"]
timed("validation 5-fold, PLS 10 LV, 300 x 1,000", lambda: ok(pipe(M, {**P, "v": ("validate.validation", {})}, W, "v1")))
timed("validation 5-fold, PLS 10 LV, 2,000 x 2,000", lambda: ok(pipe(B, {**P, "v": ("validate.validation", {})}, W, "v2")))
timed("nested 5 x 5 folds, 300 x 1,000", lambda: ok(pipe(M, {**P, "v": ("validate.validation", {"tests": json.dumps([{"id": "t", "type": "kfold", "params": {"k": 5}, "inner": {"type": "kfold", "params": {"k": 5}}}])})}, W, "v3")))
timed("permutation test, 100 rounds, 300 x 1,000", lambda: ok(pipe(M, {**P, "v": ("validate.validation", {"tests": json.dumps([{"id": "t", "type": "kfold", "params": {"k": 5}}, {"id": "p", "type": "permutation", "params": {"n_permutations": 100}}])})}, W, "v4")))
for b, q in {"select.cars": {}, "select.ipls": {}, "select.spa": {}, "select.vip": {}}.items():
    timed(f"{b}, 300 x 1,000", lambda b=b, q=q: ok(pipe(M, {"b": (b, q)}, [S + "b.spectra"], b)))
chain = {f"c{i}": ("preprocess.snv" if i % 2 else "preprocess.mean_centre", {}) for i in range(150)}
d150 = timed("save a pipeline of 151 blocks", lambda: pipe(M, chain, [f"{'src' if i % 10 == 0 else f'c{i - 1}'}.spectra>c{i}.spectra" for i in range(150)], "chain"))
timed("validate a pipeline of 151 blocks (after every edit)", lambda: pr.ok("POST", f"/pipelines/{d150['pipeline_id']}/validate"), 3)
timed("run 151 light blocks on 300 x 1,000", lambda: ok(d150))
pr.ok("POST", "/close")
timed("open the project again", lambda: Project(e, T / "p.vibechem", create=False))
e.stop()
rows.sort(reverse=True)
(LOGS / "speed_engine.json").write_text(json.dumps(rows), encoding="utf-8")
print("\nslowest:")
for t, name in rows[:14]:
    print(f"{t:8.2f} s  {name}")
