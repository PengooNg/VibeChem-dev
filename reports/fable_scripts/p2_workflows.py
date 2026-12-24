"""Pass 2: model packages on new data, missing values, incremental runs against full runs."""

import copy
import json
import tempfile
import warnings
from pathlib import Path

import numpy as np
from common import check, close, coded, done, ds, params
from pipe import REGISTRY, doc, go

from vibechem_core.data import SpectralDataset
from vibechem_engine.formats.model import read_model, write_model
from vibechem_engine.formats.package import build_package, predict

warnings.simplefilter("ignore")
rng = np.random.default_rng(77)
n, p = 70, 50
ax = np.linspace(2000, 1000, p)
c = rng.uniform(1, 3, n)
peaks = np.outer(c, np.exp(-(((ax - 1400) / 60) ** 2))) + np.outer(rng.random(n), np.exp(-(((ax - 1700) / 50) ** 2)))
X = (0.5 + peaks) * rng.uniform(0.9, 1.1, (n, 1)) + rng.uniform(0, 0.2, (n, 1)) + rng.normal(0, 0.004, (n, p))
w = rng.uniform(1, 2, n)
cls = ["lo" if v < 2 else "hi" for v in c]
full = ds(X, ax, y=c, y_columns=["conc"], classes=cls, groups=[f"g{i // 2}" for i in range(n)], metadata={"w": w})
tr, te = full.subset(np.arange(50)), full.subset(np.arange(50, 70))
new = ds(X[50:], ax, metadata={"w": w[50:]}, ids=[f"n{i}" for i in range(20)])  # no y, no groups, no classes
S = "src.spectra>"


def W(func, kind, f):
    check("workflow", func, kind, f)


def by_hand(chain, model, mp):
    """Fit and apply the blocks one after the other on the training rows, then on the new rows."""
    a, b = tr, new
    for bid, q in chain:
        cls_ = REGISTRY.get(bid)
        blk, par = cls_(), params(bid, **q)
        st = {"state": blk.fit(spectra=a, params=par)} if cls_.fitted else {}
        rows = {k: "" for k in ("row_sample_ids", "filter_column", "filter_values")} if bid == "data.select" else {}
        a, b = blk.apply(spectra=a, params=par, **st), blk.apply(spectra=b, params=params(bid, **{**q, **rows}), **st)
        if isinstance(a, dict):
            a, b = a["spectra"], b["spectra"]
    m = REGISTRY.get(model)()
    st = m.fit(spectra=a, params=params(model, **mp))
    r = m.apply(spectra=b, params=params(model, **mp), state=st)
    return r.get("predictions", r)


def pack(chain, model, mp):
    nodes, wires, last = {"src": ("data.dataset", {"dataset_id": "cal"})}, [], "src"
    for i, (bid, q) in enumerate(chain):
        nodes[f"p{i}"] = (bid, q)
        wires.append(f"{last}.spectra>p{i}.spectra")
        last = f"p{i}"
    nodes["m"] = (model, mp)
    wires.append(f"{last}.spectra>m.spectra")
    d = doc(nodes, wires)
    for q in d["nodes"]:
        q["node_id"] = "nd_" + q["node_id"]
    for q in d["edges"]:
        q["from_node"], q["to_node"] = "nd_" + q["from_node"], "nd_" + q["to_node"]
    return build_package(d, "nd_m", tr, name="t", seed=0)


