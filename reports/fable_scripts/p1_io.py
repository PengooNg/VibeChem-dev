"""Pass 1, area 1: readers, multi-file import, metadata merge, table writer."""

import struct
import tempfile
from pathlib import Path

import numpy as np
from common import ROOT, check, close, coded, done, rng

from vibechem_core.io import read_file, read_files, read_table
from vibechem_core.io.metadata_merge import merge_metadata
from vibechem_core.io.write_table import write_table

TMP = Path(tempfile.mkdtemp(prefix="fable_io_"))
DATA = ROOT / "packages/core/tests/io/data"
ax = np.linspace(4000, 1000, 13)
X = np.round(rng.random((4, 13)), 5)
ids = ["007", "s 2", "Ä3", "日本4"]


def IO(func, kind, f):
    check("io", func, kind, f)


def put(name, text, enc="utf-8"):
    q = TMP / name
    q.write_bytes(text.encode(enc) if isinstance(text, str) else text)
    return q


def table(sep=",", dec=".", ids=ids, extra=True, axis=ax, M=X):
    fmt = lambda v: repr(float(v)).replace(".", dec)
    head = sep.join(["sample_id", *(["octane", "class"] if extra else []), *map(fmt, axis)])
    rows = [sep.join([i, *([fmt(k + 0.5), "ab"[k % 2]] if extra else []), *map(fmt, r)]) for k, (i, r) in enumerate(zip(ids, M, strict=True))]
    return "\n".join([head, *rows]) + "\n"


def spectral(t):
    """(axis, X) as a user sees them: the numeric-named columns in table order."""
    cols = []
    sc = t.suggested_roles["spectral_columns"]
    if len(t.columns) and sc is None:
        raise ValueError(f"no spectral columns: {list(t.columns)[:4]} roles {t.suggested_roles}")
    for k in t.columns:
        try:
            cols.append((float(k), t.columns[k]))
        except ValueError:
            continue
    return np.array([c[0] for c in cols]), np.column_stack([c[1] for c in cols])


def same(t, axis=ax, M=X, names=ids):
    a, m = spectral(t)
    sid = t.suggested_roles["sample_id"]
    got = list(t.columns[sid]) if sid else None
    ok = close(a, axis)[0] and close(m, M)[0] and (names is None or got == list(names))
    return ok, f"axis {a[:2]} ids {got} warnings {[w['code'] for w in t.warnings]}"


# --- text tables
IO("read_table csv", "comma, UTF-8, leading-zero id, accents", lambda: same(read_table(put("a.csv", table()))))
IO("read_table csv", "BOM", lambda: same(read_table(put("b.csv", table(), "utf-8-sig"))))
IO("read_table csv", "semicolon + decimal comma", lambda: same(read_table(put("c.csv", table(";", ",")))))
IO("read_table csv", "tab + decimal comma", lambda: same(read_table(put("d.tsv", table("\t", ",")))))
IO("read_table csv", "UTF-16", lambda: same(read_table(put("e.csv", table(), "utf-16"))))
IO("read_table csv", "Shift-JIS", lambda: same(read_table(put("f.csv", table(ids=["1", "2", "3", "日本語試料"]), "shift_jis"), encoding="shift_jis"), names=["1", "2", "3", "日本語試料"]))
IO("read_table csv", "cp1252", lambda: coded(lambda: read_table(put("g.csv", table(ids=["a", "b", "é", "ü"]), "cp1252")))[0] and same(read_table(TMP / "g.csv", encoding="cp1252"), names=["a", "b", "é", "ü"]))
IO("read_table csv", "ascending axis kept", lambda: same(read_table(put("h.csv", table(axis=ax[::-1]))), axis=ax[::-1]))
IO("read_table csv", "samples in columns", lambda: same(read_table(put("i.csv", "wavenumber," + ",".join(["s1", "s2", "s3", "s4"]) + "\n" + "\n".join(",".join(map(repr, map(float, [a, *X[:, j]]))) for j, a in enumerate(ax)))), names=["s1", "s2", "s3", "s4"]))
IO("read_table csv", "headerless two columns", lambda: same(read_table(put("j.dpt", "\n".join(f"{a},{v}" for a, v in zip(ax, X[0], strict=True)))), M=X[:1], names=None))
IO("read_table csv", "CRLF, quotes, separator in the id", lambda: same(read_table(put("k.csv", table(ids=['"a,1"', "b", "c", "d"]).replace("\n", "\r\n"))), names=["a,1", "b", "c", "d"]))
IO("read_table csv", "exponents", lambda: same(read_table(put("l.csv", table(M=X * 1e-7))), M=X * 1e-7))


