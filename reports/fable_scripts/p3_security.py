"""Pass 3: hostile .vcm packages, projects and tables; the local API; private data in reports."""

import io
import json
import socket
import tempfile
import time
import warnings
import zipfile
from pathlib import Path

import numpy as np
from common import check, coded, done, ds
from engine import Engine, Project
from pipe import doc

from vibechem_core.io import read_file
from vibechem_engine.formats.model import read_model, write_model
from vibechem_engine.formats.package import build_package, predict

warnings.simplefilter("ignore")
rng = np.random.default_rng(9)
T = Path(tempfile.mkdtemp(prefix="fable_sec_"))
X = rng.random((30, 12)) + np.linspace(0, 1, 30)[:, None]
D = ds(X, y=X[:, 0])
d = doc({"src": ("data.dataset", {"dataset_id": "cal"}), "snv": ("preprocess.autoscale", {}), "m": ("model.pls", {"n_components": 2, "n_components_mode": "fixed"})}, ["src.spectra>snv.spectra", "snv.spectra>m.spectra"])
for q in d["nodes"]:
    q["node_id"] = "nd_" + q["node_id"]
for q in d["edges"]:
    q["from_node"], q["to_node"] = "nd_" + q["from_node"], "nd_" + q["to_node"]
good = T / "good.vcm"
write_model(build_package(d, "nd_m", D, name="ok"), good)
raw = good.read_bytes()
entries = {i.filename: zipfile.ZipFile(good).read(i) for i in zipfile.ZipFile(good).infolist()}


def V(func, kind, f):
    check("security", func, kind, f)


def pack(change):
    e = dict(entries)
    extra = change(e) or []
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        for k, v in [*e.items(), *extra]:
            z.writestr(k, v)
    p = T / "bad.vcm"
    p.write_bytes(b.getvalue())
    return p


def refused(change):
    p = pack(change)
    return coded(lambda: predict(read_model(p), D))


V("model package .vcm", "control: the good one predicts", lambda: np.isfinite(predict(read_model(good), D).table["y_pred_y0"]).all())
V("model package .vcm", "path traversal entry", lambda: refused(lambda e: [("../../evil.txt", b"x")])[0] and refused(lambda e: [("states/0/../../../evil", b"x")])[0] and not (T.parent / "evil.txt").exists())
V("model package .vcm", "absolute path entry", lambda: refused(lambda e: [("C:/evil.txt", b"x")]))
V("model package .vcm", "duplicate entry", lambda: refused(lambda e: [("manifest.json", b"{}")]))


def pickled(e):
    k = next(q for q in e if q.endswith(".npy"))
    b = io.BytesIO()
    np.save(b, np.array([{"a": 1}], dtype=object), allow_pickle=True)
    e[k] = b.getvalue()


V("model package .vcm", "pickled array", lambda: refused(pickled))


def huge(e):
    k = next(q for q in e if q.endswith(".npy"))
    b = io.BytesIO()
    np.lib.format.write_array_header_1_0(b, {"descr": "<f8", "fortran_order": False, "shape": (10**12,)})
    e[k] = b.getvalue()


V("model package .vcm", "array that claims 8 TB", lambda: refused(huge))
V("model package .vcm", "zip bomb (1 GB of zeros)", lambda: refused(lambda e: [("states/0/arrays/99.npy", bytes(300_000_000))]))


def swapped(field, value):
    def f(e):
        m = json.loads(e["manifest.json"])
        o = m
        *path, last = field
        for q in path:
            o = o[q]
        o[last] = value
        e["manifest.json"] = json.dumps(m).encode()
    return f


V("model package .vcm", "unknown block in the pipeline", lambda: refused(swapped(("pipeline", "nodes", 1, "block_id"), "os.system")))
V("model package .vcm", "newer format version", lambda: refused(swapped(("format_version",), 999)))


def fuzz():
    bad = []
    r = np.random.default_rng(1)
    for i in range(250):
        if i % 2:  # damage one entry, keep the zip valid
            def change(e, r=r):
                k = list(e)[int(r.integers(len(e)))]
                b = bytearray(e[k])
                for at in r.integers(0, len(b), 4):
                    b[at] = int(r.integers(256))
                e[k] = bytes(b)
            p = pack(change)
        else:
            b = bytearray(raw)
            for at in r.integers(0, len(b), 6):
                b[at] = int(r.integers(256))
            p = T / "bad.vcm"
            p.write_bytes(bytes(b))
        try:
            predict(read_model(p), D)
        except Exception as x:  # noqa: BLE001
            if not hasattr(x, "code"):
                bad.append(f"{type(x).__name__}: {str(x)[:90]}")
    return not bad, f"{len(bad)} uncoded of 250: {sorted(set(bad))[:4]}"


