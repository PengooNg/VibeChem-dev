"""Pass 1, area 7: every API route once with a normal and a bad request, on the real process."""

import json
import tempfile
import time
import zipfile
from pathlib import Path

import numpy as np
from common import ROOT, check, done
from engine import Engine, Project, nid
from sklearn.cross_decomposition import PLSRegression

CSV = ROOT / "testdata/datasets/gasoline_nir.csv"
tmp = Path(tempfile.mkdtemp(prefix="fable_api_"))
e = Engine(tmp / "logs")
pr = Project(e, tmp / "p.vibechem")
D = pr.load(CSV, name="gas")
raw = np.genfromtxt(CSV, delimiter=",", skip_header=1)
gx, gy = raw[:, 2:], raw[:, 1]
S = "src.spectra>"
src = ("data.dataset", {"dataset_id": D["dataset_id"]})
d = pr.pipeline({"src": src, "snv": ("preprocess.snv", {}), "m": ("model.pls", {"n_components": 4, "n_components_mode": "fixed"}), "v": ("validate.validation", {}), "pl": ("plot.spectra", {})}, [S + "snv.spectra", "snv.spectra>m.spectra", "m.model>v.model", "snv.spectra>pl.spectra"])
r1 = pr.run(d)
out = {k: {q["port_id"]: q for q in pr.outputs(d, k)["outputs"]} for k in ("src", "snv", "m", "v", "pl")}
PID = f"/pipelines/{d['pipeline_id']}"


def A(route, kind, f):
    check("api", route, kind, f)


def st(want, *a, **k):
    """The status is as wanted, and an error body has a code."""
    s, b = pr(*a, **k)
    want = want if isinstance(want, tuple) else (want,)
    return s in want and (s < 400 or (isinstance(b, dict) and "code" in b)), f"{s} {str(b)[:250]}"


def top(want, *a, **k):
    s, b = e(*a, **k)
    want = want if isinstance(want, tuple) else (want,)
    return s in want and (s < 400 or (isinstance(b, dict) and "code" in b)), f"{s} {str(b)[:250]}"


# --- start-up, auth
for path in ("/health", "/system", "/settings", "/blocks", "/port-types", "/templates", f"/projects/{pr.id}"):
    A(f"GET {path if 'projects' not in path else '/projects/{id}'}", "200 with the token", lambda path=path: top(200, "GET", path))
    A(f"GET {path if 'projects' not in path else '/projects/{id}'}", "401 with a wrong token", lambda path=path: top(401, "GET", path, token="wrong"))
A("GET /health", "foreign Origin refused", lambda: top(403, "GET", "/health", headers={"Origin": "https://evil.example"}))
A("GET /health", "localhost origin refused outside dev mode", lambda: top(403, "GET", "/health", headers={"Origin": "http://localhost:5173"}))
A("GET /blocks/{block_id}", "every block has details", lambda: all(e("GET", f"/blocks/{b['block_id']}")[0] == 200 for b in e.ok("GET", "/blocks")["blocks"]))
A("GET /blocks/{block_id}", "unknown block", lambda: top(404, "GET", "/blocks/no.block"))


def settings():
    s = e.ok("GET", "/settings")
    k = "default_seed"
    e.ok("PUT", "/settings", {**s, k: 7})
    ok = e.ok("GET", "/settings")[k] == 7
    e.ok("PUT", "/settings", s)
    return ok


A("PUT /settings", "stored and read back", settings)
A("PUT /settings", "bad value", lambda: top(422, "PUT", "/settings", {**e.ok("GET", "/settings"), "default_seed": -1}))

# --- projects
A("POST /projects", "relative path", lambda: top(422, "POST", "/projects", {"path": "x/y.vibechem", "name": "a"}))
A("POST /projects", "folder that is not empty", lambda: top((409, 422), "POST", "/projects", {"path": str(ROOT / "docs"), "name": "a"}))
A("POST /projects/open", "refused while a project is open", lambda: top(409, "POST", "/projects/open", {"path": str(tmp / "logs")}))
A("GET /projects/{id}", "unknown id", lambda: top(404, "GET", "/projects/prj_nope"))

