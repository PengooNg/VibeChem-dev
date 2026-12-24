"""Print the outputs of the explore and stats blocks on one small dataset."""

import warnings

import numpy as np
from common import BLOCKS, ds, rng, run

warnings.simplefilter("ignore")
n = 24
X = rng.random((n, 12)) + np.arange(n)[:, None] * 0.1
d = ds(X, np.linspace(1000, 2100, 12), y=rng.random((n, 2)) + 1, classes=list("aabbccdd" * 3)[:n],
       groups=[str(i // 3) for i in range(n)], metadata={"m": rng.random(n), "f": np.array(list("xy" * 12))})


def show(o, name=""):
    if isinstance(o, dict):
        for k, v in o.items():
            a = np.asarray(v)
            print("   ", name, k, a.dtype, a.shape, a.ravel()[:3])
    elif isinstance(o, tuple):
        for i, q in enumerate(o):
            show(q, f"out{i}")
    elif hasattr(o, "columns"):
        show(dict(o.columns), name)
    else:
        print("   ", name, type(o).__name__, str({f: getattr(o, f) for f in getattr(o, "__dataclass_fields__", {}) if f not in ("X", "sample_ids")})[:900])


for b in BLOCKS.block_ids():
    if b.startswith(("explore.", "stats.")):
        print("==", b)
        try:
            show(run(b, d))
        except Exception as e:  # noqa: BLE001
            print("   ERR", type(e).__name__, e, getattr(e, "params", ""))
