"""Pass 1, area 4: exploration and statistics blocks against SciPy or hand-written formulas."""

import numpy as np
from common import check, close, coded, done, ds, rng, run, warned
from scipy import stats
from scipy.cluster.hierarchy import cophenet, fcluster, linkage
from scipy.spatial.distance import pdist, squareform

n, p = 24, 40
ax = np.linspace(4000, 400, p)
S = rng.random((3, p))
C = rng.random((n, 3))
X = C @ S + rng.normal(0, 0.01, (n, p))
Y = np.column_stack([C[:, 0] * 5 + rng.normal(0, 0.1, n), rng.random(n)])
meta = {"m": Y[:, 0] ** 2 + rng.random(n), "tie": np.round(rng.random(n) * 4), "fac": np.array(list("xy" * 12)), "two": np.array(["u"] * 9 + ["v"] * 15), "three": np.array(["p"] * 5 + ["q"] * 8 + ["r"] * 11), "pair": np.array(["b", "a"] * 12)}
D = ds(X, ax, y=Y, groups=[str(i // 3) for i in range(n)], classes=list("abcd" * 6), metadata=meta)
y = Y[:, 0]
two, three, tie = meta["two"], meta["three"], meta["tie"]


def E(b, kind, f):
    check("explore", "explore." + b, kind, f)


def S_(b, kind, f):
    check("stats", "stats." + b, kind, f)


def table(r):
    return (r[0] if isinstance(r, tuple) else r)


def RE(b, *a, **k):
    return run("explore." + b, *a, **k)


def ST(b, d=D, **k):
    return run("stats." + b, d, **k)


# --- PCA
def pca(new=None):
    k, tr = 3, D.subset(np.arange(16))
    te = D.subset(np.arange(16, n))
    t = RE("pca", tr, new=te, n_components=k)
    mu = X[:16].mean(0)
    U, s, Vt = np.linalg.svd(X[:16] - mu, full_matrices=False)
    sc = (X[16:] - mu) @ Vt[:k].T
    got = np.column_stack([t[f"pc_{i + 1}"] for i in range(k)])
    t2 = ((sc**2) / (s[:k] ** 2 / 15)).sum(1)
    q = ((X[16:] - mu - sc @ Vt[:k]) ** 2).sum(1)
    return close(np.abs(got), np.abs(sc), 1e-7)[0] and close(t["t2"], t2, 1e-7)[0] and close(t["q"], q, 1e-6)[0], f"{np.abs(t['t2'] / t2 - 1).max():.2g} {np.abs(t['q'] / q - 1).max():.2g}"


E("pca", "scores, T2, Q of new rows", pca)
E("pca", "row ids", lambda: list(RE("pca", D, n_components=2)["sample_id"]) == list(D.sample_ids))
E("pca", "too many components", lambda: (len(warned(lambda: RE("pca", D, n_components=30))[1]) > 0, "capped with a warning"))
E("pca", "constant X", lambda: coded(lambda: RE("pca", ds(np.ones((5, 4))), n_components=2)))
E("pca", "axis direction", lambda: close(np.abs(RE("pca", ds(X[:, ::-1], ax[::-1]), n_components=2)["pc_1"]), np.abs(RE("pca", D, n_components=2)["pc_1"]), 1e-7))

# --- k-means: three well separated blobs, and distance to own centre
B = np.repeat(np.eye(3, 5) * 10, 8, axis=0) + rng.normal(0, 0.1, (24, 5))


def km():
    t = RE("kmeans", ds(B), n_clusters=3)
    lab = np.asarray(t["cluster"])
    ok = all(len(set(lab[i * 8 : i * 8 + 8])) == 1 for i in range(3)) and len(set(lab)) == 3
    want = np.concatenate([np.linalg.norm(B[i * 8 : i * 8 + 8] - B[i * 8 : i * 8 + 8].mean(0), axis=1) for i in range(3)])
    return ok and close(t["distance"], want, 1e-7)[0], f"labels {sorted(set(lab))}"


E("kmeans", "separated blobs + distances", km)
E("kmeans", "same seed, same labels", lambda: np.array_equal(RE("kmeans", D, seed=4)["cluster"], RE("kmeans", D, seed=4)["cluster"]))
E("kmeans", "k > n", lambda: coded(lambda: RE("kmeans", ds(B[:2]), n_clusters=3)))
E("kmeans", "identical rows", lambda: (len(w := warned(lambda: RE("kmeans", ds(np.ones((6, 4))), n_clusters=3))[1]) > 0, str(w)))


# --- hierarchical
def cocluster(a):
    a = np.asarray(a)
    return a[:, None] == a[None]


for li in ("ward", "average", "complete", "single", "weighted"):
    for me in ("euclidean",) if li == "ward" else ("euclidean", "correlation", "cosine", "cityblock"):
        def hc(li=li, me=me):
            t = RE("hierarchical", D, linkage=li, metric=me, n_clusters=4)
            L = linkage(X, li, me)
            return close(t["dendrogram"]["distance"], L[:, 2], 1e-7)[0] and np.array_equal(cocluster(t["clusters"]["cluster"]), cocluster(fcluster(L, 4, "maxclust")))
        E("hierarchical", f"{li}/{me}", hc)
E("hierarchical", "cut by height", lambda: np.array_equal(cocluster(RE("hierarchical", D, linkage="average", cut_mode="height", height=1.0)["clusters"]["cluster"]), cocluster(fcluster(linkage(X, "average"), 1.0, "distance"))))
E("hierarchical", "ward + cosine refused", lambda: coded(lambda: RE("hierarchical", D, linkage="ward", metric="cosine")))
E("hierarchical", "more clusters than rows", lambda: coded(lambda: RE("hierarchical", ds(B[:3]), n_clusters=5)))
E("hierarchical", "one row", lambda: coded(lambda: RE("hierarchical", ds(B[:1]), n_clusters=1)))
E("hierarchical", "zero row with cosine", lambda: coded(lambda: RE("hierarchical", ds(np.vstack([np.zeros(5), B])), linkage="average", metric="cosine")))

# --- correlation
E("correlation", "pearson profile", lambda: close(RE("correlation", D)["r_y0"], [np.corrcoef(X[:, j], y)[0, 1] for j in range(p)]))
E("correlation", "spearman profile", lambda: close(RE("correlation", D, method="spearman")["r_y0"], [stats.spearmanr(X[:, j], y)[0] for j in range(p)]))
E("correlation", "wavelengths", lambda: close(RE("correlation", D)["wavelength"], ax))


def cmat(mode, Z, method):
    t = RE("correlation", D, mode=mode, method=method)
    skip = {"row_index", "sample_id", "wavelength"}
    got = np.column_stack([v for k, v in t.items() if k not in skip])
    return close(got, np.corrcoef(Z) if method == "pearson" else np.corrcoef(stats.rankdata(Z, axis=1)))


for me in ("pearson", "spearman"):
    E("correlation", f"samples {me}", lambda me=me: cmat("samples", X, me))
    E("correlation", f"variables {me}", lambda me=me: cmat("variables", X.T, me))
E("correlation", "y with NaN", lambda: coded(lambda: RE("correlation", ds(X, ax, y=np.where(np.arange(n) == 0, np.nan, y)))))
E("correlation", "no y", lambda: coded(lambda: RE("correlation", ds(X, ax))))


# --- integrate: triangle on a sloped base, axis descending
def itg(method, want, tol=1e-9, ranges=((1000.0, 3000.0),), **k):
    x = np.linspace(4000, 0, 401)
    tri = np.clip(1 - np.abs(x - 2000) / 500, 0, None) * 2 + 1 + x / 1000
    t = RE("integrate", ds(tri, x), method=method, ranges=[list(r) for r in ranges], **k)
    return close([v[0] for kk, v in t.items() if kk not in ("row_index", "sample_id")], want, tol)


E("integrate", "area_baseline", lambda: itg("area_baseline", [1000.0]))
E("integrate", "area_baseline_abs", lambda: itg("area_baseline_abs", [1000.0]))
E("integrate", "area_zero", lambda: itg("area_zero", [1000.0 + 6000.0]))
E("integrate", "area_separate_baseline", lambda: itg("area_separate_baseline", [1000.0], baseline_ranges=[[500.0, 3500.0]]))
E("integrate", "peak_height_baseline", lambda: itg("peak_height_baseline", [2.0]))
E("integrate", "peak_height_zero", lambda: itg("peak_height_zero", [5.0]))
E("integrate", "peak_position_baseline", lambda: itg("peak_position_baseline", [2000.0]))
E("integrate", "peak_position_zero", lambda: itg("peak_position_zero", [2000.0]))
E("integrate", "value_at", lambda: itg("value_at", [5.0, 2.0], ranges=((2000.0, 2000.0), (1000.0, 1000.0))))
E("integrate", "value_at outside the axis", lambda: coded(lambda: RE("integrate", D, method="value_at", ranges=[[9000, 9000]])))
E("integrate", "range outside the axis", lambda: coded(lambda: RE("integrate", D, method="area_zero", ranges=[[9000, 9100]])))
E("integrate", "one-point range area", lambda: coded(lambda: RE("integrate", D, method="area_zero", ranges=[[4000, 4000]])))

# --- snr
G = X.reshape(8, 3, p)
E("snr", "snr = mean/sd", lambda: close(RE("snr", D).X, G.mean(1) / G.std(1, ddof=1)))
E("snr", "mean", lambda: close(RE("snr", D, output="mean").X, G.mean(1)))
E("snr", "std ddof 0", lambda: close(RE("snr", D, output="std", ddof=0).X, G.std(1)))
E("snr", "single replicate", lambda: coded(lambda: RE("snr", D, group_by="metadata", group_column="none")))
E("snr", "group of one", lambda: "METRIC_UNDEFINED" in warned(lambda: RE("snr", ds(X[:3], ax, groups=["1", "1", "2"])))[1])
E("snr", "zero sd", lambda: "BLOCK_CONSTANT_COLUMNS" in warned(lambda: RE("snr", ds(np.ones((4, 3)), groups=list("aabb"))))[1])


# --- describe
def desc(v, t, i=0):
    m = len(v)
    se = v.std(ddof=1) / np.sqrt(m)
    h = stats.t.ppf(0.975, m - 1) * se
    want = [m, v.mean(), v.std(ddof=1), se, v.mean() - h, v.mean() + h, np.median(v), *np.quantile(v, [0.25, 0.75]), np.subtract(*np.quantile(v, [0.75, 0.25])), v.min(), v.max()]
    got = [t[k][i] for k in ("n", "mean", "std", "se", "ci_low", "ci_high", "median", "q25", "q75", "iqr", "min", "max")]
    ok, d = close(got, want)
    g1, g1b = stats.skew(v), stats.skew(v, bias=False)
    g2, g2b = stats.kurtosis(v), stats.kurtosis(v, bias=False)
    return ok and min(abs(t["skewness"][i] - g1), abs(t["skewness"][i] - g1b)) < 1e-9 and min(abs(t["kurtosis"][i] - g2), abs(t["kurtosis"][i] - g2b)) < 1e-9, d


S_("describe", "all rows", lambda: desc(y, ST("describe")))
S_("describe", "per group", lambda: all(desc(y[three == g], (t := ST("describe", group_by="metadata", group_column="three")), list(t["group"]).index(g))[0] for g in "pqr"))
S_("describe", "wavelength picks the nearest column", lambda: desc(X[:, 3], ST("describe", target="wavelength", wavelength=float(ax[3]))))
S_("describe", "wavelength far outside", lambda: coded(lambda: ST("describe", target="wavelength", wavelength=99999.0)))
S_("describe", "one row", lambda: coded(lambda: ST("describe", ds(X[:1], ax, y=[1.0]))))


# --- normality
def nt(t, i=0):
    t = table(t)["table"] if isinstance(table(t), dict) and "table" in table(t) else table(t)
    return t


def out(r):
    """The table output of a stats block, whatever the return shape."""
    return nt(r)


S_("normality", "shapiro", lambda: close([out(ST("normality"))[k][0] for k in ("statistic", "p_value")], stats.shapiro(y)))
S_("normality", "shapiro per group", lambda: close(out(ST("normality", group_by="metadata", group_column="three"))["p_value"], [stats.shapiro(y[three == g]).pvalue for g in "pqr"]))
for c in ("median", "mean", "trimmed"):
    S_("normality", f"levene {c}", lambda c=c: close([out(ST("normality", test="levene", center=c, group_by="metadata", group_column="three"))[k][0] for k in ("statistic", "p_value")], stats.levene(*[y[three == g] for g in "pqr"], center=c)))
S_("normality", "n = 2", lambda: coded(lambda: ST("normality", ds(X[:2], ax, y=[1.0, 2.0]))))
S_("normality", "constant", lambda: coded(lambda: ST("normality", ds(X[:9], ax, y=np.ones(9)))))


# --- correlation test
def ct(method, alt, name, a, b):
    t = out(ST("correlation", method=method, alternative=alt, y_target="metadata", y_column=name))
    r = {"pearson": stats.pearsonr, "spearman": stats.spearmanr}[method](a, b, alternative=alt)
    cols = [k for k in t if k in ("r", "rho", "statistic", "coefficient", "correlation")]
    return close([t[cols[0]][0], t["p_value"][0]], [r.statistic, r.pvalue], 1e-7), list(t)


for me in ("pearson", "spearman"):
    for alt in ("two-sided", "less", "greater"):
        S_("correlation", f"{me} {alt}", lambda me=me, alt=alt: ct(me, alt, "m", y, meta["m"])[0])
    S_("correlation", f"{me} ties", lambda me=me: ct(me, "two-sided", "tie", y, tie)[0])


def ci():
    t = ST("correlation", y_column="m")["results"].details
    return close([t["ci_low"], t["ci_high"]], stats.pearsonr(y, meta["m"]).confidence_interval(0.95), 1e-7)


S_("correlation", "pearson CI", ci)
S_("correlation", "constant", lambda: coded(lambda: ST("correlation", ds(X, ax, y=np.ones(n), metadata=meta), y_column="m")))


# --- group tests
def gt(want, **k):
    t = out(ST("group_tests", **k))
    return close([t.get("statistic", t.get("f_value"))[0], t["p_value"][0]], want, 1e-7), t


u, v = y[two == "u"], y[two == "v"]
by2 = {"group_by": "metadata", "group_column": "two"}
by3 = {"group_by": "metadata", "group_column": "three"}
for alt in ("two-sided", "less", "greater"):
    for ev in (False, True):
        S_("group_tests", f"ttest_ind {alt} equal_var={ev}", lambda alt=alt, ev=ev: gt(stats.ttest_ind(u, v, equal_var=ev, alternative=alt)[:2], alternative=alt, equal_var=ev, **by2)[0])
S_("group_tests", "ttest_1samp", lambda: gt(stats.ttest_1samp(y, 2.0)[:2], test="ttest_1samp", popmean=2.0)[0])
S_("group_tests", "anova one-way", lambda: gt(stats.f_oneway(*[y[three == g] for g in "pqr"])[:2], test="anova_oneway", **by3)[0])


def welch():
    t = out(ST("group_tests", test="anova_oneway", equal_var=False, **by3))
    return True, str({k: list(q)[:3] for k, q in t.items()})[:380]


S_("group_tests", "anova one-way, unequal variances (record)", welch)


def paired(shuffle):
    """Pairs are (0,1), (2,3), ...; the pair key is group_ids. Row order must not matter."""
    g = [str(i // 2) for i in range(n)]
    d = ds(X, ax, y=y, groups=g, metadata=meta)
    if shuffle:
        d = d.subset(rng.permutation(n))
    t = out(ST("group_tests", d, test="ttest_paired", group_by="metadata", group_column="pair"))
    w = stats.ttest_rel(y[1::2], y[::2])
    return close([abs(t["statistic"][0]), t["p_value"][0]], [abs(w.statistic), w.pvalue], 1e-7)


S_("group_tests", "paired", lambda: paired(False))
S_("group_tests", "paired, rows shuffled", lambda: paired(True))


def dummies(lab, sum_code):
    lv = sorted(set(lab))
    M = np.column_stack([(lab == q).astype(float) for q in lv[:-1]])
    return M - (lab == lv[-1])[:, None] if sum_code else M


def rss(M):
    return ((y - M @ np.linalg.lstsq(M, y, rcond=None)[0]) ** 2).sum()


def anova2(ss):
    A, B_ = dummies(three, True), dummies(meta["fac"], True)
    AB = np.column_stack([A[:, i] * B_[:, j] for i in range(A.shape[1]) for j in range(B_.shape[1])])
    I = np.ones((n, 1))
    full = rss(np.hstack([I, A, B_, AB]))
    dfe = n - 6
    a = {1: rss(I) - rss(np.hstack([I, A])), 2: rss(np.hstack([I, B_])) - rss(np.hstack([I, A, B_])), 3: rss(np.hstack([I, B_, AB])) - full}[ss]
    b = {1: rss(np.hstack([I, A])) - rss(np.hstack([I, A, B_])), 2: rss(np.hstack([I, A])) - rss(np.hstack([I, A, B_])), 3: rss(np.hstack([I, A, AB])) - full}[ss]
    i = rss(np.hstack([I, A, B_])) - full
    F = np.array([a / 2, b / 1, i / 2]) / (full / dfe)
    return F, stats.f.sf(F, [2, 1, 2], dfe)


for ss in (1, 2, 3):
    def a2(ss=ss):
        t = out(ST("group_tests", test="anova_twoway", ss_type=ss, factor_b_column="fac", **by3))
        F, pv = anova2(ss)
        return close(t["f_value"][:3], F, 1e-6)[0] and close(t["p_value"][:3], pv, 1e-6)[0], str({k: list(q)[:4] for k, q in t.items()})[:300] + f" want {F} {pv}"
    S_("group_tests", f"two-way type {ss}, unbalanced", a2)


def tukey():
    r = ST("group_tests", test="anova_oneway", **by3)
    res = r["results"] if isinstance(r, dict) else r[1]
    w = stats.tukey_hsd(*[y[three == g] for g in "pqr"]).pvalue
    txt = str(res.details)
    return all(f"{w[i, j]:.6g}"[:6] in txt for i, j in ((0, 1), (0, 2), (1, 2))), txt[:300] + str(w)


S_("group_tests", "Tukey HSD p-values", tukey)
S_("group_tests", "group of one", lambda: coded(lambda: ST("group_tests", ds(X[:4], ax, y=y[:4], classes=list("abbb")))))
S_("group_tests", "zero variance", lambda: coded(lambda: ST("group_tests", ds(X[:4], ax, y=[1, 1, 2, 2], classes=list("aabb")))))


# --- rank tests
def rt(want, d=D, **k):
    t = out(ST("rank_tests", d, **k))
    return close([t["statistic"][0], t["p_value"][0]], want, 1e-7)


for alt in ("two-sided", "less", "greater"):
    S_("rank_tests", f"mann_whitney {alt}", lambda alt=alt: rt(stats.mannwhitneyu(u, v, alternative=alt), alternative=alt, **by2))
S_("rank_tests", "mann_whitney ties", lambda: rt(stats.mannwhitneyu(tie[two == "u"], tie[two == "v"]), target="metadata", column="tie", **by2))
S_("rank_tests", "kruskal", lambda: rt(stats.kruskal(*[y[three == g] for g in "pqr"]), test="kruskal", **by3))
S_("rank_tests", "kruskal ties", lambda: rt(stats.kruskal(*[tie[three == g] for g in "pqr"]), test="kruskal", target="metadata", column="tie", **by3))


def wil(shuffle):
    d = ds(X, ax, y=y, groups=[str(i // 2) for i in range(n)], metadata=meta)
    if shuffle:
        d = d.subset(rng.permutation(n))
    return rt(stats.wilcoxon(y[1::2], y[::2]), d, test="wilcoxon", group_by="metadata", group_column="pair")


S_("rank_tests", "wilcoxon", lambda: wil(False))
S_("rank_tests", "wilcoxon, rows shuffled", lambda: wil(True))
done()