def missing():
    t = table().split("\n")
    r = t[2].split(",")
    r[5], r[7], r[8] = "", "NaN", "n.a."
    t[2] = ",".join(r)
    got = read_table(put("m.csv", "\n".join(t)))
    M = X.copy()
    M[1, [2, 4, 5]] = np.nan
    ok, d = same(got, M=M)
    return ok and any(w["code"] == "IMPORT_NON_NUMERIC_VALUES" for w in got.warnings), d


IO("read_table csv", "missing and text cells become NaN with a warning", missing)
IO("read_table csv", "duplicate ids warned", lambda: any("DUPLICATE" in w["code"] for w in read_table(put("n.csv", table(ids=["a", "a", "b", "c"]))).warnings))
IO("read_table csv", "duplicate axis value refused", lambda: coded(lambda: read_table(put("o.csv", table(axis=np.r_[ax[:-1], ax[-2]])))))
IO("read_table csv", "thousands separators in values", lambda: same(read_table(put("p.csv", "id,1000,1001,1002\na,\"1,234.5\",2,3\nb,4,5,6\n")), axis=[1000, 1001, 1002], M=[[1234.5, 2, 3], [4, 5, 6]], names=["a", "b"]))
IO("read_table csv", "inf in a cell", lambda: (lambda t: (np.isfinite(np.nan_to_num(spectral(t)[1])).all(), str(spectral(t)[1][0, :3])))(read_table(put("q.csv", "id,1000,1001,1002\na,inf,2,3\nb,4,5,6\n"))))
for name, body in {"empty.csv": "", "one.csv": "a", "ragged.csv": "id,1,2,3\na,1,2\n", "bin.csv": bytes(range(256)) * 20}.items():
    IO("read_table csv", f"bad file {name}", lambda name=name, body=body: coded(lambda: read_table(put(name, body))))
IO("read_file", "unknown extension", lambda: coded(lambda: read_file(put("x.xyz", "1"))))


# --- Excel
def xlsx(rows, name="t.xlsx"):
    import openpyxl
    b = openpyxl.Workbook()
    for r in rows:
        b.active.append(r)
    b.create_sheet("second").append(["id", 1.0, 2.0, 3.0])
    b["second"].append(["z", 7, 8, 9])
    b.save(TMP / name)
    return TMP / name


IO("read_table xlsx", "numbers and text ids", lambda: same(read_table(xlsx([["sample_id", *map(float, ax)], *[[i, *map(float, r)] for i, r in zip(ids, X, strict=True)]]))))
IO("read_table xlsx", "numeric ids stay clean", lambda: same(read_table(xlsx([["sample_id", *map(float, ax)], *[[i + 1, *map(float, r)] for i, r in enumerate(X)]])), names=["1", "2", "3", "4"]))
IO("read_table xlsx", "second sheet", lambda: same(read_table(xlsx([["id", 1]]), sheet="second"), axis=[1, 2, 3], M=[[7, 8, 9]], names=["z"]))
IO("read_table xlsx", "not a workbook", lambda: coded(lambda: read_table(put("bad.xlsx", "hello"))))

# --- writer round trip
for fmt in ("csv", "xlsx"):
    def rt(fmt=fmt):
        q = TMP / f"rt.{fmt}"
        write_table(q, [("sample_id", np.array(ids)), *[(repr(float(a)), X[:, j]) for j, a in enumerate(ax)]], fmt)
        return same(read_table(q))
    IO("write_table", f"{fmt} round trip", rt)

    def formula(fmt=fmt):
        q = TMP / f"f.{fmt}"
        write_table(q, [("sample_id", np.array(["=1+1", "@x", "-5", "ok"])), *[(repr(float(a)), X[:, j]) for j, a in enumerate(ax)]], fmt)
        got = list(read_table(q).columns["sample_id"])
        return got[0] in ("=1+1", "'=1+1"), str(got)
    IO("write_table", f"{fmt} formula text is not executed", formula)

    def nan(fmt=fmt):
        q = TMP / f"n.{fmt}"
        M = X.copy()
        M[0, 0] = np.nan
        write_table(q, [("sample_id", np.array(ids)), *[(repr(float(a)), M[:, j]) for j, a in enumerate(ax)]], fmt)
        return same(read_table(q), M=M)
    IO("write_table", f"{fmt} NaN round trip", nan)


# --- JCAMP
def jdx(body, first, last, npt, extra="", xu="1/CM", yu="ABSORBANCE", xf=1.0, yf=0.001, name="j.jdx"):
    return put(name, f"##TITLE=t1\n##JCAMP-DX=4.24\n##DATA TYPE=INFRARED SPECTRUM\n##ORIGIN=x\n##OWNER=x\n##XUNITS={xu}\n##YUNITS={yu}\n##FIRSTX={first}\n##LASTX={last}\n##NPOINTS={npt}\n##XFACTOR={xf}\n##YFACTOR={yf}\n##DELTAX={(last - first) / (npt - 1)}\n{extra}##XYDATA=(X++(Y..Y))\n{body}\n##END=\n")


