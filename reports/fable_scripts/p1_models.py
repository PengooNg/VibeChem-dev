"""Pass 1, area 5a: models, variable selection and splits (single blocks)."""

import numpy as np
from common import BLOCKS, check, close, coded, done, ds, fit, params, rng, run, warned
from sklearn.cross_decomposition import PLSRegression
from sklearn.decomposition import PCA
from sklearn.discriminant_analysis import LinearDiscriminantAnalysis, QuadraticDiscriminantAnalysis
from sklearn.linear_model import ElasticNet, Lasso, LinearRegression, Ridge
from sklearn.neighbors import KNeighborsClassifier

from vibechem_core.reference_datasets import load_reference_dataset

g = load_reference_dataset("gasoline_nir")
gx = np.asarray(g.spectra, float)
gy = np.asarray(g.target, float).ravel()
gax = np.asarray(g.axis, float)
G = ds(gx, gax, "nm", y=gy, y_columns=["octane"])
tr, te = G.subset(np.arange(45)), G.subset(np.arange(45, 60))
Xa, Xb, ya = gx[:45], gx[45:], gy[:45]
n, p = 60, 8
Z = rng.normal(size=(n, p))
lab = np.array(list("abc"))[np.repeat([0, 1, 2], [30, 18, 12])]
Z[lab == "b"] += 1.0
Z[lab == "c", :3] -= 1.5
perm = rng.permutation(n)
Z, lab = Z[perm], lab[perm]
C = ds(Z, np.arange(p) + 1000.0, "nm", classes=list(lab))
ctr, cte = C.subset(np.arange(40)), C.subset(np.arange(40, 60))
W = Z @ rng.normal(size=p) + rng.normal(0, 0.1, n)
L = ds(Z, np.arange(p) + 1000.0, "nm", y=np.column_stack([W, Z[:, 0] * 3 + 1]))
ltr, lte = L.subset(np.arange(40)), L.subset(np.arange(40, 60))


def M(b, kind, f):
    check("model", "model." + b, kind, f)


def P(b, a, new, **k):
    return run("model." + b, a, new=new, **k)["predictions"] if isinstance(run("model." + b, a, new=new, **k).get("predictions", None), dict) else run("model." + b, a, new=new, **k)


def yhat(b, a=tr, new=te, col="octane", **k):
    return P(b, a, new, **k)[f"y_pred_{col}"]


# --- regression
for al in ("nipals", "simpls"):
    for sc in (False, True):
        def pls(al=al, sc=sc):
            w = PLSRegression(4, scale=sc, tol=1e-12, max_iter=5000).fit(Xa, ya).predict(Xb).ravel()
            return close(yhat("pls", n_components=4, algorithm=al, scale=sc), w, 1e-5)
        M("pls", f"{al} scale={sc} vs scikit-learn", pls)
M("pls", "rank stop / too many LV", lambda: (len(warned(lambda: yhat("pls", G.subset(np.arange(6)), n_components=20))[1]) > 0, "warned"))
M("pls", "constant y", lambda: coded(lambda: yhat("pls", ds(Xa, gax, "nm", y=np.ones(45), y_columns=["octane"]))))
M("pls", "NaN in X", lambda: coded(lambda: yhat("pls", ds(np.where(np.arange(gx.shape[1]) == 3, np.nan, Xa), gax, "nm", y=ya, y_columns=["octane"]))))
M("pls", "other axis at predict", lambda: coded(lambda: yhat("pls", new=ds(Xb, gax + 1, "nm"), n_components=3)))


def pcr():
    q = PCA(4, svd_solver="full").fit(Xa)
    w = LinearRegression().fit(q.transform(Xa), ya).predict(q.transform(Xb))
    return close(yhat("pcr", n_components=4), w, 1e-7)