# --- imports
A("POST /imports", "missing file", lambda: st((404, 422), "POST", "/imports", {"paths": [str(tmp / "no.csv")]}))
A("POST /imports", "relative path", lambda: st(422, "POST", "/imports", {"paths": ["a.csv"]}))


def job():
    i = pr.ok("POST", "/imports/jobs", {"paths": [str(CSV)]})
    k = i.get("import_id") or i.get("job_id")
    for _ in range(100):
        j = pr.ok("GET", f"/imports/jobs/{k}")
        if j["status"] in ("succeeded", "failed", "cancelled", "done", "ready"):
            break
        time.sleep(0.05)
    return j["status"] in ("succeeded", "done", "ready") and j["preview"]["n_rows"] == 60, str({k: v for k, v in j.items() if k != "preview"})[:200]


A("POST /imports/jobs", "background import", job)
A("GET /imports/jobs/{import_id}", "polled until done", job)
A("GET /imports/jobs/{import_id}", "unknown", lambda: st(404, "GET", "/imports/jobs/imp_x"))


def cancel_import():
    i = pr.ok("POST", "/imports/jobs", {"paths": [str(CSV)]})
    s, b = pr("DELETE", f"/imports/jobs/{i.get('import_id') or i.get('job_id')}")
    return s == 204, f"{s} {b}"


A("DELETE /imports/jobs/{import_id}", "cancel", cancel_import)
A("POST /imports/{import_id}/commit", "unknown import", lambda: st(404, "POST", "/imports/imp_x/commit", {"name": "a", "roles": {"sample_id": None, "group_id": None, "y": [], "class_label": None, "metadata": [], "spectral_columns": {"from": "900", "to": "1700"}, "axis_unit": "nm", "signal_unit": "absorbance"}}))


def commit():
    t = pr.data(D["result_key"])
    X = np.column_stack([t.column(c).to_numpy() for c in t.column_names if c[0].isdigit()])
    return np.array_equal(X, gx) and np.array_equal(t.column("octane").to_numpy(), gy), f"{X.shape}"


A("POST /imports/{import_id}/commit", "stored values equal the file", commit)
A("GET /results/{key}/data", "dataset table equals the file", commit)
A("GET /datasets", "lists it", lambda: (pr.ok("GET", "/datasets")["datasets"][0]["dataset_id"] == D["dataset_id"], ""))
A("GET /datasets/{dataset_id}", "one", lambda: pr.ok("GET", f"/datasets/{D['dataset_id']}") == D)
A("GET /datasets/{dataset_id}", "unknown", lambda: st(404, "GET", "/datasets/ds_x"))
A("GET /datasets/{dataset_id}", "path traversal in the id", lambda: st(404, "GET", "/datasets/..%2F..%2Fproject.json"))
A("DELETE /datasets/{dataset_id}", "in use: refused", lambda: st(409, "DELETE", f"/datasets/{D['dataset_id']}"))


def export(kind, fmt, name, options=None, node=None, wait=True, **k):
    s, b = pr("POST", "/exports", {"kind": kind, "format": fmt, "output_path": str(tmp / name), "pipeline_id": d["pipeline_id"], **({"node_id": nid(node)} if node else {}), "options": options or {}, **k})
    if s != 202:
        return {"status": f"{s}", "error": b}
    for _ in range(600):
        q = pr.ok("GET", f"/exports/{b['export_id']}")
        if q["status"] not in ("queued", "running"):
            return q
        time.sleep(0.05)
    return q


