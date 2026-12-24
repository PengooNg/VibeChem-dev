"""Pass 1, area 5b: validation blocks through the real engine, folds recomputed with scikit-learn."""

import json
import warnings

import numpy as np
from common import check, close, done, ds, rng, run
from pipe import go
from scipy import stats
from sklearn.cross_decomposition import PLSRegression
from sklearn.metrics import accuracy_score

warnings.simplefilter("ignore")
n, p = 60, 25
base = np.sin(np.linspace(0, 6, p)) + 2
sig = rng.normal(0, 0.3, (n, p))
X = (base + sig) * rng.uniform(0.8, 1.2, (n, 1)) + rng.uniform(-0.2, 0.2, (n, 1))
y = sig[:, :4] @ [2, -1, 1, 0.5] * 3 + 10 + rng.normal(0, 0.2, n)
grp = [f"g{i // 3}" for i in range(n)]
D = ds(X, y=y, groups=grp, rows=np.arange(n) * 3 + 2)
PRE = {"snv": ("preprocess.snv", {}), "au": ("preprocess.autoscale", {}), "m": ("model.pls", {"n_components": 6})}
W = ["src.spectra>snv.spectra", "snv.spectra>au.spectra", "au.spectra>m.spectra"]


def V(b, kind, f):
    check("validate", "validate." + b, kind, f)


def snv(Z):
    return (Z - Z.mean(1, keepdims=True)) / Z.std(1, ddof=1, keepdims=True)


def predict(tr, te, lv, Y=y, XX=X):
    A, B = snv(XX[tr]), snv(XX[te])
    mu, sd = A.mean(0), A.std(0, ddof=1)
    return PLSRegression(lv, scale=False, tol=1e-13, max_iter=9999).fit((A - mu) / sd, Y[tr]).predict((B - mu) / sd).reshape(len(te), -1)


def pos(row_index):
    return (np.asarray(row_index) - 2) // 3


def recompute(res, tol=1e-6):
    """Refit every fold of a regression result at its LV count; compare predictions and metrics."""
    t, lv = res.predictions, int(res.metrics["n_lv"])
    want = np.empty(len(t["fold"]))
    split = False
    for r in set(t["repeat"]):
        for f in set(t["fold"][t["repeat"] == r]):
            at = np.flatnonzero((t["fold"] == f) & (t["repeat"] == r))
            te = pos(t["row_index"][at])
            tr = np.setdiff1d(np.arange(n), te)
            split |= bool({grp[i] for i in te} & {grp[i] for i in tr})
            want[at] = predict(tr, te, lv)[:, 0]
    yt = t["y_true_y0"]
    e = t["y_pred_y0"] - yt
    m = res.metrics
    ok = close(t["y_pred_y0"], want, tol)[0] and np.allclose(yt, y[pos(t["row_index"])])
    ok &= abs(m["bias_cv"] - e.mean()) < 1e-9 and abs(m["r2cv"] - (1 - (e**2).sum() / ((yt - yt.mean()) ** 2).sum())) < 0.02
    return ok, f"max pred diff {np.abs(want - t['y_pred_y0']).max():.2g}, groups split={split}, rmsecv {m['rmsecv']:.4f} vs {np.sqrt((e**2).mean()):.4f}", split


for fb in ("kfold", "venetian_blinds", "contiguous_blocks", "loo", "group_kfold", "repeated_kfold"):
    def cv(fb=fb):
        r, _ = go({**PRE, "f": (f"validate.{fb}", {}), "v": ("validate.cv", {})}, [*W, "src.spectra>f.spectra", "m.model>v.model", "f.folds>v.folds"], D)
        a = recompute(r["v"])
        return a[0], a[1]
    V("cv", f"refit per fold, {fb}", cv)


def curve():
    r, _ = go({**PRE, "f": ("validate.kfold", {}), "v": ("validate.cv", {})}, [*W, "src.spectra>f.spectra", "m.model>v.model", "f.folds>v.folds"], D)
    t = r["v"].predictions
    out = []
    for lv in range(1, 7):
        sq = 0.0
        for f in set(t["fold"]):
            te = pos(t["row_index"][t["fold"] == f])
            sq += ((predict(np.setdiff1d(np.arange(n), te), te, lv)[:, 0] - y[te]) ** 2).sum()
        out.append(np.sqrt(sq / n))
    got = r["v"].details["rmsecv"][1:]
    return close(got, out, 1e-6)[0] and r["v"].metrics["n_lv"] == np.argmin(out) + 1, f"{np.round(got, 4)}"


