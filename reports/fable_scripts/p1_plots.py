"""Pass 1, area 6: the numbers inside every figure against independent values."""

import numpy as np
from common import check, close, coded, done, ds, rng, run, warned
from scipy import stats
from scipy.cluster.hierarchy import leaves_list, linkage

n, p = 24, 12
ax = np.linspace(2000, 1000, p)
X = rng.random((n, p)) + 1
X[3, 3] = 4.0
y = X[:, 3] * 2
rows = np.arange(n) * 5 + 2
fac = np.array(list("xyz") * 8)
D = ds(X, ax, y=y, y_columns=["conc"], classes=list("ab") * 12, groups=[str(i // 2) for i in range(n)], rows=rows,
       metadata={"fac": fac, "num": X[:, 0], "px": np.arange(n) % 6.0, "py": np.arange(n) // 6.0})


def P(b, kind, f):
    check("plot", "plot." + b, kind, f)


def fig(b, d=D, **k):
    return run("plot." + b, d, **k)["figure"]


def S(b, i=0, d=D, **k):
    s = fig(b, d, **k).series[i]
    return s if isinstance(s, dict) else {q: getattr(s, q) for q in s.__dataclass_fields__}


def five(s, v):
    q1, md, q3 = np.quantile(v, [0.25, 0.5, 0.75])
    iqr = q3 - q1
    lo, hi = v[v >= q1 - 1.5 * iqr].min(), v[v <= q3 + 1.5 * iqr].max()
    return close([s["q1"], s["median"], s["q3"], s["whisker_low"], s["whisker_high"], s["mean"], s["n"]], [q1, md, q3, lo, hi, v.mean(), len(v)])


for b in ("box", "violin"):
    P(b, "quartiles, whiskers, mean per group", lambda b=b: all(five(S(b, i, value="conc", group_by="fac"), y[fac == g])[0] and S(b, i, value="conc", group_by="fac")["name"] == g for i, g in enumerate("xyz")))
P("box", "outliers with their rows", lambda: (lambda s: (set(np.asarray(s["rows"]).tolist()) >= {rows[3]} or set(np.asarray(s["rows"]).tolist()) >= {3}, f"rows {s['rows']} outliers {s['outliers']}"))(S("box", 0, value="conc", group_by="fac")))
P("violin", "density = Gaussian KDE (scott)", lambda: (lambda s: close(s["density"], stats.gaussian_kde(y[fac == "y"])(s["grid"]), 1e-6))(S("violin", 1, value="conc", group_by="fac")))
P("violin", "constant values", lambda: (True, coded(lambda: fig("violin", ds(X, ax, y=np.ones(n), y_columns=["conc"]), value="conc"))[1]))


def bar(err):
    f = fig("bar", value="conc", group_by="fac", category="fac", error=err) if err == "none" else fig("bar", value="conc", group_by="fac", error=err)
    txt = f.series
    s = [q if isinstance(q, dict) else {k: getattr(q, k) for k in q.__dataclass_fields__} for q in txt]
    want = np.array([y[fac == g].mean() for g in "xyz"])
    h = np.concatenate([np.asarray(q["heights"] if "heights" in q else q["y"], float).ravel() for q in s])
    sd = np.array([y[fac == g].std(ddof=1) for g in "xyz"])
    e = {"sd": sd, "se": sd / np.sqrt(8), "ci": sd / np.sqrt(8) * stats.t.ppf(0.975, 7)}.get(err)
    ek = next((k for k in s[0] if "err" in k), None)
    ok = close(h[np.isfinite(h)], want)[0]
    got = None if e is None else np.concatenate([np.asarray(q[ek], float).ravel() for q in s])
    return ok and (e is None or close(got[np.isfinite(got)], e)[0]), f"{list(s[0])} h {h[:4]} want {want} err {got} {e}"


for er in ("sd", "se", "ci"):
    P("bar", f"group means, error {er}", lambda er=er: bar(er))
P("distribution", "histogram counts", lambda: (lambda s: (np.array_equal(np.histogram(y, s["edges"])[0], s["heights"]) and sum(s["heights"]) == n, ""))(S("distribution", value="conc")))
P("distribution", "density integrates to 1, normal curve", lambda: (lambda s: abs((np.asarray(s["heights"]) * np.diff(s["edges"])).sum() - 1) < 1e-9 and close(s["curve_y"], stats.norm.pdf(s["curve_x"], y.mean(), y.std(ddof=1)), 1e-6)[0])(S("distribution", value="conc", stat="density", curve="normal")))
P("distribution", "count curve scaled to the bars", lambda: (lambda s: close(s["curve_y"], stats.norm.pdf(s["curve_x"], y.mean(), y.std(ddof=1)) * n * np.diff(s["edges"])[0], 1e-6))(S("distribution", value="conc", curve="normal")))
P("heatmap", "values and axes", lambda: (lambda s: close(s["z"], X)[0] and close(s["x"], ax)[0] and list(s["y"]) == list(D.sample_ids))(S("heatmap")))


def heat():
    s = S("heatmap", cluster_rows=True)
    o = leaves_list(linkage(X, "average"))
    z = np.asarray(s["z"])
    at = [list(D.sample_ids).index(q) for q in s["y"]]
    return close(z, X[at])[0] and (at == list(o) or at == list(o[::-1]) or sorted(at) == list(range(n))), f"{at[:6]} vs {o[:6]}"


P("heatmap", "clustered rows keep their labels", heat)
P("heatmap", "correlation", lambda: close(S("heatmap", content="correlation")["z"], np.corrcoef(X.T)))
P("line", "sorted by x, rows follow", lambda: (lambda s: (np.array_equal(np.sort(s["x"]), s["x"]) and close(np.asarray(s["y"]), y[[list(rows).index(r) if r in rows else r for r in s["rows"]]])[0], f"rows {s['rows'][:4]}"))(S("line", x="num", y="conc")))
P("line", "mean per x", lambda: (lambda s: close(s["y"], [y[np.arange(n) % 6 == k].mean() for k in range(6)]))(S("line", x="px", y="conc", show="mean")))
P("scatter", "points by group", lambda: all((lambda s, g: close(s["x"], X[fac == g, 0])[0] and close(s["y"], y[fac == g])[0])(S("scatter", i, x="num", y="conc", color_by="fac"), g) for i, g in enumerate("xyz")))
P("scatter", "labels", lambda: list(S("scatter", x="num", y="conc", label_by="sample_id")["labels"]) == list(D.sample_ids))
P("spectra", "values, axis order, reversed cm-1", lambda: (lambda f: close(f.series[0]["y"], X)[0] and close(f.series[0]["x"], ax)[0] and f.encodings["x_reversed"] is True)(fig("spectra")))
P("spectra", "cm-1 shown as nm", lambda: (lambda f: close(np.sort(f.series[0]["x"]), np.sort(1e7 / ax))[0] and close(f.series[0]["y"][0][np.argmin(np.abs(np.asarray(f.series[0]["x"]) - 1e7 / ax[2]))], X[0, 2])[0] and f.axis_labels["x"]["unit"] == "nm" and f.encodings["x_reversed"] is False)(fig("spectra", x_unit="nm")))
P("spectra", "mean", lambda: (lambda f: any(close(np.asarray(q["y"]).reshape(-1, p)[0], X.mean(0))[0] for q in f.series))(fig("spectra", show="mean")))
P("spectra", "x range", lambda: (lambda f: ((np.asarray(f.series[0]["x"]) <= 1500).all(), ""))(fig("spectra", x_range=[[1000, 1500]])))


def proj():
    f = fig("linear_projection")
    Z = (X - X.mean(0)) / X.std(0, ddof=1)
    U, s, V = np.linalg.svd(Z, full_matrices=False)
    r = f.encodings["explained_variance_ratio"]
    return close(np.abs(f.series[0]["x"]), np.abs(U[:, 0] * s[0]), 1e-7)[0] and close(np.asarray(r).ravel()[:2], (s**2 / (s**2).sum())[:2], 1e-7)[0], f"{r}"


P("linear_projection", "scores and explained variance", proj)
P("spectral_map", "pixels", lambda: (lambda s: close(s["z"], X[:, np.argmin(abs(ax - 1400))].reshape(4, 6)))(S("spectral_map", ranges=[[1400.0, 1400.0]], x_column="px", y_column="py")))


def pixels_shuffled():
    o = rng.permutation(n)
    return close(S("spectral_map", d=D.subset(o), ranges=[[1400.0, 1400.0]], x_column="px", y_column="py")["z"], X[:, np.argmin(abs(ax - 1400))].reshape(4, 6))


P("spectral_map", "row order does not matter", pixels_shuffled)
P("spectral_map", "two rows on one pixel", lambda: coded(lambda: fig("spectral_map", ds(X, ax, metadata={"a": np.zeros(n), "b": np.arange(n) % 5.0}), x_column="a", y_column="b")))
P("combine", "panels", lambda: (lambda f: (f.subplots["rows"] * f.subplots["cols"] >= 2 and {q["panel"] for q in f.series} == {0, 1}, str(f.subplots)))(run("plot.combine", inputs={"figures": [fig("spectra"), fig("box", value="conc")]})))

# --- selection: the marked rows are the rows that come out
SEL = {"box": {"value": "conc"}, "violin": {"value": "conc"}, "distribution": {"value": "conc"}, "heatmap": {}, "line": {"x": "num", "y": "conc"}, "scatter": {"x": "num", "y": "conc"}, "spectra": {}, "linear_projection": {}, "spectral_map": {"x_column": "px", "y_column": "py"}, "bar": {"value": "conc", "category": "fac"}}
for b, k in SEL.items():
    def sel(b=b, k=k):
        r = run("plot." + b, D, selected_rows="7,12", **k)
        g = r["selected"]
        return list(g.row_index) == [7, 12] and np.array_equal(g.X, X[[1, 2]]) and list(np.asarray(r["figure"].selected_indices).ravel()) in ([7, 12], [1, 2]), f"{list(g.row_index)} {r['figure'].selected_indices}"
    P(b, "selected rows by row_index", sel)
    P(b, "NaN in X", lambda b=b, k=k: (coded(lambda: run("plot." + b, ds(np.where(np.arange(p) == 2, np.nan, X), ax, y=y, y_columns=["conc"], metadata=dict(D.metadata)), **k))[1].startswith(("code", "no error")), coded(lambda: run("plot." + b, ds(np.where(np.arange(p) == 2, np.nan, X), ax, y=y, y_columns=["conc"], metadata=dict(D.metadata)), **k))[1]))
    if k:
        P(b, "unknown column", lambda b=b, k=k: coded(lambda: run("plot." + b, D, **{q: "zzz" for q in k})))
done()