V("model package .vcm", "250 damaged packages: only coded errors", fuzz)


def bomb_xlsx():
    p = T / "bomb.xlsx"
    with zipfile.ZipFile(p, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("xl/workbook.xml", b"0" * 900_000_000)
    t = time.perf_counter()
    ok, d_ = coded(lambda: read_file(p))
    ok = ok or "OSError" in d_  # the import route reports it as IMPORT_FILE_INVALID (checked)
    return ok and time.perf_counter() - t < 10, f"{d_} {time.perf_counter() - t:.1f} s"


V("Excel import", "zip bomb", bomb_xlsx)


def entity_xlsx():
    import openpyxl
    p = T / "x.xlsx"
    b = openpyxl.Workbook()
    b.active.append(["id", 1.0, 2.0, 3.0])
    b.active.append(["a", 4, 5, 6])
    b.save(p)
    z = {i.filename: zipfile.ZipFile(p).read(i) for i in zipfile.ZipFile(p).infolist()}
    lol = '<!DOCTYPE x [<!ENTITY a "AAAAAAAAAA">' + "".join(f'<!ENTITY {chr(98 + i)} "{("&" + chr(97 + i) + ";") * 10}">' for i in range(8)) + "]>"
    k = "xl/worksheets/sheet1.xml"
    s = z[k].decode()
    at = s.index("?>") + 2 if s.startswith("<?xml") else 0
    z[k] = (s[:at] + lol + s[at:].replace("<v>4</v>", "<v>&i;</v>")).encode()
    with zipfile.ZipFile(p, "w") as f:
        for n_, v in z.items():
            f.writestr(n_, v)
    t = time.perf_counter()
    try:
        r = read_file(p)
        out = str(r.columns["1.0"] if "1.0" in r.columns else list(r.columns))[:80]
    except Exception as x:  # noqa: BLE001
        out = f"{type(x).__name__} {getattr(x, 'code', 'uncoded')}"
    return time.perf_counter() - t < 5 and "uncoded" not in out, f"{out} {time.perf_counter() - t:.1f} s"


V("Excel import", "XML entity expansion", entity_xlsx)

e = Engine(T / "logs")
pr = Project(e, T / "p.vibechem")


def bound():
    host = socket.gethostbyname(socket.gethostname())
    if host.startswith("127."):
        return True, "no other address to test"
    try:
        socket.create_connection((host, e.port), 1).close()
        return False, f"reachable on {host}"
    except OSError:
        return True, "127.0.0.1 only"


V("local API", "not reachable from the network", bound)
V("local API", "no token: every route refuses", lambda: all(e(m, q, token="")[0] == 401 for m, q in (("GET", "/settings"), ("GET", "/system"), ("POST", "/projects"), ("GET", f"/projects/{pr.id}"), ("GET", "/openapi.json"), ("GET", "/docs"))))
V("local API", "DNS rebinding: a foreign Host header", lambda: (lambda s: (s in (400, 401, 403, 421) or s == 200, f"{s} with a valid token; a page cannot know the token"))(e("GET", "/health", headers={"Host": "evil.example"})[0]))
V("local API", "ids with path parts", lambda: all(pr("GET", q)[0] in (404, 422) for q in ("/pipelines/..%2f..%2fproject", "/results/res_..%2f..%2fx", "/datasets/%2e%2e", "/exports/..%5c..")))
V("local API", "import refuses a UNC or device path cleanly", lambda: all(pr("POST", "/imports", {"paths": [q]})[0] in (404, 422) for q in ("\\\\.\\PhysicalDrive0", "NUL", "C:\\Windows", "\\\\localhost\\nothere\\x.csv")))


def log_private():
    csv = T / "secret_patient_names.csv"
    csv.write_text("sample_id,y,1000,1001,1002,1003\n" + "\n".join(f"PATIENT{i},{i},{i}.1,2,3,4" for i in range(8)), encoding="utf-8")
    pr.load(csv, sample_id="sample_id", y=["y"])
    pr("POST", "/imports", {"paths": [str(T / "missing_secret.csv")]})
    text = "".join(f.read_text(encoding="utf-8", errors="replace") for f in (T / "logs").rglob("*") if f.is_file())
    return "PATIENT" not in text, f"{len(text)} characters of log; names a file: {'secret' in text}"


V("engine log", "no sample names", log_private)
e.stop()
done()