V("cv", "RMSECV curve and LV choice", curve)
for t in ({"type": "kfold", "params": {"k": 5}}, {"type": "repeated_kfold", "params": {"k": 4, "repeats": 3}}, {"type": "loo", "params": {}}, {"type": "venetian", "params": {"k": 5}}, {"type": "contiguous", "params": {"k": 7}}, {"type": "monte_carlo", "params": {"n_splits": 6}}):
    def val(t=t):
        r, _ = go({**PRE, "v": ("validate.validation", {"tests": json.dumps([{"id": "a", **t}])})}, [*W, "m.model>v.model"], D)
        if t["type"] == "monte_carlo":
            pr = r["v"].predictions
            key = pr["fold"] * 1000 + pr["repeat"]
            sizes = [len({grp[i] for i in pos(pr["row_index"][key == f])}) * 3 == (key == f).sum() for f in set(key)]
            return len(sizes) == 6 and all(sizes), f"whole groups per split {sizes}"
        a = recompute(r["v"])
        return a[0] and not a[2], a[1]
    V("validation", f"{t['type']}: refit per fold, replicates together", val)


def with_test_set():
    tests = [{"id": "ts", "type": "test_set", "params": {"split": {"block_id": "split.random", "params": {"test_fraction": 0.25}}}, "inner": {"type": "kfold", "params": {"k": 5}}}]
    r, _ = go({**PRE, "v": ("validate.validation", {"tests": json.dumps(tests)})}, [*W, "m.model>v.model"], D)
    v = r["v"]
    te = pos(v.predictions["row_index"])
    tr = np.setdiff1d(np.arange(n), te)
    lv = int(v.metrics.get("n_lv", v.details.get("shown", {}).get("n_lv")))
    want = predict(tr, te, lv)[:, 0]
    g_ok = not {grp[i] for i in te} & {grp[i] for i in tr}
    return close(v.predictions["y_pred_y0"], want, 1e-6)[0] and g_ok and abs(v.metrics["rmsep"] - np.sqrt(((want - y[te]) ** 2).mean())) < 1e-7, f"lv {lv} n_test {len(te)} groups ok {g_ok} {v.kind}"


V("validation", "test set with inner k-fold", with_test_set)


def nested(kind):
    if kind == "block":
        r, _ = go({**PRE, "f": ("validate.group_kfold", {}), "v": ("validate.nested_cv", {})}, [*W, "src.spectra>f.spectra", "m.model>v.model", "f.folds>v.folds"], D)
        v = r["v"]
    else:
        r, _ = go({**PRE, "v": ("validate.validation", {"tests": json.dumps([{"id": "a", "type": "kfold", "params": {"k": 5}, "inner": {"type": "kfold", "params": {"k": 4}}}])})}, [*W, "m.model>v.model"], D)
        v = r["v"]
    t = v.predictions
    ok = True
    for f in set(t["fold"]):
        at = t["fold"] == f
        te = pos(t["row_index"][at])
        tr = np.setdiff1d(np.arange(n), te)
        diffs = [np.abs(predict(tr, te, lv)[:, 0] - t["y_pred_y0"][at]).max() for lv in range(1, 7)]
        ok &= min(diffs) < 1e-6
    return ok, f"{v.kind} {list(v.details)[:12]}"


V("nested_cv", "each outer fold = one refit on its training rows", lambda: nested("block"))
V("validation", "nested k-fold = one refit per outer fold", lambda: nested("validation"))


def test_set():
    r, run_ = go({"s": ("split.random", {"seed": 5}), "snv": PRE["snv"], "au": PRE["au"], "m": ("model.pls", {"n_components": 4, "n_components_mode": "fixed"}), "v": ("validate.test_set", {})}, ["src.spectra>s.spectra", "s.train>snv.spectra", "snv.spectra>au.spectra", "au.spectra>m.spectra", "m.model>v.model", "s.test>v.spectra"], D)
    v = r["v"]
    te = pos(v.predictions["row_index"])
    want = predict(np.setdiff1d(np.arange(n), te), te, 4)[:, 0]
    e = want - y[te]
    m = v.metrics
    ok = close(v.predictions["y_pred_y0"], want, 1e-6)[0] and abs(m["rmsep"] - np.sqrt((e**2).mean())) < 1e-7
    sep = np.sqrt(((e - e.mean()) ** 2).sum() / (len(e) - 1))
    return ok and abs(m["sep"] - sep) < 1e-7 and abs(m.get("rpd", m.get("rpd_p", 0)) - y[te].std(ddof=1) / sep) < 0.6, f"{ {k: round(float(q), 4) for k, q in m.items()} } sep {sep:.4f} sd/sep {y[te].std(ddof=1) / sep:.4f} sd/rmsep {y[te].std(ddof=1) / m['rmsep']:.4f}"


