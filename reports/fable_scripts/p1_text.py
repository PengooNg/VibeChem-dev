"""Pass 1, area 9: translations and Learn pages against the live registry and error codes."""

import json
import re

from common import BLOCKS, ROOT, check, done

I18N = ROOT / "app/renderer/src/i18n"
SRC = ROOT / "app/renderer/src"
LANGS = ("en", "ja", "vi", "zh")


def flat(o, pre=""):
    out = {}
    for k, v in o.items():
        q = f"{pre}.{k}" if pre else k
        out |= flat(v, q) if isinstance(v, dict) else {q: v}
    return out


T = {lng: {f.stem: flat(json.loads(f.read_text(encoding="utf-8"))) for f in (I18N / lng).glob("*.json")} for lng in LANGS}
# the family overviews have a file of their own, by language
for lng, texts in json.loads((SRC / "learn/overviews.i18n.json").read_text(encoding="utf-8")).items():
    T[lng]["learn"] = flat({"overviews": texts.get("overviews", texts)}) | T[lng]["learn"]
VAR = re.compile(r"\{\{\s*-?\s*(\w+)")


def X(func, kind, f):
    check("text", func, kind, f)


for lng in LANGS[1:]:
    for ns, en in T["en"].items():
        got = T[lng].get(ns, {})
        plural = lambda k: re.sub(r"_(one|other|zero|few|many|two)$", "", k)
        X(f"{lng} {ns}", "every English key exists", lambda en=en, got=got: (not (m := sorted({plural(k) for k in en} - {plural(k) for k in got})), f"{len(m)} missing: {m[:8]}"))
        X(f"{lng} {ns}", "no key that English lacks", lambda en=en, got=got: (not (m := sorted({plural(k) for k in got} - {plural(k) for k in en})), f"{len(m)} extra: {m[:8]}"))
        X(f"{lng} {ns}", "same placeholders", lambda en=en, got=got: (not (m := [k for k in en if k in got and set(VAR.findall(str(en[k]))) != set(VAR.findall(str(got[k])))]), f"{len(m)}: {m[:6]}"))
        X(f"{lng} {ns}", "no empty text", lambda got=got: (not (m := [k for k, v in got.items() if not str(v).strip()]), f"{m[:6]}"))
        # lists of option codes, number ranges and key names are the same in every language
        long_en = lambda k, en=en: len(str(en[k]).split()) >= 4 and not k.endswith(("_range", ".keys")) and not k.startswith("refs.") and not re.search(r"[\\$]|https?:|\{\{.*\{\{", str(en[k]))
        X(f"{lng} {ns}", "sentences are translated", lambda en=en, got=got, long_en=long_en: (len(m := [k for k in en if k in got and got[k] == en[k] and long_en(k)]) == 0, f"{len(m)} still English: {m[:8]}"))

# every parameter, option and title of every block has a text in every language
KEYS = {lng: {k for ns in T[lng].values() for k in ns} for lng in LANGS}


def need(lng, keys):
    miss = [k for k in keys if k not in KEYS[lng]]
    return not miss, f"{len(miss)} of {len(keys)}: {miss[:8]}"


def block_keys(sort):
    out = []
    for b in BLOCKS:
        m = b.metadata()
        if sort == "titles":
            out += [m.title_key, m.tooltip_key, m.search_key]
            continue
        for name, s in m.params:
            d = s.to_dict(name, m.block_id)
            if sort == "params":
                out += [d["label_key"]]  # tips are RISKS.md R99 (b)
            elif s.choices:
                out += [f"blocks.{m.block_id}.params.{name}.options.{c}" for c in s.choices if isinstance(c, str)]
    return sorted(set(out))


shape = next((k for k in sorted(KEYS["en"]) if ".options." in k), "")
print("option key looks like:", shape, "| param key:", next((k for k in sorted(KEYS["en"]) if "savgol" in k and "window" in k), ""), "| wanted:", block_keys("params")[:2])
for lng in LANGS:
    for sort in ("titles", "params"):
        X(f"{lng} block {sort}", "a text for each", lambda lng=lng, sort=sort: need(lng, block_keys(sort)))

# error codes the engine can raise
codes = set()
for p in ("packages/core/src", "packages/engine/src"):
    for f in (ROOT / p).rglob("*.py"):
        codes |= set(re.findall(r"^([A-Z][A-Z0-9_]+)(?::[^=]*)?\s*=\s*\"\1\"", f.read_text(encoding="utf-8"), re.M))
from vibechem_core.errors import message_key  # noqa: E402

for lng in LANGS:
    X(f"{lng} error codes", f"a text for each of {len(codes)} engine codes", lambda lng=lng: need(lng, sorted(message_key(c) for c in codes if message_key(c).replace("errors.", "warnings.", 1) not in KEYS[lng] and f"import.warnings.{c}" not in KEYS[lng])))

# Learn pages: one per block, and every parameter it documents exists with that name
content = {f.stem: f.read_text(encoding="utf-8") for f in (SRC / "learn/content").glob("*.ts") if not f.name.endswith(".test.ts")}
X("Learn pages", "one per block", lambda: (not (m := [b for b in BLOCKS.block_ids() if b not in content]), f"missing {m}"))
for b in BLOCKS.block_ids():
    names = {n for n, _ in BLOCKS.meta(b).params}

    def page(b=b, names=names):
        t = content.get(b)
        if t is None:
            return False, "no page"
        for other in re.findall(r"^import \w+ from \"\./([\w.]+)\"", t, re.M):  # a page may reuse another page's rows
            t += content.get(other, "")
        doc = set(re.findall(r"param(?:Id|_id)?:\s*\"(\w+)\"", t)) | set(re.findall(r"nameKey:\s*\"[^\"]*params\.(\w+)", t))
        extra, lack = doc - names, names - doc
        style = {"title", "font", "font_size", "palette", "legend_position", "legend_size", "x_title", "y_title", "title_distance", "subplot_titles", "selected_rows"}
        return not extra and not (lack - style if doc else set()), f"documents unknown {sorted(extra)}; leaves out {sorted(lack - style)}"

    check("text", f"Learn {b}", "parameters match the block", page)

    def defaults(b=b):
        t = content.get(b) or ""
        specs = dict(BLOCKS.meta(b).params)
        bad = []
        for pid, text in re.findall(r'paramId: "(\w+)",.*?defaultText: "([^"]*)"', t, re.S):
            if pid not in specs:
                continue
            v = specs[pid].default
            shown = text.strip().strip('"')
            ok = shown.lower() == str(v).lower()
            try:
                ok = ok or abs(float(shown.replace("−", "-")) - float(v)) < 1e-12
            except (TypeError, ValueError):
                pass
            if not ok and isinstance(v, (int, float, bool)):
                bad.append(f"{pid}: page {text!r}, block {v!r}")
        return not bad, "; ".join(bad)

    check("text", f"Learn {b}", "default values match the block", defaults)
done()