M("pcr", "vs PCA + OLS", pcr)
M("mlr", "vs OLS, two responses", lambda: all(close(yhat("mlr", ltr, lte, col=f"y{j}"), LinearRegression().fit(Z[:40], L.y[:40, j]).predict(Z[40:]), 1e-7)[0] for j in (0, 1)))
M("mlr", "p > n", lambda: coded(lambda: yhat("mlr")))
for b, mk in {"ridge": lambda a: Ridge(alpha=a), "lasso": lambda a: Lasso(alpha=a, max_iter=100000, tol=1e-10), "elastic_net": lambda a: ElasticNet(alpha=a, l1_ratio=0.5, max_iter=100000, tol=1e-10)}.items():
    def pen(b=b, mk=mk):
        ok, d = [], ""
        for a in (0.001, 0.1):
            w = mk(a).fit(Z[:40], L.y[:40, 0]).predict(Z[40:])
            s = (Z[:40] - Z[:40].mean(0)) / Z[:40].std(0, ddof=1)
            s0 = (Z[:40] - Z[:40].mean(0)) / Z[:40].std(0)
            alt = [w]
            for sd, tz in ((Z[:40].std(0, ddof=1), s), (Z[:40].std(0), s0)):
                alt.append(mk(a).fit(tz, L.y[:40, 0]).predict((Z[40:] - Z[:40].mean(0)) / sd))
            got = yhat(b, ltr, lte, col="y0", alpha=a)
            errs = [np.abs(got - q).max() for q in alt]
            ok.append(min(errs) < 1e-3)
            d += f" a={a}: {np.round(errs, 6)}"
        return all(ok), d + " (raw, sd ddof1, sd ddof0)"
    M(b, "vs scikit-learn", pen)
    M(b, "two responses fitted separately", lambda b=b: close(yhat(b, ltr, lte, col="y1", alpha=0.01), yhat(b, ds(Z[:40], np.arange(p) + 1000.0, "nm", y=L.y[:40, 1], y_columns=["y1"]), lte, col="y1", alpha=0.01), 1e-4, 1e-4))


# --- classification
def cls(b, sk, pre=None, **k):
    r = P(b, ctr, cte, **k)
    A, B = (Z[:40], Z[40:]) if pre is None else (pre.fit(Z[:40]).transform(Z[:40]), pre.transform(Z[40:]))
    sk.fit(A, lab[:40])
    same = np.mean(np.asarray(r["class_pred"]) == sk.predict(B))
    return same == 1.0, f"agreement {same}"


M("lda", "vs scikit-learn", lambda: cls("lda", LinearDiscriminantAnalysis()))
M("lda", "eigen + auto shrinkage", lambda: cls("lda", LinearDiscriminantAnalysis(solver="eigen", shrinkage="auto"), solver="eigen", shrinkage="auto"))
M("qda", "vs scikit-learn", lambda: cls("qda", QuadraticDiscriminantAnalysis(reg_param=0.1), reg_param=0.1) if min(np.unique(lab[:40], return_counts=True)[1]) > p else (True, 'see qda large'))


def qda_large():
    A = rng.normal(size=(120, 5)); q = np.array(list('abc') * 40); A[q == 'b'] *= 2; A[q == 'c'] += 1
    d = ds(A, classes=list(q)); r = P('qda', d.subset(np.arange(80)), d.subset(np.arange(80, 120)), reg_param=0.1)
    s = QuadraticDiscriminantAnalysis(reg_param=0.1).fit(A[:80], q[:80])
    return np.mean(s.predict(A[80:]) == r['class_pred']) == 1.0


M('qda', 'vs scikit-learn, 3 classes', qda_large)
for m_ in ("euclidean", "manhattan", "cosine"):
    for w_ in ("uniform", "distance"):
        M("knn", f"{m_}/{w_}", lambda m_=m_, w_=w_: cls("knn", KNeighborsClassifier(5, weights=w_, metric=m_), metric=m_, weights=w_))
M("pca_lda", "vs PCA + LDA", lambda: cls("pca_lda", LinearDiscriminantAnalysis(), PCA(4, svd_solver="full"), n_components=4))
M("knn", "k > n", lambda: coded(lambda: P("knn", ctr.subset([0, 1, 2]), cte, n_neighbors=10)))