V("test_set", "refit on training rows, RMSEP, SEP, RPD", test_set)


def grid():
    space = [[None, {"block_id": "preprocess.snv", "params": {}}], [{"block_id": "preprocess.mean_centre", "params": {}}, {"block_id": "preprocess.autoscale", "params": {}}]]
    r, _ = go({"m": PRE["m"], "f": ("validate.venetian_blinds", {}), "v": ("validate.grid_search", {"search_space": space, "n_jobs": 1})}, ["src.spectra>m.spectra", "src.spectra>f.spectra", "m.model>v.model", "f.folds>v.folds"], D)
    c = r["v"].candidates
    f = run("validate.venetian_blinds", D)
    best = {}
    for a in (0, 1):
        for b in (0, 1):
            rm = []
            for lv in range(1, 7):
                s = 0.0
                for q in f.folds:
                    te, tr = pos(q.validation), pos(q.train)
                    A, B = (snv(X[tr]), snv(X[te])) if a else (X[tr], X[te])
                    sd = A.std(0, ddof=1) if b else 1
                    s += ((PLSRegression(lv, scale=False, tol=1e-13, max_iter=9999).fit((A - A.mean(0)) / sd, y[tr]).predict((B - A.mean(0)) / sd).ravel() - y[te]) ** 2).sum()
                rm.append(np.sqrt(s / n))
            best[a, b] = min(rm)
    got = np.sort(np.asarray(c["rmsecv"], float))
    want = np.sort(list(best.values()))
    return got.shape == want.shape and np.allclose(got, want, rtol=1e-6), f"got {np.round(got, 5)} want {np.round(want, 5)} cols {list(c)}"


V("grid_search", "candidates' RMSECV", grid)


def noise_selection():
    """Variable selection on pure noise: the cross-validated R2 must not be positive."""
    q = []
    for _ in range(3):
        d = ds(rng.normal(size=(40, 200)), y=rng.normal(size=40))
        r, _r = go({"s": ("select.vip", {"n_components": 3, "threshold": 1.5}), "m": ("model.pls", {"n_components": 3}), "v": ("validate.validation", {})}, ["src.spectra>s.spectra", "s.spectra>m.spectra", "m.model>v.model"], d)
        q.append(r["v"].metrics["r2cv"])
    return max(q) < 0.25, f"r2cv on noise {np.round(q, 2)}"


V("validation", "selection is repeated inside the folds (noise)", noise_selection)


def perm(noise):
    yy = rng.normal(size=n) if noise else y
    r, _ = go({"m": ("model.pls", {"n_components": 3, "n_components_mode": "fixed"}), "f": ("validate.kfold", {}), "v": ("validate.permutation", {"n_permutations": 39})}, ["src.spectra>m.spectra", "src.spectra>f.spectra", "m.model>v.model", "f.folds>v.folds"], ds(sig, y=yy))
    m = r["v"].metrics
    pv = [q for k, q in m.items() if "p_value" in k]
    return (min(pv) > 0.05 if noise else max(pv) == 1 / 40), str({k: round(float(q), 3) for k, q in m.items()})


V("permutation", "real relation: p = 1/(N+1)", lambda: perm(False))
V("permutation", "noise: p not small", lambda: perm(True))


# --- classes
lab = np.where(sig[:, 0] + sig[:, 1] > 0.15, "hi", "lo")
lab[:6] = "mid"
Dc = ds(X, classes=list(lab), rows=np.arange(n) * 3 + 2)


