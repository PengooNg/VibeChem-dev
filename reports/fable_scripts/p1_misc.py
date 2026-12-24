"""Pass 1, area 7: graph rules, leakage rules, cache, native kernels, CLI, damaged projects, old formats."""

import copy
import json
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
import vibechem_native as vn
from common import ROOT, check, close, done, ds, rng
from engine import Engine, Project, nid
from pipe import doc, go

from vibechem import Pipeline

CSV = ROOT / "testdata/datasets/gasoline_nir.csv"
tmp = Path(tempfile.mkdtemp(prefix="fable_misc_"))


def E(func, kind, f):
    check("engine", func, kind, f)


# --- native kernels
E("native", "extension is built", lambda: (vn.BACKEND == "native", vn.BACKEND))
Z = rng.normal(size=(400, 30))
E("native row_mean", "1 and 4 threads = NumPy", lambda: close(vn.row_mean(Z), Z.mean(1))[0] and np.array_equal(vn.row_mean(Z, 4), vn.row_mean(Z)))


def ks_plain(Q):
    D = np.sqrt(((Q[:, None] - Q[None]) ** 2).sum(-1))
    i, j = np.unravel_index(D.argmax(), D.shape)
    s, near = [min(i, j), max(i, j)], np.minimum(D[i], D[j])
    near[s] = -1
    while len(s) < len(Q):
        k = int(near.argmax())
        s.append(k)
        near = np.minimum(near, D[k])
        near[s] = -1
    return s


def ks(threads):
    C = Z - Z.mean(0)
    args = (C, (C**2).sum(1), np.arange(len(C)), np.zeros((len(C), 0)), 1.0, 1.0)
    d, i, j = vn.ks_farthest(*args, n_threads=threads)
    got = list(vn.ks_order(*args, [i, j], len(C), n_threads=threads))
    want = ks_plain(Z)
    return got == want and abs(d - np.linalg.norm(Z[i] - Z[j])) < 1e-9, f"{got[:6]} {want[:6]}"


for t in (1, 4):
    E("native ks_order", f"{t} threads = plain NumPy algorithm", lambda t=t: ks(t))


# --- graph rules (in process)
def codes(nodes, wires):
    p = Pipeline(doc({"src": ("data.dataset", {"dataset_id": "cal"}), **nodes}, wires))
    return {i.code for i in p.validate() if i.severity == "error"}


S = "src.spectra>"
M = {"m": ("model.pls", {"n_components": 2})}
E("graph rules", "type mismatch", lambda: (lambda c: (bool(c), str(c)))(codes({**M, "v": ("validate.cv", {})}, [S + "m.spectra", S + "v.model"])))
E("graph rules", "loop", lambda: (lambda c: (bool(c), str(c)))(codes({"a": ("preprocess.snv", {}), "b": ("preprocess.snv", {})}, ["a.spectra>b.spectra", "b.spectra>a.spectra"])))
E("graph rules", "two wires into a single input", lambda: (lambda c: (bool(c), str(c)))(codes({"a": ("preprocess.snv", {}), "b": ("preprocess.snv", {})}, [S + "a.spectra", S + "b.spectra", "a.spectra>b.spectra"])))
E("graph rules", "bad parameter", lambda: (lambda c: (bool(c), str(c)))(codes({"a": ("preprocess.savgol", {"window": 4})}, [S + "a.spectra"])))


def leak(nodes, wires):
    p = Pipeline(doc({"src": ("data.dataset", {"dataset_id": "cal"}), **nodes}, wires))
    from vibechem_engine.compiler import compile_pipeline
    from pipe import REGISTRY
    c = compile_pipeline(p.document, REGISTRY)
    return {i.code for i in c.issues}


LK = [S + "au.spectra", "au.spectra>sp.spectra", "sp.train>m.spectra", "m.model>t.model", "sp.test>t.spectra"]
E("leakage rules", "scaling fitted before the split is reported", lambda: (lambda c: (any("LEAK" in q for q in c), str(c)))(leak({"au": ("preprocess.autoscale", {}), "sp": ("split.random", {}), **M, "t": ("validate.test_set", {})}, LK)))
E("leakage rules", "row-wise SNV before the split is allowed", lambda: (lambda c: (not c, str(c)))(leak({"au": ("preprocess.snv", {}), "sp": ("split.random", {}), **M, "t": ("validate.test_set", {})}, LK)))
E("leakage rules", "selection before the split is reported", lambda: (lambda c: (any("LEAK" in q for q in c), str(c)))(leak({"au": ("select.vip", {}), "sp": ("split.random", {}), **M, "t": ("validate.test_set", {})}, LK)))


def leak_tested_on_training():
    try:
        r, _ = go({**M, "t": ("validate.test_set", {})}, [S + "m.spectra", "m.model>t.model", S + "t.spectra"], ds(Z, y=Z[:, 0]))
        return False, f"ran: {dict(r['t'].metrics)}"
    except Exception as x:  # noqa: BLE001
        return True, str(x)[:200]


E("leakage rules", "test set = training rows is refused", leak_tested_on_training)