def jc(desc):
    x = np.linspace(4000, 3910, 10) if desc else np.linspace(3910, 4000, 10)
    v = np.arange(10) * 7 + 100
    body = "\n".join(f"{x[i]:.0f} " + " ".join(map(str, v[i : i + 5])) for i in (0, 5))
    t = read_file(jdx(body, x[0], x[-1], 10))
    return same(t, axis=x, M=[v * 0.001], names=None)


IO("read_jcamp", "AFFN, factors, descending", lambda: jc(True))
IO("read_jcamp", "AFFN, factors, ascending", lambda: jc(False))
IO("read_jcamp", "XFACTOR other than 1", lambda: same(read_file(jdx("8000 1 2 3 4 5\n", 4000.0, 3996.0, 5, xf=0.5, yf=1.0)), axis=np.linspace(4000, 3996, 5), M=[[1, 2, 3, 4, 5]], names=None))
IO("read_jcamp", "SQZ/DIF/DUP compression", lambda: same(read_file(jdx("4000A00J%TK\n", 4000.0, 3996.0, 5, yf=1.0)), axis=np.linspace(4000, 3996, 5), M=[[100, 101, 101, 101, 103]], names=None))
IO("read_jcamp", "broken file", lambda: coded(lambda: read_file(put("b.jdx", "##TITLE=x\n##XYDATA=(X++(Y..Y))\nabc\n"))))
IO("read_jcamp", "real files", lambda: (lambda a, b: (len(spectral(a)[0]) > 100 and len(spectral(b)[0]) > 100, f"{len(spectral(a)[0])} {len(spectral(b)[0])}"))(read_file(DATA / "ethanol2.jdx"), read_file(DATA / "isopropanol_ASDF.jdx")))


# --- vendor binaries, parsed here from the raw bytes
def opus():
    t = read_file(DATA / "peach_juice.0")
    a, m = spectral(t)
    ref = np.array([[float(q) for q in line.replace(",", " ").split()] for line in (DATA / "peach_juice.dpt").read_text().split("\n") if line.strip() and not line.startswith("#")])
    return a.size == len(ref) and close(a, ref[:, 0], 1e-5, 1e-2)[0] and close(m[0], ref[:, 1], 1e-3, 2e-5)[0], f"{a[:2]} {ref[:2, 0]} {np.abs(m[0] - ref[:, 1]).max():.2g}"


IO("read_opus", "equals the vendor's own .dpt export", opus)


def spc(name):
    raw = (DATA / name).read_bytes()
    flags, ver, exp = raw[0], raw[1], struct.unpack("<b", raw[3:4])[0]
    t = read_file(DATA / name)
    a, m = spectral(t)
    if ver != 0x4B or flags & 0x80:
        return a.size > 10 and np.isfinite(m).any(axis=1).all(), f"{name} version {ver:#x} flags {flags:#x} only sanity checked {m.shape}"
    npt, x0, x1, nsub = struct.unpack("<iddi", raw[4:28])
    at = 512 + 32
    y = np.frombuffer(raw, "<f4", npt, at).astype(float) if exp == -128 else np.frombuffer(raw, "<i4", npt, at) * 2.0 ** (exp - 32)
    return a.size == npt and close(a, np.linspace(x0, x1, npt), 1e-6, 1e-3)[0] and close(m[0], y, 1e-5)[0], f"n {npt} nsub {nsub} x {x0}..{x1} exp {exp}"


for f in ("Ft-ir.spc", "nir.spc", "raman.spc", "m_xyxy.spc"):
    IO("read_spc", f, lambda f=f: spc(f))


def spa():
    raw = (DATA / "sample1.spa").read_bytes()
    a, m = spectral(read_file(DATA / "sample1.spa"))
    y = m[0].astype("<f4").tobytes()
    k = struct.pack("<f", np.float32(a.max())) in raw and struct.pack("<f", np.float32(a.min())) in raw
    return y in raw and k, f"{a[0]:.3f}..{a[-1]:.3f} n={a.size}: whole Y block found byte for byte, axis limits in the header {k}"


IO("read_spa", "Y block and limits match the raw bytes", spa)


def pe():
    raw = (DATA / "single_PE_spectrum.sp").read_bytes()
    a, m = spectral(read_file(DATA / "single_PE_spectrum.sp"))
    k = struct.pack("<d", a[0]) in raw and struct.pack("<d", a[-1]) in raw
    return m[0].astype("<f8").tobytes() in raw and k, f"{a[0]}..{a[-1]} n={a.size} limits {k}"