def plsda_cv():
    r, _ = go({**PRE, "m": ("model.plsda", {"n_components": 4}), "v": ("validate.validation", {})}, [*W, "m.model>v.model"], Dc)
    v = r["v"]
    t, m = v.predictions, v.metrics
    names = sorted(set(lab))
    I = (lab[:, None] == np.array(names)).astype(float)
    lv = int(m["n_lv"])
    pc = [c for c in t if "pred" in c][0]
    ok = True
    for f in set(t["fold"]):
        at = np.flatnonzero(t["fold"] == f)
        te = pos(t["row_index"][at])
        w = predict(np.setdiff1d(np.arange(n), te), te, lv, I)
        ok &= list(t[pc][at]) == [names[i] for i in w.argmax(1)]
    tc = [c for c in t if "true" in c][0]
    acc = accuracy_score(t[tc], t[pc])
    ak = [k for k in m if k.startswith("accuracy")][0]
    return ok and abs(m[ak] - acc) < 1e-12 and list(t[tc]) == list(lab[pos(t["row_index"])]), f"{ {k: round(float(q), 3) for k, q in m.items()} }"


V("validation", "PLS-DA class predictions and accuracy", plsda_cv)
for b in ("lda", "qda", "knn", "pca_lda", "simca", "plsda"):
    d5 = ds(np.vstack([rng.normal(q, 1, (20, 4)) for q in (0, 2, 4)]), classes=list("a" * 20 + "b" * 20 + "c" * 20))
    V("validation", f"runs with model.{b}", lambda b=b, d5=d5: (lambda r: (r["v"].metrics.get("accuracy_cv", r["v"].metrics.get("accuracy", 0)) > 0.6, str(dict(list(r["v"].metrics.items())[:4]))))(go({"m": (f"model.{b}", {"n_components": 2} if b in ("pca_lda", "simca", "plsda") else {}), "v": ("validate.validation", {})}, ["src.spectra>m.spectra", "m.model>v.model"], d5)[0]))


# --- comparison and ISO 12099
def compare():
    r, _ = go({"m": ("model.pls", {"n_components": 3}), "r": ("model.ridge", {"alpha": 1.0}), "f": ("validate.kfold", {}), "a": ("validate.cv", {}), "b": ("validate.cv", {}), "c": ("validate.compare", {}), "i": ("validate.iso12099", {})},
              ["src.spectra>m.spectra", "src.spectra>r.spectra", "src.spectra>f.spectra", "m.model>a.model", "r.model>b.model", "f.folds>a.folds", "f.folds>b.folds", "a.results>c.results", "b.results>c.results", "a.results>i.results"], ds(sig, y=y))
    ea, eb = ((np.asarray(r[k].predictions["y_pred_y0"]) - r[k].predictions["y_true_y0"])[np.argsort(r[k].predictions["row_index"])] for k in "ab")
    pr = r["c"].details["pairs"][0]
    t = stats.ttest_rel(ea**2, eb**2)
    w = stats.wilcoxon(ea**2 - eb**2)
    ok = abs(pr["ttest_p_value"] - t.pvalue) < 1e-9 and abs(pr["wilcoxon_p_value"] - w.pvalue) < 1e-9 and abs(pr["rmse_a"] - np.sqrt((ea**2).mean())) < 1e-9
    e, N = ea, len(ea)
    sep = e.std(ddof=1)
    tb = stats.t.ppf(0.975, N - 1) * sep / np.sqrt(N)
    txt = json.dumps(dict(r["i"].metrics)) + str(r["i"].details)
    return ok, r["i"], sep, tb, txt


V("compare", "t-test, Wilcoxon, RMSE of the pair", lambda: compare()[0])


def iso():
    _, res, sep, tb, txt = compare()
    nums = [float(q) for q in res.metrics.values()]
    has = [any(abs(abs(q) - v) < 1e-6 * v for q in nums) or f"{v:.6g}"[:6] in txt for v in (sep, tb)]
    return all(has), f"sep {sep:.5f} bias limit {tb:.5f} {txt[:300]}"


V("iso12099", "SEP and bias confidence limit", iso)
if __name__ == "__main__":
    def workers():
        nodes = {**PRE, "v": ("validate.validation", {"tests": json.dumps([{"id": "a", "type": "repeated_kfold", "params": {"k": 4, "repeats": 2}, "inner": {"type": "kfold", "params": {"k": 3}}}])})}
        a, b = (go(nodes, [*W, "m.model>v.model"], D, workers=q)[0]["v"] for q in (1, 3))
        return np.array_equal(a.predictions["y_pred_y0"], b.predictions["y_pred_y0"]) and dict(a.metrics) == dict(b.metrics)

    V("validation", "1 and 3 workers give identical bits", workers)
    done()
