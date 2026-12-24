"""Pass 1, area 3: every preprocessing block against an independent calculation."""

from math import factorial

import numpy as np
from common import BLOCKS, check, close, coded, done, ds, rng, run, warned
from scipy import sparse
from scipy.sparse.linalg import spsolve

p = 201
nu = np.linspace(4000, 400, p)
bands = np.exp(-(((nu - 1700) / 60) ** 2)) + 0.6 * np.exp(-(((nu - 2900) / 90) ** 2))
X = (
    np.outer(rng.uniform(0.5, 2, 12), bands) + rng.uniform(0, 0.5, (12, 1))
    + np.outer(rng.uniform(-1, 1, 12), nu / 4000) * 0.2 + rng.normal(0, 0.002, (12, p)) + 0.3
)
D = ds(X, nu)
tr, te = D.subset(np.arange(8)), D.subset(np.arange(8, 12))
u = 2 * (nu - 400) / 3600 - 1


def flip(d):
    return ds(d.X[:, ::-1], d.axis.values[::-1])


def T(b, kind, f):
    check("preprocess", "preprocess." + b, kind, f)


def R(b, *a, **k):
    return run("preprocess." + b, *a, **k)


def both(b, **v):  # the axis direction must not change the physical result
    T(b, f"axis direction {v}", lambda: close(R(b, flip(D), **v).X[:, ::-1], R(b, D, **v).X, 1e-6, 1e-7))


# --- snv, msc, emsc, detrend
T("snv", "normal", lambda: close(R("snv", D).X, (X - X.mean(1, keepdims=True)) / X.std(1, ddof=1, keepdims=True)))
both("snv")
T("snv", "constant row", lambda: coded(lambda: R("snv", ds(np.vstack([X, np.full(p, 0.1)]), nu)), "BLOCK_CONSTANT_SPECTRA"))
m = X[:8].mean(0)


def msc_ref(Z):
    fits = [np.polyfit(m, z, 1) for z in Z]
    return np.array([(z - i) / s for z, (s, i) in zip(Z, fits, strict=True)])


T("msc", "train only", lambda: close(R("msc", tr, new=te).X, msc_ref(X[8:]), 1e-8, 1e-8))
both("msc")
T("msc", "axis mismatch", lambda: coded(lambda: R("msc", tr, new=ds(X[8:], nu + 1))))
T("msc", "constant reference", lambda: coded(lambda: R("msc", ds(np.ones((3, p)), nu))))


def emsc_ref(Z, order, scaling):
    M = np.column_stack([u**k for k in range(order + 1)] + [m])
    out = []
    for z in Z:
        c = np.linalg.solve(M.T @ M, M.T @ z)
        r = z - M[:, :-1] @ c[:-1]
        out.append(r / c[-1] if scaling else r)
    return np.array(out)


for sc in (True, False):
    T("emsc", f"train only scaling={sc}", lambda sc=sc: close(R("emsc", tr, new=te, order=2, scaling=sc).X, emsc_ref(X[8:], 2, sc), 1e-6, 1e-7))
both("emsc")
T("emsc", "order too high", lambda: coded(lambda: R("emsc", ds(rng.random((4, 4)), [1, 2, 3, 4]), order=3)))


def detrend_ref(deg):
    return np.array([x - np.polyval(np.polyfit(u, x, deg), u) for x in X])


for deg in (1, 2):
    T("detrend", f"degree {deg}", lambda deg=deg: close(R("detrend", D, degree=deg).X, detrend_ref(deg), 1e-7, 1e-9))
both("detrend")
T("detrend", "degree >= p", lambda: coded(lambda: R("detrend", ds([[1, 2, 3]]), degree=3)))