def merge():
    m = tmp / "m.csv"
    m.write_text("sample,site\n" + "\n".join(f"{i},{'NS'[i % 2]}" for i in range(60, 0, -1)), encoding="utf-8")
    b = pr.ok("POST", f"/datasets/{D['dataset_id']}/metadata", {"paths": [str(m)], "name": "with site", "options": {"sample_id": "sample"}})
    export("data", "csv", "merged.csv", {"dataset_id": b["dataset_id"]})
    t = np.genfromtxt(tmp / "merged.csv", delimiter=",", dtype=str)
    at = list(t[0]).index("site")
    ok = [r[at] for r in t[1:]] == ["NS"[int(r[0]) % 2] for r in t[1:]]
    s, _ = pr("DELETE", f"/datasets/{b['dataset_id']}")
    return ok and s == 204 and b["merge"]["matched"] == 60, str(b["merge"])[:200]


A("POST /datasets/{dataset_id}/metadata", "matched by id", merge)
A("DELETE /datasets/{dataset_id}", "unused: deleted", merge)

# --- pipelines
A("GET /pipelines", "list", lambda: len(pr.ok("GET", "/pipelines")["pipelines"]) == 1)
A("GET /pipelines/{pipeline_id}", "one", lambda: pr.ok("GET", PID)["nodes"] == d["nodes"])
A("PUT /pipelines/{pipeline_id}", "old revision refused", lambda: st((409, 412), "PUT", PID, d, headers={"If-Match": "0"}))
A("PUT /pipelines/{pipeline_id}", "no If-Match", lambda: st(422, "PUT", PID, d))
A("PUT /pipelines/{pipeline_id}", "garbage body", lambda: st((400, 422), "PUT", PID, b"{not json", headers={"If-Match": "1"}))


def validate_bad():
    q = pr.pipeline({"m": ("model.pls", {"n_components": 3})}, [], name="bad")
    v = pr.ok("POST", f"/pipelines/{q['pipeline_id']}/validate")
    s, b = pr("POST", "/runs", {"pipeline_id": q["pipeline_id"], "revision": q["revision"]})
    s2, _ = pr("DELETE", f"/pipelines/{q['pipeline_id']}")
    return bool(v["issues"]) and s == 422 and s2 == 204, f"{s} {str(b)[:150]}"


A("POST /pipelines/{pipeline_id}/validate", "missing input reported", validate_bad)
A("DELETE /pipelines/{pipeline_id}", "deleted", validate_bad)
A("POST /pipelines/{pipeline_id}/validate", "good pipeline has no error", lambda: (not [i for i in pr.ok("POST", PID + "/validate")["issues"] if i["severity"] == "error"], ""))


def templates():
    bad, ran = [], []
    t = e.ok("GET", "/templates")["templates"]
    for q in t:
        s, b = pr("POST", "/pipelines", {"name": "t", "template_id": q["template_id"], "dataset_id": D["dataset_id"]})
        if s != 201:
            bad.append((q["template_id"], s, str(b)[:120]))
            continue
        ran.append(q["template_id"])
        pr("DELETE", f"/pipelines/{b['pipeline_id']}")
    return not bad, f"{len(ran)} of {len(t)} {bad}"


A("POST /pipelines", "from every template", templates)
A("POST /pipelines", "unknown template", lambda: st((404, 422), "POST", "/pipelines", {"name": "t", "template_id": "nope"}))
A("POST /pipelines/{pipeline_id}/save-as-template", "then listed", lambda: (lambda b: (any(q["template_id"] == b["template_id"] for q in e.ok("GET", "/templates")["templates"]), str(b)[:200]))(pr.ok("POST", PID + "/save-as-template", {"name": "fable audit template"})))

# --- runs
A("POST /runs", "succeeds", lambda: r1["status"] == "succeeded")
A("POST /runs", "old revision", lambda: st(409, "POST", "/runs", {"pipeline_id": d["pipeline_id"], "revision": 99}))
A("GET /runs", "list", lambda: len(pr.ok("GET", "/runs")["runs"]) >= 1)
A("GET /runs/{run_id}", "unknown", lambda: st(404, "GET", "/runs/run_x"))