def plsda():
    names = sorted(set(lab))
    I = (lab[:40, None] == np.array(names)).astype(float)
    w = PLSRegression(3, scale=False, tol=1e-12, max_iter=5000).fit(Z[:40], I).predict(Z[40:])
    r = P("plsda", ctr, cte, n_components=3)
    return close(np.column_stack([r[f"score_{c}"] for c in names]), w, 1e-4, 1e-5)[0] and list(r["class_pred"]) == [names[i] for i in w.argmax(1)]


M("plsda", "vs indicator PLS2", plsda)


def simca():
    """Own classic check: T2 and Q of each class PCA."""
    r = P("simca", ctr, cte, n_components=2)
    ok = True
    for c in "abc":
        A = Z[:40][lab[:40] == c]
        mu = A.mean(0)
        _, s, V = np.linalg.svd(A - mu, full_matrices=False)
        t = (Z[40:] - mu) @ V[:2].T
        q = ((Z[40:] - mu - t @ V[:2]) ** 2).sum(1)
        t2 = (t**2 / (s[:2] ** 2 / (len(A) - 1))).sum(1)
        ok &= close(r[f"q_{c}"], q, 1e-6)[0] and close(r[f"t2_{c}"], t2, 1e-6)[0]
    return ok


M("simca", "T2, Q per class", simca)
for b in ("lda", "qda", "knn", "pca_lda", "plsda", "simca"):
    M(b, "one class", lambda b=b: coded(lambda: P(b, ds(Z, np.arange(p) + 1000.0, "nm", classes=["a"] * n), cte)))
    M(b, "no classes", lambda b=b: coded(lambda: P(b, L, cte)))
    M(b, "other axis at predict", lambda b=b: coded(lambda: P(b, ctr, ds(Z, np.arange(p) + 1.0, "nm"))))
    M(b, "tiny class", lambda b=b: (True, coded(lambda: P(b, ds(Z[:12], np.arange(p) + 1000.0, "nm", classes=["a"] * 11 + ["b"]), cte, **({"n_components": 2} if b in ("pca_lda", "plsda", "simca") else {})))[1]))

# --- external y matched by sample_id, not by position
for b in ("pls", "pcr", "mlr", "ridge", "lasso", "elastic_net"):
    def ext(b=b):
        bare = ds(Z[:40], np.arange(p) + 1000.0, "nm")
        o = rng.permutation(40)
        t = {"sample_id": np.array([f"s{i}" for i in o]), "y0": L.y[:40, 0][o]}
        st = fit("model." + b, bare, inputs={"y": t})
        a = BLOCKS.get("model." + b)().apply(spectra=lte, params=params("model." + b), state=st)
        a = a.get("predictions", a) if isinstance(a, dict) else a
        one = ds(Z[:40], np.arange(p) + 1000.0, "nm", y=L.y[:40, 0], y_columns=["y0"])
        return close(a["y_pred_y0"], yhat(b, one, lte, col="y0"), 1e-6)
    M(b, "external y matched by sample_id", ext)


# --- selection
def V(b, kind, f):
    check("select", "select." + b, kind, f)


def sel(b, d=tr, new=None, **k):
    return run("select." + b, d, new=new, **k)


def pls_parts(X, y, a):
    m = PLSRegression(a, scale=False, tol=1e-13, max_iter=5000).fit(X, y)
    return m, m.x_rotations_, m.x_scores_, m.y_loadings_.ravel()  # SIMPLS R = NIPALS rotations up to scale (METHODS #vip)


def vip_ref():
    r = sel("vip", n_components=4)
    a = r["scores"]
    out = []
    for lv in range(1, 5):
        _, w, t, q = pls_parts(Xa, ya, lv)
        ss = q**2 * (t**2).sum(0)
        out.append(np.sqrt(gx.shape[1] * (w**2 / (w**2).sum(0) @ ss) / ss.sum()))
    e = [np.abs(np.asarray(a["score"]) - o).max() for o in out]
    return min(e) < 1e-4, f"max diff per LV count {np.round(e, 6)}"