# --- column scaling
SPREAD = {
    "mean_centre": lambda Z: 1.0,
    "autoscale": lambda Z: Z.std(0, ddof=1),
    "pareto": lambda Z: np.sqrt(Z.std(0, ddof=1)),
    "range_scale": lambda Z: Z.max(0) - Z.min(0),
}
Y = rng.random((12, 2)) * 9
dy = ds(X, nu, y=Y)
Xc = X.copy()
Xc[:, 3] = 0.1
for b, f in SPREAD.items():
    want = (X[8:] - X[:8].mean(0)) / f(X[:8])
    T(b, "train only", lambda b=b, want=want: close(R(b, tr, new=te).X, want))
    T("scale", f"same as {b}", lambda b=b, want=want: close(R("scale", tr, new=te, method=b).X, want))
    T(b, "constant column", lambda b=b: np.isfinite(R(b, ds(Xc, nu)).X).all())
    T(b, "target y", lambda b=b, f=f: close(R(b, dy, target="y").y, (Y - Y.mean(0)) / f(Y)))
    T(b, "one training row", lambda b=b: np.isfinite(R(b, D.subset([0]), new=te).X).all())
T("scale", "shift_scale X", lambda: close(R("scale", D, method="shift_scale", offset=2.0, scale=0.01).X, X * 0.01 + 2))
T("scale", "shift_scale overflow", lambda: coded(lambda: R("scale", D, method="shift_scale", scale=1.7e308, offset=1.7e308)))
T("shift_scale", "normal", lambda: close(R("shift_scale", D, offset=2.0, scale=0.01).X, X * 0.01 + 2))
T("shift_scale", "overflow", lambda: coded(lambda: R("shift_scale", D, offset=1.7e308, scale=1.7e308)))

# --- normalise
P = np.abs(X)
w = np.arange(1.0, 13)
wd = ds(X, nu, metadata={"w": w, "w0": w - 1})
T("normalise", "vector", lambda: close(R("normalise", D).X, X / np.linalg.norm(X, axis=1)[:, None]))
T("normalise", "min_max", lambda: close(R("normalise", D, method="min_max").X, (X - X.min(1)[:, None]) / np.ptp(X, axis=1)[:, None]))
T("normalise", "area", lambda: close(R("normalise", ds(P, nu), method="area").X, P / np.abs(np.trapezoid(P, nu, axis=1))[:, None]))
T("normalise", "attribute", lambda: close(R("normalise", wd, method="attribute", attribute="w").X, X / w[:, None]))
T("normalise", "attribute with a zero", lambda: coded(lambda: R("normalise", wd, method="attribute", attribute="w0")))
T("normalise", "zero spectrum", lambda: coded(lambda: R("normalise", ds(np.zeros((2, 5))))))


def area_gap():
    c = R("cut", ds(P, nu), ranges=[[400, 1000], [3000, 4000]])
    x = c.axis.values
    true = sum(abs(np.trapezoid(c.X[:, s], x[s], axis=1)) for s in (x < 2000, x > 2000))
    return close(R("normalise", c, method="area").X, c.X / true[:, None])


T("normalise", "area after a two-range cut", area_gap)
both("normalise", method="area")
T("normalise_reference", "normal", lambda: close(R("normalise_reference", D, inputs={"reference": te}).X, X / X[8:].mean(0)))
T("normalise_reference", "zero in reference", lambda: coded(lambda: R("normalise_reference", D, inputs={"reference": ds(np.zeros((1, p)), nu)})))

# --- convert
F = rng.uniform(0.05, 1, (4, 9))
for c, f in {
    "transmittance_to_absorbance": lambda t: np.log10(1 / t),
    "absorbance_to_transmittance": lambda a: np.power(10.0, -a),
    "reflectance_to_log_inverse": lambda r: np.log10(1 / r),
    "reflectance_to_kubelka_munk": lambda r: (1 - r) ** 2 / 2 / r,
}.items():
    T("convert", c, lambda c=c, f=f: close(R("convert", ds(F, signal="x"), conversion=c).X, f(F)))