# --- CLI
CLI = [str(Path(sys.executable).with_name("vibechem"))]


def cli(*a):
    r = subprocess.run([*CLI, *map(str, a)], capture_output=True, text=True, timeout=120, cwd=tmp)
    return r.returncode, r.stdout, r.stderr


PF = tmp / "p.vcp.json"
dd = doc({"src": ("data.dataset", {"dataset_id": "cal"}), "snv": ("preprocess.snv", {}), "m": ("model.pls", {"n_components": 4, "n_components_mode": "fixed"}), "f": ("validate.venetian_blinds", {}), "v": ("validate.cv", {})}, [S + "snv.spectra", "snv.spectra>m.spectra", S + "f.spectra", "m.model>v.model", "f.folds>v.folds"])
for q in dd["nodes"]:
    q["node_id"] = nid(q["node_id"])
for q in dd["edges"]:
    q["from_node"], q["to_node"] = nid(q["from_node"]), nid(q["to_node"])
dd["pipeline_id"] = "ppl_01JD8VAAAAAAAAAAAAAAAAAAAA"
PF.write_text(json.dumps(dd), encoding="utf-8")


def cli_run():
    c, o, x = cli("run", PF, "--data", f"cal={CSV}", "--json")
    if c:
        return False, x[-300:]
    from sklearn.cross_decomposition import PLSRegression
    raw = np.genfromtxt(CSV, delimiter=",", skip_header=1)
    X, y = raw[:, 2:], raw[:, 1]
    X = (X - X.mean(1, keepdims=True)) / X.std(1, ddof=1, keepdims=True)
    f = np.arange(60) % 5
    e = np.concatenate([PLSRegression(4, scale=False, tol=1e-13).fit(X[f != k], y[f != k]).predict(X[f == k]).ravel() - y[f == k] for k in range(5)])
    m = json.loads(o)[nid("v")]
    return abs(m["rmsecv"] - np.sqrt((e**2).mean())) < 1e-8, f"{m['rmsecv']} vs {np.sqrt((e**2).mean())}"


E("CLI run", "RMSECV equals scikit-learn", cli_run)
E("CLI run", "wrong dataset id", lambda: (lambda r: (r[0] not in (0, 1) and "Traceback" not in r[2] or (r[0] and "Traceback" not in r[2]), f"{r[0]} {r[2][-200:]}"))(cli("run", PF, "--data", f"zz={CSV}")))
E("CLI validate", "good and broken file", lambda: (lambda a, b: (a[0] == 0 and b[0] != 0 and "Traceback" not in b[2], f"{a[0]} {b[0]} {b[2][-150:]}"))(cli("validate", PF), cli("validate", CSV)))
E("CLI blocks list", "one line per block", lambda: (cli("blocks", "list")[1].count("\n") == 86, ""))


def cli_model():
    a = cli("export-model", PF, nid("m"), "--data", f"cal={CSV}", "-o", tmp / "m.vcm")
    b = cli("predict", tmp / "m.vcm", CSV, "-o", tmp / "pred.csv")
    if b[0]:
        b = cli("predict", tmp / "m.vcm", CSV)
    return a[0] == 0 and b[0] == 0, f"{a[2][-150:]} | {b[1][:120]!r} {b[2][-150:]}"


E("CLI export-model", "then predict", cli_model)
E("CLI predict", "from the package", cli_model)
E("CLI predict", "not a package", lambda: (lambda r: (r[0] != 0 and "Traceback" not in r[2], r[2][-200:]))(cli("predict", CSV, CSV)))

# --- damaged and old projects on the real engine
base = tmp / "base.vibechem"
e = Engine()
pr = Project(e, base)
D = pr.load(CSV)
d = pr.pipeline({"src": ("data.dataset", {"dataset_id": D["dataset_id"]}), "snv": ("preprocess.snv", {}), "m": ("model.pls", {"n_components": 3}), "v": ("validate.validation", {})}, [S + "snv.spectra", "snv.spectra>m.spectra", "m.model>v.model"])
pr.run(d)
want = pr.outputs(d, "v")["outputs"][0]["summary"]
pr.ok("POST", "/close")
pfile = f"pipelines/{d['pipeline_id']}.vcp.json"


def opened(change):
    """Copy the project, damage it, open it; returns (status, body, project or None)."""
    p = tmp / f"c{time.monotonic_ns()}.vibechem"
    shutil.copytree(base, p)
    change(p)
    s, b = e("POST", "/projects/open", {"path": str(p)})
    q = None
    if s < 400:
        q = Project.__new__(Project)
        q.e, q.path, q.id, q.manifest, q.url = e, p, b["project_id"], b, f"/projects/{b['project_id']}"
    return s, b, q


def damage(func, kind, change, then=None):
    def f():
        s, b, q = opened(change)
        try:
            if s >= 400:
                return s < 500 and "code" in b, f"{s} {str(b)[:200]}"
            return then(q) if then else (True, "opens")
        finally:
            if q:
                q("POST", "/close")
    E(func, kind, f)


W = lambda rel, text: lambda p: (p / rel).write_text(text, encoding="utf-8")


