"""Write reports/fable_coverage.csv from the check logs in .cache/fable/*.jsonl.

One row per function. The newest result of each check counts. A function is PASS when every
check passed, FAIL when one failed (with its finding), NOT CHECKED when nothing ran.
UI actions that only the repo's own end-to-end suite exercises name the spec that did.
"""

import csv
import json
from collections import defaultdict

from vibechem_core.blocks import default_registry

import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
FIND = {}  # (function, text in the check name) -> finding ids
for line in (ROOT / "reports/fable_scripts/finding_map.tsv").read_text(encoding="utf-8").splitlines():
    if line.strip() and not line.startswith("#"):
        func, kind, ids = line.split("\t")
        FIND[func, kind] = ids

# A script leaves either <name>.jsonl or, run in parts, <name>.<n>.jsonl: the newer set counts.
sets = defaultdict(lambda: {"whole": [], "parts": []})
for f in (ROOT / ".cache/fable").glob("*.jsonl"):
    name, _, part = f.stem.partition(".")
    if name not in ("ui_probe", "peek", "ui_look"):
        sets[name]["parts" if part else "whole"].append(f)
age = lambda files: max((q.stat().st_mtime for q in files), default=0)
logs = [f for v in sets.values() for f in max(v.values(), key=age)]
latest = {}
for f in sorted(logs, key=lambda q: q.stat().st_mtime):
    for line in f.read_text(encoding="utf-8").splitlines():
        r = json.loads(line)
        r["script"] = f.name.split(".")[0]
        latest[r["function"], r["kind"]] = r
rows = defaultdict(list)
for (func, _), r in latest.items():
    rows[r["area"], func].append(r)

out = []
for (area, func), rs in rows.items():
    bad = [r for r in rs if not r["ok"]]
    ids = sorted({i for r in bad for (f, k), v in FIND.items() if f == func and k in r["kind"] for i in v.split(",")})
    unmapped = [r["kind"] for r in bad if not any(f == func and k in r["kind"] for (f, k) in FIND)]
    if unmapped:
        print("no finding for", func, unmapped)
    scripts = sorted({r["script"] for r in rs})
    how = f"{', '.join(scripts)}: {'; '.join(r['kind'] for r in rs)}"
    out.append([area, func, how[:900], "FAIL" if bad else "PASS", " ".join(ids)])

# UI actions covered by the end-to-end suite that ran in this audit, and those nobody ran
have = {o[1] for o in out}
for line in (ROOT / "reports/fable_scripts/ui_inventory.tsv").read_text(encoding="utf-8").splitlines():
    if not line.strip() or line.startswith("#"):
        continue
    func, spec = line.split("\t")
    if func not in have:
        out.append(["app", func, f"e2e {spec}" if spec != "-" else "", "PASS" if spec != "-" else "NOT CHECKED", ""])
blocks = {o[1] for o in out}
for b in default_registry().block_ids():
    if b not in blocks:
        out.append([b.split(".")[0], b, "", "NOT CHECKED", ""])
order = ["io", "data", "preprocess", "explore", "stats", "split", "select", "model", "validate", "plot", "engine", "api", "app", "text", "workflow", "security", "speed"]
out.sort(key=lambda o: (order.index(o[0]) if o[0] in order else 99, o[1]))
with (ROOT / "reports/fable_coverage.csv").open("w", encoding="utf-8", newline="") as f:
    w = csv.writer(f)
    w.writerow(["area", "function", "checked how", "result", "finding IDs"])
    w.writerows(out)
tally = defaultdict(lambda: defaultdict(int))
for o in out:
    tally[o[0]][o[3]] += 1
for a in order:
    if a in tally:
        print(f"{a:11} {dict(tally[a])}")
print(len(out), "functions")