T("convert", "T = 0", lambda: coded(lambda: R("convert", ds([[0, 0.5]]))))
T("convert", "A = -400 overflows", lambda: coded(lambda: R("convert", ds([[-400, 0.5]]), conversion="absorbance_to_transmittance")))

# --- cut
T("cut", "inclusive, reversed pair, order kept", lambda: close(R("cut", D, ranges=[[1000, 418]]).axis.values, nu[(nu >= 418) & (nu <= 1000)]))
T("cut", "overlapping ranges", lambda: close(R("cut", D, ranges=[[400, 1000], [900, 1200]]).X, X[:, nu <= 1200]))
T("cut", "empty", lambda: coded(lambda: R("cut", D, ranges=[[1, 2]])))


# --- savgol: brute-force local polynomial, edges as 'interp'
def sg(Z, x, win, k, d):
    h, step = win // 2, abs(x[1] - x[0])
    out = np.empty_like(Z)
    for j in range(len(x)):
        c = min(max(j, h), len(x) - 1 - h)
        s = slice(c - h, c + h + 1)
        co = np.linalg.lstsq(np.vander((x[s] - x[c]) / step, k + 1, increasing=True), Z[:, s].T, rcond=None)[0]
        t = (x[j] - x[c]) / step
        out[:, j] = sum(co[q] * factorial(q) / factorial(q - d) * t ** (q - d) for q in range(d, k + 1)) / step**d
    return out


for d in (0, 1, 2):
    T("savgol", f"deriv {d} brute force", lambda d=d: close(R("savgol", D, window=11, polyorder=3, deriv=d).X, sg(X, nu, 11, 3, d), 1e-6, 1e-9))
    both("savgol", deriv=d)
for bad in ({"window": 10}, {"window": 3, "polyorder": 3}, {"window": 301}, {"deriv": 3}):
    T("savgol", f"bad {bad}", lambda bad=bad: coded(lambda: R("savgol", D, **bad), "BLOCK_PARAM_INVALID"))
T("savgol", "uneven axis warns", lambda: "BLOCK_AXIS_NOT_UNIFORM" in warned(lambda: R("savgol", ds(X, np.sort(rng.random(p))), deriv=1))[1])


# --- smooth
def gauss(Z, s):
    r = int(4 * s + 0.5)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / s) ** 2)
    padded = np.pad(Z, ((0, 0), (r, r)), mode="edge")
    return np.array([np.convolve(e, k / k.sum(), "valid") for e in padded])


sw = np.lib.stride_tricks.sliding_window_view(np.pad(X, ((0, 0), (3, 3)), mode="edge"), 7, axis=1)
T("smooth", "gaussian", lambda: close(R("smooth", D, sigma=3.0).X, gauss(X, 3.0)))
T("smooth", "moving_average", lambda: close(R("smooth", D, method="moving_average", window=7).X, sw.mean(-1)))
T("smooth", "median", lambda: close(R("smooth", D, method="median", window=7).X, np.median(sw, -1)))
T("smooth", "even window", lambda: coded(lambda: R("smooth", D, method="median", window=4)))
for me in ("gaussian", "moving_average", "median"):
    both("smooth", method=me)


# --- baseline
def asls(y, lam, pp, iterations):
    n = len(y)
    dd = sparse.diags([1, -2, 1], [0, 1, 2], shape=(n - 2, n))
    wt = np.ones(n)
    z = y
    for _ in range(iterations + 1):
        z = spsolve(sparse.csc_matrix(sparse.diags(wt) + lam * dd.T @ dd), wt * y)
        new = np.where(y > z, pp, 1 - pp)
        if np.array_equal(wt, new):
            break
        wt = new
    return z


def hull(x, y):
    o = np.argsort(x)
    h = []
    for q in zip(x[o], y[o], strict=True):
        while len(h) > 1 and (h[-1][0] - h[-2][0]) * (q[1] - h[-2][1]) <= (h[-1][1] - h[-2][1]) * (q[0] - h[-2][0]):
            h.pop()
        h.append(q)
    return np.interp(x, *zip(*h, strict=True))