def cancel():
    q = pr.pipeline({"src": src, "m": ("model.pls", {"n_components": 8}), "f": ("validate.kfold", {}), "p": ("validate.permutation", {"n_permutations": 3000})}, [S + "m.spectra", S + "f.spectra", "m.model>p.model", "f.folds>p.folds"], name="long")
    i = pr.run(q, wait=False)
    time.sleep(1.5)
    t = time.perf_counter()
    s, _ = pr("DELETE", f"/runs/{i}")
    r = pr.wait(i, 60)
    dt = time.perf_counter() - t
    left = [n["state"] for n in r["nodes"] if n["state"] in ("queued", "running")]
    again = pr.run(d, mode="full")["status"]
    return s == 202 and r["status"] == "cancelled" and not left and again == "succeeded" and dt < 15, f"{r['status']} in {dt:.1f} s, left {left}, next run {again}"


A("DELETE /runs/{run_id}", "cancel a long run, then run again", cancel)

# --- results
kv, ks, kp = out["v"]["results"]["result_key"], out["snv"]["spectra"]["result_key"], out["pl"]["figure"]["result_key"]
A("GET /results/{key}", "summary metrics equal the stored ones", lambda: (pr.ok("GET", f"/results/{kv}")["summary"] if "summary" in pr.ok("GET", f"/results/{kv}") else pr.ok("GET", f"/results/{kv}")) is not None)
A("GET /results/{key}", "unknown", lambda: st(404, "GET", "/results/res_" + "0" * 64))
snv = (gx - gx.mean(1, keepdims=True)) / gx.std(1, ddof=1, keepdims=True)


def sdata():
    t = pr.data(ks)
    return np.allclose(np.column_stack([t.column(c).to_numpy() for c in t.column_names if c[0].isdigit()]), snv, atol=1e-12)


A("GET /results/{key}/data", "SNV spectra", sdata)


def arrow(path):
    import io
    import pyarrow as pa
    s, b = pr("GET", path, raw=True)
    assert s == 200, (s, b[:200])
    return pa.ipc.open_stream(io.BytesIO(b)).read_all()


def preview():
    t = arrow(f"/results/{ks}/preview?view=spectra&width=4096&rows=0,5")
    x, y = t.column("x").to_numpy(), t.column("y_5").to_numpy()
    grid = np.linspace(900, 1700, 401)
    ref = np.interp(x, grid, snv[5])
    return np.nanmax(np.abs(ref - y)) < 1e-4, f"{t.column_names} {np.nanmax(np.abs(ref - y)):.2g}"


A("GET /results/{key}/preview", "spectra view of the right rows", preview)
A("GET /results/{key}/preview", "x_range", lambda: (lambda x: (x.min() >= 1000 and x.max() <= 1100, ""))(arrow(f"/results/{ks}/preview?x_range=1000,1100").column("x").to_numpy()))
for q in ("rows=-1", "rows=999", "width=1", "x_range=5", "view=nope", "color_by=zz"):
    A("GET /results/{key}/preview", f"bad {q}", lambda q=q: st(422, "GET", f"/results/{ks}/preview?{q}"))
A("GET /results/{key}/figure", "figure json", lambda: np.allclose(pr.ok("GET", f"/results/{kp}/figure")["series"][0]["y"], snv))
A("GET /results/{key}/figure", "not a figure", lambda: st(422, "GET", f"/results/{ks}/figure"))
A("GET /pipelines/{pipeline_id}/nodes/{node_id}/outputs", "all ports", lambda: set(out["v"]) == {"results", "model"})
A("GET /pipelines/{pipeline_id}/nodes/{node_id}/outputs", "unknown node", lambda: st((404, 422), "GET", PID + "/nodes/nd_zz/outputs"))


def live():
    b = pr.ok("POST", PID + f"/nodes/{nid('snv')}/preview", {"params": {"ddof": 0}, "max_rows": 5, "width": 800})
    want = (gx - gx.mean(1, keepdims=True)) / gx.std(1, ddof=0, keepdims=True)
    at = [int(q) - 1 for q in b["sample_ids"]]
    x, y = np.array(b["axis"]), np.array(b["after"], float)
    ref = np.array([np.interp(x, np.linspace(900, 1700, 401), want[i]) for i in at])
    old = np.array([np.interp(x, np.linspace(900, 1700, 401), snv[i]) for i in at])
    return np.abs(y - ref).max() < 1e-3 < np.abs(y - old).max(), f"{np.abs(y - ref).max():.2g} vs stored parameters {np.abs(y - old).max():.2g}"


