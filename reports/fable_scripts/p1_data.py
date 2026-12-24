"""Pass 1, area 2: data blocks. Values, and alignment of rows, y, groups, classes, metadata."""

import numpy as np
from common import check, close, coded, done, ds, rng, run
from scipy.interpolate import CubicSpline

n, p = 12, 30
ax = np.linspace(4000, 400, p)
X = rng.random((n, p)) + 1
Y = np.column_stack([np.arange(n) + 1.0, rng.random(n) + 1])
cls = list("aaabbbcccddd")
grp = [str(i // 3) for i in range(n)]
meta = {"num": np.arange(n) * 1.5, "k": np.arange(n), "fac": np.array(list("xxyyxxyyxxyy")), "flag": np.arange(n) % 2 == 0}
rows = np.arange(n) * 7 + 3
D = ds(X, ax, y=Y, classes=cls, groups=grp, metadata=meta, rows=rows)


def T(b, kind, f):
    check("data", "data." + b, kind, f)


def R(b, *a, **k):
    return run("data." + b, *a, **k)


def aligned(r):
    """Every kept row still carries its own annotations (found through row_index)."""
    at = [list(rows).index(q) for q in r.row_index]
    ok = r.sample_ids == tuple(f"s{i}" for i in at) and r.classes == tuple(cls[i] for i in at) and r.group_ids == tuple(grp[i] for i in at)
    return ok and np.array_equal(r.y, Y[at]) and all(np.array_equal(r.metadata[k], meta[k][at]) for k in meta)


# average
for me, f in {"mean": np.mean, "median": np.median}.items():
    def avg(me=me, f=f):
        r = R("average", D, method=me)
        want = f(X.reshape(4, 3, p), axis=1)
        ok, d = close(r.X, want)
        return ok and close(r.y, f(Y.reshape(4, 3, 2), axis=1))[0] and r.classes == tuple("abcd") and r.group_ids == tuple("0123") and close(r.metadata["num"], f(meta["num"].reshape(4, 3), axis=1))[0], d
    T("average", me, avg)


def avg_unsorted():
    o = rng.permutation(n)
    r, q = R("average", D.subset(o)), R("average", D)
    at = [r.group_ids.index(g) for g in q.group_ids]
    return close(r.X[at], q.X)[0] and close(r.y[at], q.y)[0] and tuple(r.classes[i] for i in at) == q.classes


T("average", "row order does not matter", avg_unsorted)


def avg_nan():
    Z = X.copy()
    Z[0, 0] = np.nan
    return close(R("average", ds(Z, ax, groups=grp)).X[0, 0], X[1:3, 0].mean())


T("average", "NaN aware", avg_nan)
T("average", "class conflict error", lambda: coded(lambda: R("average", D, group_by="all", class_conflict="error")))
T("average", "class conflict majority", lambda: R("average", ds(X[:3], ax, classes=list("abb"), groups=["1"] * 3), class_conflict="majority").classes == ("b",))
T("average", "metadata group", lambda: close(R("average", D, group_by="metadata", group_column="fac").X, [X[meta["fac"] == q].mean(0) for q in "xy"]))
T("average", "unknown group column", lambda: coded(lambda: R("average", D, group_by="metadata", group_column="nope")))
T("average", "no groups", lambda: coded(lambda: R("average", ds(X, ax))))

# impute
Z = X.copy()
Z[1, 4] = Z[10, 6] = Z[11, 4] = np.nan
DN = ds(Z, ax, y=Y, classes=cls, groups=grp, metadata=meta, rows=rows)
tr, te = DN.subset(np.arange(8)), DN.subset(np.arange(8, 12))
for st, f in {"mean": np.nanmean, "median": np.nanmedian}.items():
    def imp(st=st, f=f):
        want = np.where(np.isnan(Z[8:]), f(Z[:8], axis=0), Z[8:])
        r = R("impute", tr, new=te, strategy=st)
        return close(r.X, want)[0] and aligned(r)
    T("impute", f"{st} from training rows", imp)
T("impute", "constant", lambda: close(R("impute", DN, strategy="constant", fill_value=9.0).X, np.nan_to_num(Z, nan=9.0)))
T("impute", "remove_rows aligned", lambda: aligned(R("impute", DN, action="remove_rows")) and R("impute", DN, action="remove_rows").n_samples == 9)
T("impute", "remove_columns", lambda: close(R("impute", DN, action="remove_columns").X, np.delete(X, [4, 6], 1)))
T("impute", "remove_columns: new NaN in a kept column", lambda: coded(lambda: R("impute", tr, new=te, action="remove_columns")))
T("impute", "error", lambda: coded(lambda: R("impute", DN, action="error")))
T("impute", "column all NaN", lambda: coded(lambda: R("impute", ds([[np.nan, 1], [np.nan, 2]]))))

# interpolate
tgt = ds(np.zeros((1, 17)), np.linspace(410, 3990, 17))
for kind in ("linear", "nearest", "cubic"):
    def itp(kind=kind):
        x, xt = ax[::-1], tgt.axis.values
        want = {
            "linear": lambda: np.array([np.interp(xt, x, q[::-1]) for q in X]),
            "nearest": lambda: X[:, ::-1][:, np.abs(x[None] - xt[:, None]).argmin(1)],
            "cubic": lambda: CubicSpline(x, X[:, ::-1], axis=1)(xt),
        }[kind]()
        r = R("interpolate", D, inputs={"target_axis": tgt}, kind=kind)
        return close(r.X, want, 1e-8)[0] and aligned(r) and np.array_equal(r.axis.values, xt)
    T("interpolate", kind, itp)
T("interpolate", "identity on own axis", lambda: close(R("interpolate", D, inputs={"target_axis": D}, kind="cubic").X, X))
T("interpolate", "descending linspace", lambda: close(R("interpolate", D, target="linspace", start=4000.0, stop=400.0, n_points=p).X, X, 1e-8))
T("interpolate", "outside = NaN", lambda: np.isnan(R("interpolate", D, target="linspace", start=300.0, stop=4100.0, n_points=5).X[:, [0, -1]]).all())
T("interpolate", "outside = edge", lambda: close(R("interpolate", D, target="linspace", start=300.0, stop=4100.0, n_points=5, fill_mode="edge").X[:, [0, -1]], X[:, [-1, 0]]))
T("interpolate", "end point off by one rounding error is not lost", lambda: np.isfinite(R("interpolate", D, inputs={"target_axis": ds(np.zeros((1, 3)), [np.nextafter(400, 0), 2000, np.nextafter(4000, 5000)])}).X).all())
T("interpolate", "unit mismatch", lambda: coded(lambda: R("interpolate", D, inputs={"target_axis": ds(np.zeros((1, 3)), [1, 2, 3], "nm")})))
T("interpolate", "start = stop", lambda: coded(lambda: R("interpolate", D, target="linspace", start=1.0, stop=1.0)))


def nan_gap():
    G = X.copy()
    G[:, 10] = np.nan
    r = R("interpolate", ds(G, ax), inputs={"target_axis": ds(np.zeros((1, p)), ax)})
    return np.isnan(r.X[:, 10]).all() and close(np.delete(r.X, 10, 1), np.delete(X, 10, 1))[0]


T("interpolate", "NaN gap is not bridged", nan_gap)

# select
T("select", "include ids", lambda: aligned(R("select", D, row_sample_ids="s3, s1")) and R("select", D, row_sample_ids="s3, s1").sample_ids == ("s1", "s3"))
T("select", "exclude ids", lambda: aligned(R("select", D, row_mode="exclude", row_sample_ids="s0")) and R("select", D, row_mode="exclude", row_sample_ids="s0").n_samples == 11)
T("select", "filter by factor", lambda: aligned(R("select", D, filter_column="fac", filter_values="x")) and R("select", D, filter_column="fac", filter_values="x").n_samples == 6)
T("select", "filter by class", lambda: R("select", D, filter_column="cls", filter_values="b,c").n_samples == 6)
T("select", "combined factor", lambda: R("select", D, filter_column="cls, fac", filter_values="a x x").n_samples == 2)
T("select", "filter numeric 1.5", lambda: R("select", D, filter_column="num", filter_values="1.5").sample_ids == ("s1",))
T("select", "filter integer", lambda: R("select", D, filter_column="k", filter_values="4").sample_ids == ("s4",))
T("select", "filter bool", lambda: R("select", D, filter_column="flag", filter_values="True").n_samples == 6)
T("select", "unknown id", lambda: coded(lambda: R("select", D, row_sample_ids="zz")))
T("select", "columns include", lambda: close(R("select", D, column_mode="include", column_ranges=[[400, 1000]]).X, X[:, ax <= 1000]))
T("select", "columns exclude", lambda: close(R("select", D, column_mode="exclude", column_ranges=[[400, 1000]]).X, X[:, ax > 1000]))
T("select", "nothing left", lambda: coded(lambda: R("select", D, column_mode="exclude")))

# transform_columns
for me, f in {"log10": np.log10, "ln": np.log, "sqrt": np.sqrt, "inverse": lambda v: 1 / v, "power": lambda v: v**2}.items():
    T("transform_columns", me, lambda me=me, f=f: close(R("transform_columns", D, method=me, offset=0.5).y, f(Y + 0.5)))
T("transform_columns", "one column, append", lambda: (R("transform_columns", D, columns="y1", overwrite=False).y_columns == ("y0", "y1", "y1_log10")) and close(R("transform_columns", D, columns="y1", overwrite=False).y[:, 2], np.log10(Y[:, 1]))[0])
T("transform_columns", "metadata", lambda: close(R("transform_columns", D, target="metadata", columns="num", method="sqrt").metadata["num"], np.sqrt(meta["num"])))
T("transform_columns", "log of 0", lambda: coded(lambda: R("transform_columns", D, target="metadata", columns="num")))
T("transform_columns", "X and annotations untouched", lambda: np.array_equal(R("transform_columns", D).X, X) and R("transform_columns", D).group_ids == tuple(grp))
T("transform_columns", "NaN stays", lambda: np.isnan(R("transform_columns", ds(X[:2], ax, y=[np.nan, 10.0]), method="power", exponent=0.0).y[0, 0]))
T("transform_columns", "unknown column", lambda: coded(lambda: R("transform_columns", D, columns="q")))
done()