T("baseline", "als vs own solver", lambda: close(R("baseline", D, method="als", lam=1e4, p=0.01).X[:3], np.array([x - asls(x, 1e4, 0.01, 50) for x in X[:3]]), 1e-3, 2e-3))
T("baseline", "polynomial", lambda: close(R("baseline", D, method="polynomial", poly_order=3).X, detrend_ref(3), 1e-6, 1e-8))
T("baseline", "linear", lambda: close(R("baseline", D, method="linear").X, X - np.array([np.interp(nu, [400, 4000], [x[-1], x[0]]) for x in X])))
T("baseline", "rubberband", lambda: close(R("baseline", D, method="rubberband").X, np.array([x - hull(nu, x) for x in X]), 1e-7, 1e-9))
T("baseline", "snip leaves a straight line at 0", lambda: close(R("baseline", ds(1 + np.vstack([nu, nu]) / 4000, nu), method="snip").X, np.zeros((2, p)), 1e-6, 1e-6))
for me in ("polynomial", "als", "airpls", "snip", "rubberband", "linear"):
    both("baseline", method=me)
    T("baseline", f"constant {me}", lambda me=me: close(R("baseline", ds(np.full((1, p), 3.0), nu), method=me).X, np.zeros((1, p)), 0, 1e-3))
    T("baseline", f"counts x 1e6 {me}", lambda me=me: close(R("baseline", ds(X * 1e6, nu), method=me).X / 1e6, R("baseline", D, method=me).X, 1e-3, 1e-4))

# --- despike
Z = X.copy()
Z[2, 20] += 5  # off the bands: both methods replace from neighbours
Z[5, 100:102] += 8
for me, kw in {"whitaker_hayes": {}, "coca_lopez": {"prominence": 1.0, "width": 60.0}}.items():
    out = R("despike", ds(Z, nu), method=me, **kw).X
    T("despike", f"{me} removes spikes", lambda out=out: (np.abs(out - X)[[2, 5, 5], [20, 100, 101]].max() < 0.1, str(np.abs(out - X)[[2, 5, 5], [20, 100, 101]])))
    T("despike", f"{me} keeps other rows", lambda out=out: close(out[[0, 1, 3, 4]], X[[0, 1, 3, 4]]))
    T("despike", f"{me} constant row", lambda me=me: close(R("despike", ds(np.ones((1, 9))), method=me).X, np.ones((1, 9))))
both("despike")


# --- pca denoise
def denoise_ref():
    mu = X[:8].mean(0)
    V = np.linalg.svd(X[:8] - mu, full_matrices=False)[2][:3]
    return mu + (X[8:] - mu) @ V.T @ V


T("pca_denoise", "train only", lambda: close(R("pca_denoise", tr, new=te, n_components=3).X, denoise_ref()))
T("pca_denoise", "too many components", lambda: coded(lambda: R("pca_denoise", tr, n_components=8)))

# --- annotations stay aligned in every block; the state goes through save/load in run()
full = ds(P, nu, y=w, classes=list("abcabcabcabc"), groups=[str(i // 2) for i in range(12)], metadata={"w": w}, rows=np.arange(12) * 3)
for b in [q for q in BLOCKS.block_ids() if q.startswith("preprocess.")]:
    extra = {"reference": te} if b.endswith("normalise_reference") else {}

    def annotations(b=b, extra=extra):
        r = run(b, full, inputs=extra)
        same = (r.sample_ids, r.group_ids, r.classes, r.class_column) == (full.sample_ids, full.group_ids, full.classes, full.class_column)
        return same and np.array_equal(r.y, full.y) and np.array_equal(r.row_index, full.row_index) and np.array_equal(r.metadata["w"], w) and len(r.history) == 1

    check("preprocess", b, "rows, y, groups, metadata kept; state save/load", annotations)
done()