IO("read_perkinelmer", "Y block and limits match the raw bytes", pe)


def wdf():
    out = []
    for f in ("sp.wdf", "single-spectrum_undefined-type.wdf"):
        raw = (DATA / f).read_bytes()
        t = read_file(DATA / f)
        a, m = spectral(t)
        out.append(all(r.astype("<f4").tobytes() in raw or r[::-1].astype("<f4").tobytes() in raw for r in m) and (a.astype("<f4").tobytes() in raw or a[::-1].astype("<f4").tobytes() in raw))
    return all(out), str(out)


IO("read_wdf", "X list and Y block match the raw bytes", wdf)
for f in ("peach_juice.0", "Ft-ir.spc", "sample1.spa", "single_PE_spectrum.sp", "sp.wdf", "ethanol2.jdx"):
    reader = {".0": "read_opus", ".spc": "read_spc", ".spa": "read_spa", ".sp": "read_perkinelmer", ".wdf": "read_wdf", ".jdx": "read_jcamp"}[Path(f).suffix]
    raw = (DATA / f).read_bytes()

    def damaged(f=f, raw=raw):
        bad = []
        cases = {"half": raw[: len(raw) // 2], "header only": raw[:300], "garbage": raw[:40] + bytes(rng.integers(0, 256, 4000, dtype=np.uint8)), "zeros": bytes(5000), "empty": b""}
        for k in range(20):  # flip bytes in the header
            q = bytearray(raw)
            for at in rng.integers(0, min(len(raw), 600), 6):
                q[at] = int(rng.integers(0, 256))
            cases[f"flip{k}"] = bytes(q)
        for k, body in cases.items():
            ok, d = coded(lambda body=body: read_file(put("dmg_" + f, body)))
            if not ok and "uncoded" in d:
                bad.append(f"{k}: {d}")
        return not bad, "; ".join(bad)
    IO(reader, "damaged files never give an uncoded error", damaged)

# --- several files
half = lambda s, name, axis=ax: put(name, table(ids=ids[s], M=X[s], axis=axis))
IO("read_files", "stack", lambda: same(read_files([half(slice(0, 2), "s1.csv"), half(slice(2, 4), "s2.csv")])))


def union():
    t = read_files([half(slice(0, 2), "u1.csv"), half(slice(2, 4), "u2.csv", ax + 1)])
    a, m = spectral(t)
    ok = t.needs_interpolation and any(w["code"] == "IMPORT_AXIS_MISMATCH" for w in t.warnings)
    return ok and all(np.nansum(m[i]) == np.float64(X[i].sum()) or abs(np.nansum(m[i]) - X[i].sum()) < 1e-9 for i in range(4)), f"{a.size} points"


IO("read_files", "different axes: union + warning", union)


def join():
    y = put("y.csv", "sample_id,conc\n日本4,4\n007,1\nÄ3,3\ns 2,2\n")
    t = read_files([put("x.csv", table(extra=False)), y], combine="join")
    return same(t)[0] and close(t.columns["conc"], [1, 2, 3, 4])[0]


IO("read_files", "join by sample id, other row order", join)
IO("read_files", "join without common ids", lambda: coded(lambda: read_files([put("x.csv", table(extra=False)), put("y2.csv", "sample_id,conc\nq,1\nr,2\n")], combine="join")))


# --- metadata merge
def merge(text, meta=None, **k):
    return merge_metadata(ids, meta, read_table(put("meta.csv", text), id_column="sample_id"), sample_id_column="sample_id", **k)


IO("merge_metadata", "by id, unmatched counted", lambda: (lambda r: close(r.metadata["t"], [1, np.nan, 3, np.nan])[0] and r.matched == 2 and r.unmatched_table == ("zz",))(merge("sample_id,t,f\nÄ3,3,c\nzz,9,q\n007,1,a\n", metadata_columns=["t"])))
IO("merge_metadata", "text columns", lambda: list(merge("sample_id,t,f\nÄ3,3,c\n007,1,a\n", metadata_columns=["f"]).metadata["f"]) == ["a", "", "c", ""])
IO("merge_metadata", "leading zeros", lambda: merge("sample_id,t\n7,3\n", metadata_columns=["t"], normalize_numeric_ids=True).matched == 1)


def overwrite():
    r = merge("sample_id,t\n007,1\n", {"t": np.array([10.0, 20, 30, 40])}, metadata_columns=["t"])
    return close(r.metadata["t"], [1, np.nan, np.nan, np.nan])


IO("merge_metadata", "a merged column is replaced for all samples (DATA_MODEL 2.5)", overwrite)
done()