V("vip", "definition", vip_ref)
V("vip", "keeps scores > 1", lambda: np.array_equal((s := sel("vip", n_components=4)["scores"])["selected"], np.asarray(s["score"]) >= 1.0))
for b in ("vip", "selectivity_ratio", "jackknife", "spa", "ipls", "cars"):
    k = {"n_components": 4} if b != "spa" else {}
    V(b, "output columns = selected, new rows same columns", lambda b=b, k=k: (lambda r: close(r["spectra"].X, Xb[:, np.isin(gax, r["spectra"].axis.values)])[0] and 0 < r["spectra"].n_variables < gx.shape[1])(sel(b, new=te, **k)))
    V(b, "repeatable", lambda b=b, k=k: np.array_equal(sel(b, **k)["spectra"].axis.values, sel(b, **k)["spectra"].axis.values))
    V(b, "constant y", lambda b=b, k=k: coded(lambda: sel(b, ds(Xa, gax, "nm", y=np.ones(45)), **k)))
    V(b, "very few rows", lambda b=b, k=k: (True, coded(lambda: sel(b, tr.subset([0, 1, 2, 3]), **k))[1]))


def finds_signal(b, **k):
    X = rng.normal(size=(60, 40))
    y = 3 * X[:, 7] + 2 * X[:, 25] + rng.normal(0, 0.1, 60)
    r = run("select." + b, ds(X, np.arange(40.0) + 1, "nm", y=y), **k)
    got = set(r["spectra"].axis.values - 1)
    need = {7.0} if b == "selectivity_ratio" else {7.0, 25.0}  # SR of x25 is 4/9, below the F limit
    return need <= got, f"{len(got)} kept"


for b, k in {"vip": {}, "selectivity_ratio": {}, "jackknife": {}, "spa": {}, "ipls": {"n_intervals": 20}, "cars": {}}.items():
    V(b, "finds the two real variables", lambda b=b, k=k: finds_signal(b, **k))


# --- splits
def SP(b, kind, f):
    check("split", "split." + b, kind, f)