def edit(rel, fn):
    def f(p):
        o = json.loads((p / rel).read_text(encoding="utf-8"))
        fn(o)
        (p / rel).write_text(json.dumps(o), encoding="utf-8")
    return f


def rerun(q):
    r = q.run(q.ok("GET", f"/pipelines/{d['pipeline_id']}"))
    got = q.outputs(d, "v")["outputs"][0]["summary"]
    return r["status"] == "succeeded" and json.dumps(got.get("metrics", got.get("content"))) == json.dumps(want.get("metrics", want.get("content"))), f"{r['status']}"


damage("project file", "copied folder opens and gives the same numbers", lambda p: None, rerun)
damage("project file", "empty project.json", W("project.json", ""))
damage("project file", "project.json is a list", W("project.json", "[]"))
damage("project file", "newer format version", edit("project.json", lambda o: o.update(format_version=999)))
damage("project file", "path in the dataset list", edit("project.json", lambda o: o.update(datasets=["../../x"])))
damage("project file", "path in the pipeline list", edit("project.json", lambda o: o.update(pipelines=["../../x"])))
damage("project file", "broken pipeline file", W(pfile, "{"), lambda q: (q("GET", f"/pipelines/{d['pipeline_id']}")[0] < 500, str(q("GET", f"/pipelines/{d['pipeline_id']}"))[:200]))
damage("project file", "pipeline of an unknown block", edit(pfile, lambda o: o["nodes"][1].update(block_id="no.block")), lambda q: (q("POST", f"/pipelines/{d['pipeline_id']}/validate")[0] < 500, str(q("POST", f"/pipelines/{d['pipeline_id']}/validate"))[:250]))


def cut_cache(p):
    for f in (p / "cache").rglob("*.npy"):
        f.write_bytes(f.read_bytes()[: max(1, f.stat().st_size // 2)])


damage("cache", "truncated entries are recomputed", cut_cache, rerun)


def flip_cache(p):
    for f in (p / "cache").rglob("*.npy"):
        b = bytearray(f.read_bytes())
        b[-9] ^= 0x7F
        f.write_bytes(bytes(b))


damage("cache", "changed bytes are not used", flip_cache, rerun)


def cut_data(p):
    for f in (p / "data").rglob("*.npy"):
        f.write_bytes(f.read_bytes()[:-50])


damage("project file", "truncated dataset arrays", cut_data, lambda q: (lambda r: (r[0] < 500, str(r)[:250]))(q("POST", "/runs", {"pipeline_id": d["pipeline_id"], "revision": q.ok("GET", f"/pipelines/{d['pipeline_id']}")["revision"], "mode": "full"})))


def old_format(v):
    def f(o):
        o["format_version"] = v
        for n in o["nodes"]:
            for k in ("auto_run", "notes", "tests", "try"):
                n.pop(k, None)
        o["nodes"] = [n for n in o["nodes"] if n["node_id"] != nid("v")] + [{"node_id": "nd_f", "block_id": "validate.venetian_blinds", "block_version": "1.0.0", "params": {}, "position": {"x": 0, "y": 200}, "label": None}, {"node_id": nid("v"), "block_id": "validate.cv", "block_version": "1.1.1", "params": {}, "position": {"x": 600, "y": 0}, "label": None}]
        o["edges"] = [q for q in o["edges"] if q["to_node"] != nid("v")] + [{"edge_id": "eg_f", "from_node": nid("src"), "from_port": "spectra", "to_node": "nd_f", "to_port": "spectra"}, {"edge_id": "eg_v1", "from_node": nid("m"), "from_port": "model", "to_node": nid("v"), "to_port": "model"}, {"edge_id": "eg_v2", "from_node": "nd_f", "from_port": "folds", "to_node": nid("v"), "to_port": "folds"}]
        for k in ("annotations", "groups", "frames"):
            o.pop(k, None)
        if v == 2:
            o["groups"], o["frames"] = [], []
    return edit(pfile, f)


ref = {}


def old_ok(q):
    x = q.ok("GET", f"/pipelines/{d['pipeline_id']}")
    r = q.run(x)
    o = q.outputs(d, "v")["outputs"]
    m = o[0]["summary"].get("metrics") or o[0]["summary"]["content"]["metrics"]
    baks = list((q.path / "pipelines").glob("*.bak-*"))
    direct = json.loads(cli("run", PF2, "--data", f"cal={CSV}", "--json")[1])[nid("v")]["rmsecv"]
    return r["status"] == "succeeded" and x["format_version"] == 3 and len(baks) == 1 and abs(m["rmsecv"] - direct) < 1e-9, f"format {x['format_version']} backups {len(baks)} rmsecv {m['rmsecv']} hand-built {direct}"


d3 = copy.deepcopy(dd)
next(q for q in d3["nodes"] if q["node_id"] == nid("m"))["params"] = {"n_components": 3}
PF2 = tmp / "p2.vcp.json"
PF2.write_text(json.dumps(d3), encoding="utf-8")
for v in (1, 2):
    damage("format 3 conversion", f"format {v} with unshuffled folds: converted, backed up, same RMSECV", old_format(v), old_ok)
e.stop()
done()