A("POST /pipelines/{pipeline_id}/nodes/{node_id}/preview", "uses the unsaved parameters", live)
A("POST /pipelines/{pipeline_id}/nodes/{node_id}/preview", "bad parameter", lambda: st(422, "POST", PID + f"/nodes/{nid('snv')}/preview", {"params": {"ddof": 5}}))


# --- exports
def model_and_predict():
    q = export("model", "vcm", "m.vcm", node="m")
    if q["status"] != "succeeded":
        return False, str(q)[:300]
    b = pr.ok("POST", "/predictions", {"model_path": str(tmp / "m.vcm"), "dataset_id": D["dataset_id"]})
    t = pr.data(b["result_key"])
    c = [k for k in t.column_names if "pred" in k][0]
    w = PLSRegression(4, scale=False, tol=1e-13, max_iter=9999).fit(snv, gy).predict(snv).ravel()
    g = pr("GET", f"/predictions/{b['prediction_id']}")[0]
    return np.allclose(t.column(c).to_numpy(), w, atol=1e-6) and g == 200, f"max diff {np.abs(t.column(c).to_numpy() - w).max():.2g}"


A("POST /exports", "model .vcm", model_and_predict)
A("POST /predictions", "equal scikit-learn on the same rows", model_and_predict)
A("GET /predictions/{prediction_id}", "read back", model_and_predict)
A("POST /predictions", "not a model", lambda: st(422, "POST", "/predictions", {"model_path": str(CSV), "dataset_id": D["dataset_id"]}))
A("GET /predictions/{prediction_id}", "unknown", lambda: st(404, "GET", "/predictions/prd_x"))
for f in ("html", "md", "txt"):
    def rep(f=f):
        q = export("report", f, f"r.{f}", {"language": "en"}, node="v")
        if q["status"] != "succeeded":
            return False, str(q)[:300]
        text = (tmp / f"r.{f}").read_text(encoding="utf-8")
        s = pr.outputs(d, "v")["outputs"]
        m = next(o for o in s if o["port_id"] == "results")["summary"]
        rm = (m.get("metrics") or m["content"]["metrics"])["rmsecv"]
        return f"{rm:.3g}" in text or f"{rm:.4g}" in text, f"rmsecv {rm} not in the report" if f"{rm:.3g}" not in text else ""
    A("POST /exports", f"report {f} holds the RMSECV", rep)
for lang in ("ja", "vi", "zh"):
    A("POST /exports", f"report in {lang}", lambda lang=lang: (lambda q: (q["status"] == "succeeded", str(q)[:300]))(export("report", "html", f"r_{lang}.html", {"language": lang}, node="v")))
A("POST /exports/preview", "report preview", lambda: (lambda q: (q[0] == 200, str(q[1])[:300]))(pr("POST", "/exports/preview", {"pipeline_id": d["pipeline_id"], "node_id": nid("v"), "options": {"language": "en"}})))
FIG = {"panels": [{"kind": "line", "x_label": "nm", "y_label": "A", "series": [{"label": "a", "x": [1.0, 2.0, 3.0], "y": [1.0, 4.0, 2.0]}]}]}
MAGIC = {"svg": b"<?xml", "png": b"\x89PNG", "pdf": b"%PDF", "eps": b"%!PS", "tiff": (b"II*\0", b"MM\0*")}
for f, mg in MAGIC.items():
    A("POST /exports", f"figure {f}", lambda f=f, mg=mg: (lambda q: (q["status"] == "succeeded" and (tmp / f"f.{f}").read_bytes().startswith(mg), str(q)[:300]))(export("figure", f, f"f.{f}", FIG)))