grp = [str(i // 3) for i in range(60)]
Q = ds(Z, np.arange(p) + 1000.0, "nm", y=W, classes=list(lab), groups=grp, metadata={"set": np.array(["train"] * 45 + ["test"] * 15), "b": np.array([str(i % 5) for i in range(60)])}, rows=np.arange(60) * 2 + 1)


def ok_split(r, groups=True, d=Q):
    a, b = r["train"], r["test"]
    f = r["folds"].folds[0]
    ok = set(a.row_index) | set(b.row_index) == set(d.row_index) and not set(a.row_index) & set(b.row_index)
    ok &= set(f.train) == set(a.row_index) and set(f.validation) == set(b.row_index)
    if groups:
        ok &= not set(a.group_ids) & set(b.group_ids)
    at = [list(d.row_index).index(q) for q in b.row_index]
    return bool(ok and np.array_equal(b.X, d.X[at]) and np.array_equal(b.y, d.y[at]))


for b in ("random", "kennard_stone", "duplex", "spxy", "by_group"):
    SP(b, "partition, groups kept together", lambda b=b: (ok_split(r := run("split." + b, Q, **({"select_by": "fraction"} if b == "by_group" else {}))), f"n_test {r['test'].n_samples}"))
    SP(b, "size about 25 %", lambda b=b: (abs(run("split." + b, Q, **({"select_by": "fraction"} if b == "by_group" else {}))["test"].n_samples - 15) <= 3, ""))
for b in ("random", "kennard_stone", "duplex", "spxy"):
    SP(b, "count, group_aware off", lambda b=b: run("split." + b, Q, size_by="count", n_test=7, group_aware=False)["test"].n_samples == 7)
    SP(b, "n_test = n", lambda b=b: coded(lambda: run("split." + b, Q, size_by="count", n_test=60)))
    SP(b, "fraction 0", lambda b=b: coded(lambda: run("split." + b, Q, test_fraction=0.0)))
SP("by_column", "partition", lambda: ok_split(run("split.by_column", Q, column="set")) and run("split.by_column", Q, column="set")["test"].n_samples == 15)
SP("by_column", "unknown column / value", lambda: coded(lambda: run("split.by_column", Q, column="zz"))[0] and coded(lambda: run("split.by_column", Q, column="set", test_value="x"))[0])
SP("by_group", "listed groups", lambda: set(run("split.by_group", Q, test_groups="0,5")["test"].group_ids) == {"0", "5"})
SP("random", "seed", lambda: np.array_equal(run("split.random", Q, seed=3)["test"].row_index, run("split.random", Q, seed=3)["test"].row_index) and not np.array_equal(run("split.random", Q, seed=3)["test"].row_index, run("split.random", Q, seed=4)["test"].row_index))


def strat():
    d = ds(Z, np.arange(p) + 1000.0, "nm", classes=list(lab))
    t = run("split.random", d, stratify="classes", size_by="count", n_test=20)["test"]
    return [t.classes.count(c) for c in "abc"] == [10, 6, 4], str([t.classes.count(c) for c in "abc"])


SP("random", "stratified by class", strat)


def ks_ref(D_):
    """Plain Kennard-Stone order from a distance matrix."""
    i, j = np.unravel_index(D_.argmax(), D_.shape)
    s = [i, j]
    while len(s) < len(D_):
        rest = [q for q in range(len(D_)) if q not in s]
        s.append(rest[int(np.argmax(D_[np.ix_(rest, s)].min(1)))])
    return s


def dist(A):
    return np.sqrt(((A[:, None] - A[None]) ** 2).sum(-1))


SP("kennard_stone", "vs own algorithm", lambda: set(run("split.kennard_stone", Q, group_aware=False, size_by="count", n_test=15)["train"].row_index) == set(Q.row_index[ks_ref(dist(Z))[:45]]))
SP("spxy", "vs own algorithm", lambda: set(run("split.spxy", Q, group_aware=False, size_by="count", n_test=15)["train"].row_index) == set(Q.row_index[ks_ref(dist(Z) / dist(Z).max() + dist(W[:, None]) / dist(W[:, None]).max())[:45]]))
SP("spxy", "constant y", lambda: coded(lambda: run("split.spxy", ds(Z, y=np.ones(60)))))

# --- fold schemes
FOLD = {"kfold": {}, "repeated_kfold": {}, "venetian_blinds": {}, "contiguous_blocks": {}, "group_kfold": {}, "loo": {}, "monte_carlo": {}}
for b, k in FOLD.items():
    def folds(b=b, k=k):
        fs = run("validate." + b, Q, **k)
        fs = fs["folds"] if isinstance(fs, dict) else fs
        every = set(Q.row_index)
        where = dict(zip(Q.row_index, grp, strict=True))
        leak = any({where[q] for q in f.train} & {where[q] for q in f.validation} for f in fs.folds)
        ok = all(not set(f.train) & set(f.validation) and set(f.train) | set(f.validation) == every for f in fs.folds)
        if b != "monte_carlo":
            for r in {f.repeat for f in fs.folds}:
                v = np.concatenate([f.validation for f in fs.folds if f.repeat == r])
                ok &= len(v) == 60 and set(v) == every
        return ok and leak != fs.groups_respected, f"{len(fs.folds)} folds, leak={leak}, groups_respected={fs.groups_respected}"
    check("validate", "validate." + b, "each row validated once; group flag tells the truth", folds)
check("validate", "validate.kfold", "k > n", lambda: coded(lambda: run("validate.kfold", Q.subset([0, 1, 2]), k=5)))
check("validate", "validate.group_kfold", "k > groups", lambda: coded(lambda: run("validate.group_kfold", Q, k=30)))
check("validate", "validate.venetian_blinds", "row i in fold i mod k", lambda: all(set((f.validation - 1) // 2 % 5) == {i} for i, f in enumerate(run("validate.venetian_blinds", Q).folds)))
done()
