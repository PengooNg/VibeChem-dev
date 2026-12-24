"""Pass 2: how often Compare models calls one of two equally good models "clearly better" (p < 0.10)."""

import warnings

import numpy as np
from common import check, done, params
from vibechem_core.blocks.validate.compare import ModelComparison
from vibechem_core.data import Results

warnings.simplefilter("ignore")
rng = np.random.default_rng(3)
P = params("validate.compare", n_perm=199)


def rate(replicates, n=20, rounds=400):
    hits = 0
    for _ in range(rounds):
        out = []
        for _model in range(2):
            # one error per physical sample; its replicate spectra get nearly the same one
            e = np.repeat(rng.normal(size=n), replicates) + rng.normal(0, 0.1, n * replicates)
            m = len(e)
            t = {"row_index": np.arange(m), "sample_id": np.array([f"s{i}" for i in range(m)]), "fold": np.zeros(m, int), "repeat": np.zeros(m, int), "y_true_y": np.zeros(m), "y_pred_y": e}
            out.append(Results(kind="cv", metrics={"rmsecv": float(np.sqrt((e**2).mean()))}, y_unit="", predictions=t))
        # the engine names the replicate of each row, as in runners/__init__.py
        units = {f"s{i}": f"g{i // replicates}" for i in range(n * replicates)}
        r = ModelComparison().apply(results=out, params=P, rng=rng, units=[units, units])
        hits += r["table"]["voet_p_value"][0] < 0.10
    return hits / rounds


check("validate", "validate.compare", "equal models, one spectrum per sample: about 10 % below p = 0.10", lambda: ((q := rate(1)) < 0.15, f"{q:.0%}"))
check("validate", "validate.compare", "equal models, 3 replicate spectra per sample: still about 10 %", lambda: ((q := rate(3)) < 0.15, f"{q:.0%} are called clearly different"))
done()