CH = {
    "snv": [("preprocess.snv", {})], "msc": [("preprocess.msc", {})], "emsc": [("preprocess.emsc", {})],
    "savgol 1st derivative + snv": [("preprocess.savgol", {"deriv": 1}), ("preprocess.snv", {})],
    "autoscale": [("preprocess.autoscale", {})], "pareto": [("preprocess.pareto", {})], "scale range": [("preprocess.scale", {"method": "range_scale"})],
    "scale shift": [("preprocess.scale", {"method": "shift_scale", "scale": 3.0, "offset": 1.0})],
    "baseline als": [("preprocess.baseline", {"method": "als", "lam": 1e4})], "detrend": [("preprocess.detrend", {})],
    "pca_denoise": [("preprocess.pca_denoise", {"n_components": 4})], "normalise attribute": [("preprocess.normalise", {"method": "attribute", "attribute": "w"})],
    "smooth + mean_centre": [("preprocess.smooth", {"sigma": 1.5}), ("preprocess.mean_centre", {})], "convert": [("preprocess.shift_scale", {"scale": 0.1}), ("preprocess.convert", {"conversion": "absorbance_to_transmittance"})],
    "rows chosen by ID": [("data.select", {"row_mode": "exclude", "row_sample_ids": "s3"}), ("preprocess.snv", {})],
    "impute": [("data.impute", {})], "despike": [("preprocess.despike", {})],
}
for name, chain in CH.items():
    for model, mp in (("model.pls", {"n_components": 4, "n_components_mode": "fixed"}), ("model.pcr", {"n_components": 3, "n_components_mode": "fixed"}), ("model.plsda", {"n_components": 3, "n_components_mode": "fixed"})):
        def pk(chain=chain, model=model, mp=mp):
            pkg = pack(chain, model, mp)
            with tempfile.TemporaryDirectory() as t:
                write_model(pkg, Path(t) / "m.vcm")
                got = predict(read_model(Path(t) / "m.vcm"), new).table
            want = by_hand(chain, model, mp)
            num = [k for k in want if k.startswith(("y_pred", "score_"))]
            return all(close(got[k], want[k], 1e-9, 1e-9)[0] for k in num) and list(got["sample_id"]) == list(new.sample_ids), str(num)
        W("preprocess > model > save > predict", f"{name} + {model}", pk)
W("preprocess > model > save > predict", "axis in the other direction is refused or right", lambda: (lambda pkg: (lambda flip: coded(lambda: predict(pkg, flip))[0] or close(predict(pkg, flip).table["y_pred_conc"], predict(pkg, new).table["y_pred_conc"])[0])(ds(new.X[:, ::-1], ax[::-1])))(pack(CH["snv"], "model.pls", {"n_components": 3, "n_components_mode": "fixed"})))
W("preprocess > model > save > predict", "a far-away spectrum is flagged", lambda: (lambda t: (float(t["q"][0]) > 10 * float(np.max(t["q"][1:])) and t[flag := next(k for k in t if np.asarray(t[k]).dtype.kind in "bU" and k not in ("sample_id", "class_pred"))][0] != t[flag][1], f"{list(t)} {t[flag][:3]}"))(predict(pack(CH["snv"], "model.pls", {"n_components": 3, "n_components_mode": "fixed"}), ds(np.vstack([np.sin(ax / 20), new.X[:3]]), ax)).table))


# --- missing values
def miss(which):
    Z, yy = X.copy(), c.copy()
    if which == "x":
        Z[[3, 10], 5] = np.nan
    else:
        yy[[3, 10]] = np.nan
    d = ds(Z, ax, y=yy, y_columns=["conc"], groups=full.group_ids)
    try:
        r, run = go({"snv": ("preprocess.snv", {}), "m": ("model.pls", {"n_components": 4}), "v": ("validate.validation", {})}, [S + "snv.spectra", "snv.spectra>m.spectra", "m.model>v.model"], d)
    except RuntimeError as x:
        return which == "y" and "BLOCK_MISSING_VALUES" in str(x), str(x)[:200]
    t = r["v"].predictions
    ok = not {3, 10} & set(np.asarray(t["row_index"]).tolist()) and np.allclose(t["y_true_conc"], c[t["row_index"]])
    return ok and np.isfinite(r["v"].metrics["rmsecv"]), f"{len(t['row_index'])} rows"


W("missing values", "NaN in X: rows leave, the rest stays aligned", lambda: miss("x"))
W("missing values", "NaN in Y: rows leave or a clear error", lambda: miss("y"))