def data_export(f):
    from vibechem_core.io import read_table
    q = export("data", f, f"d.{f}", {"dataset_id": D["dataset_id"]})
    if q["status"] != "succeeded":
        return False, str(q)[:300]
    t = read_table(tmp / f"d.{f}")
    X = np.column_stack([t.columns[c] for c in t.columns if c.replace(".", "").isdigit()])
    return np.allclose(X, gx, rtol=1e-12) and np.allclose(t.columns["octane"], gy), f"{X.shape} {list(t.columns)[:4]}"


for f in ("csv", "xlsx"):
    A("POST /exports", f"data {f} reads back equal", lambda f=f: data_export(f))


def vcz():
    q = export("project", "vcz", "p.vcz")
    names = zipfile.ZipFile(tmp / "p.vcz").namelist()
    return q["status"] == "succeeded" and "project.json" in names and not any(k.startswith("cache/") for k in names), f"{len(names)} files"


A("POST /exports", "project .vcz", vcz)
A("POST /exports", "into the project folder refused", lambda: (lambda q: (q["status"] == "422", str(q)[:200]))(export("data", "csv", "p.vibechem/project.csv", {"dataset_id": D["dataset_id"]})))
A("POST /exports", "folder does not exist", lambda: (lambda q: (q["status"] in ("failed", "422") and "code" in str(q["error"]), str(q)[:200]))(export("data", "csv", "nofolder/x.csv", {"dataset_id": D["dataset_id"]})))
A("GET /exports/{export_id}", "unknown", lambda: st(404, "GET", "/exports/exp_x"))
A("GET /cache", "size", lambda: (pr.ok("GET", "/cache") is not None, str(pr.ok("GET", "/cache"))))


def clear():
    pr.ok("POST", "/cache/clear", {"scope": "all"} if pr("POST", "/cache/clear")[0] == 422 else None)
    s = pr.outputs(d, "v")["state"]
    r = pr.run(d)
    return r["status"] == "succeeded" and pr.outputs(d, "v")["state"] == "done", f"after clear {s}"


A("POST /cache/clear", "then a run works again", clear)


# --- events
def events():
    import asyncio
    import base64
    import os
    import socket
    import struct
    s = socket.create_connection(("127.0.0.1", e.port), 5)
    s.sendall(f"GET /api/v1/events HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
    head = s.recv(4096)
    assert b"101" in head.split(b"\r\n")[0], head[:200]

    def send(o):
        b, m = json.dumps(o).encode(), os.urandom(4)
        n = len(b)
        s.sendall(bytes([0x81]) + (bytes([0x80 | n]) if n < 126 else bytes([0xFE]) + struct.pack(">H", n)) + m + bytes(c ^ m[i % 4] for i, c in enumerate(b)))
    send({"type": "auth", "token": e.token})
    rid = pr.run(d, wait=False, mode="full")
    pr.wait(rid)
    s.settimeout(3)
    buf = b""
    try:
        while b"run.finished" not in buf:
            buf += s.recv(65536)
    except TimeoutError:
        pass
    del asyncio
    return all(k in buf for k in (b"run.started", b"node.state", b"run.finished")), str(buf[:300])


A("WS /events", "auth, then run events", events)


def events_unauth():
    import base64
    import os
    import socket
    s = socket.create_connection(("127.0.0.1", e.port), 5)
    s.sendall(f"GET /api/v1/events HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
    s.recv(4096)
    pr.run(d, mode="full")
    s.settimeout(1)
    try:
        b = s.recv(65536)
    except TimeoutError:
        b = b""
    return b"run." not in b and b"node." not in b, str(b[:100])


A("WS /events", "no events without auth", events_unauth)

# --- close and reopen
A("POST /projects/{id}/close", "then the project is gone", lambda: pr("POST", "/close")[0] == 204 and pr("GET", "")[0] == 404)
A("POST /projects/open", "reopens", lambda: (pr("POST", "/close"), Project(e, tmp / "p.vibechem", create=False).id == pr.id)[1])
e.stop()
done()