# --- edits: an incremental run must equal a full run (no stale cache hit)
def edits(part):
    from engine import Engine, Project, nid
    t = Path(tempfile.mkdtemp(prefix="fable_edit_"))
    csv = t / "d.csv"
    csv.write_text("sample_id,g,conc,w," + ",".join(f"{a:.3f}" for a in ax) + "\n" + "\n".join(",".join([f"s{i}", f"g{i // 2}", f"{c[i]:.6f}", f"{w[i]:.6f}", *(f"{v:.8f}" for v in X[i])]) for i in range(n)), encoding="utf-8")
    e = Engine()
    try:
        pr = Project(e, t / "p.vibechem")
        D = pr.load(csv, sample_id="sample_id", group_id="g", y=["conc"], metadata=["w"])
        nodes = {"src": ("data.dataset", {"dataset_id": D["dataset_id"]}), "sg": ("preprocess.savgol", {}), "snv": ("preprocess.snv", {}), "m": ("model.pls", {"n_components": 4}), "v": ("validate.validation", {}), "pca": ("explore.pca", {"n_components": 3}), "km": ("explore.kmeans", {})}
        d = pr.pipeline(nodes, [S + "sg.spectra", "sg.spectra>snv.spectra", "snv.spectra>m.spectra", "m.model>v.model", "snv.spectra>pca.spectra", "snv.spectra>km.spectra"])
        at = {q["node_id"]: i for i, q in enumerate(d["nodes"])}

        def look():
            out = {}
            for k in nodes:
                o = pr.outputs(d, k)
                out[k] = (o["state"], [json.dumps({a: b for a, b in q["summary"].items() if a not in ("created_at", "result_key")}, sort_keys=True) for q in o["outputs"]], [q["result_key"] for q in o["outputs"]])
            return out

        steps = [("sg", "window", 7), ("m", "n_components", 3), ("snv", "ddof", 0), ("sg", "window", 11), ("sg", "deriv", 1), ("km", "seed", 5), ("snv", "ddof", 1), ("pca", "n_components", 2), ("sg", "deriv", 0)]
        r2 = np.random.default_rng(1)
        steps += [(k, a, b) for k, a, b in (steps[int(j)] for j in r2.integers(0, len(steps), 6))]
        for k, a, b in steps[part::3]:
            d["nodes"][at[nid(k)]]["params"][a] = b
            d.update(pr.put(d))
            if pr.run(d)["status"] != "succeeded":
                return False, f"run failed after {k}.{a}={b}"
            inc = look()
            pr.run(d, mode="full")
            if look() != inc or any(v[0] != "done" for v in inc.values()):
                return False, f"differs after {k}.{a}={b}"
        # rewiring: PCA straight from the data
        for q in d["edges"]:
            if q["to_node"] == nid("pca"):
                q["from_node"] = nid("src")
        d.update(pr.put(d))
        pr.run(d)
        inc = look()
        pr.run(d, mode="full")
        return look() == inc, f"{len(steps[part::3])} edits + rewiring"
    finally:
        e.stop()


for q_ in range(3):
    W("edit > incremental run", f"5 edits and a new wire (set {q_ + 1}): same results as a full run", lambda q_=q_: edits(q_))


# --- groups with something to choose: the reported best equals the best of separate runs
def one_of():
    m = {"n_components": 4}
    nodes = {"a": ("preprocess.snv", {}), "b": ("preprocess.msc", {}), "m": ("model.pls", m), "v": ("validate.validation", {"tests": json.dumps([{"id": "t", "type": "contiguous", "params": {"k": 5}}])})}
    d = doc({"src": ("data.dataset", {"dataset_id": "cal"}), **nodes}, [S + "a.spectra", S + "b.spectra", "a.spectra>m.spectra", "m.model>v.model"])
    d["format_version"] = 3
    d["groups"] = [{"group_id": "grp_1", "kind": "one_of", "members": ["a", "b"]}]
    d["annotations"], d["frames"] = [], []
    from vibechem import Pipeline, results_of
    pipe = Pipeline(copy.deepcopy(d))
    run = pipe.run({"cal": tr}, seed=0, max_workers=1)
    if run.status != "succeeded":
        return False, str(dict(run.errors))[:300]
    got = results_of(run, pipe)["v"].metrics["rmsecv"]
    alone = []
    for k in "ab":
        r, _ = go({k: nodes[k], "m": nodes["m"], "v": nodes["v"]}, [S + f"{k}.spectra", f"{k}.spectra>m.spectra", "m.model>v.model"], tr)
        alone.append(r["v"].metrics["rmsecv"])
    return abs(got - min(alone)) < 1e-9, f"group {got:.6f}, alone {np.round(alone, 6)}"


W("Groups > One of", "best of two = the better separate run", one_of)
assert isinstance(tr, SpectralDataset)
done()
