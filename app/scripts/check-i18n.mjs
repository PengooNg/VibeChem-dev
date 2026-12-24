// SPDX-License-Identifier: GPL-3.0-or-later
// app/scripts/check-i18n.mjs — i18n completeness check for the renderer (TASKS.md T4.10, PRD F-80).
//
//   node scripts/check-i18n.mjs        (from app/; `pnpm run check:i18n`)
//
// Fails (exit 1, one line per finding) on:
//   MISSING_KEY   a key present in one language of a namespace but not in all of EN/JA/VI/ZH
//   EMPTY_VALUE   an empty translation
//   PLACEHOLDER   `{{name}}` placeholders that differ between languages
//   UNKNOWN_KEY   a key used in code (`t("a.b")`, `t(`a.${x}`)`, `*Key: "a.b"`) that EN does not define
//   UNUSED_KEY    an EN key nothing in the renderer refers to (engine-supplied prefixes excepted)
//   PARSE_ERROR   a source file with syntax errors (it could not be scanned reliably)
//   LITERAL_TEXT  user-visible text hard-coded in JSX (text nodes and aria-label/title/placeholder/alt)
// A literal that is deliberate (a brand name, a code sample) carries `i18n-ignore` in a comment on
// its line or the line above. Limits: only JSX text and the attributes above are scanned for
// literals, and a key built from a variable is traced by its constant prefix, not its value.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import ts from "typescript";

export const LANGS = ["en", "ja", "vi", "zh"];
const BASE = "en";
// Keys the engine hands the UI by name (block metadata, validation/warning messages, plot
// axis labels and port type names); code never spells them.
const ENGINE_KEY_PREFIXES = ["blocks.", "errors.", "warnings.", "plot.", "ports."];
// Keys reserved for a UI surface whose code has not landed yet.
const RESERVED_KEYS = new Set(["plots.figure.modal_title"]);
// Property names ending in `Key` that are not i18n keys.
const NON_I18N_KEY_PROPS = new Set(["storageKey", "queryKey", "mutationKey", "localeKey"]);
// Param label keys come from the engine (DATA_MODEL §5.1); the UI falls back to the humanised param id.
const ENGINE_PARAM_KEY = /^blocks\..+\.params\./;
// English-only design review tools, not part of the app (their own headers say so).
const DEV_ONLY_SOURCES =
  /renderer\/src\/canvas\/glyphs\/(ContactSheet\.tsx|contact-sheet-main\.tsx|directions\/)/;
const LITERAL_ATTRS = new Set(["aria-label", "title", "placeholder", "alt", "aria-description"]);
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
const TEXT_ALLOWLIST = new Set(["VibeChem", "RMSECV", "EDF"]);
const SKIP_FILE = /\.(test|spec)\.tsx?$|\.d\.ts$/;

/** Flatten nested JSON to `{ "a.b": "text" }`; a non-string leaf is reported by the caller. */
function flatten(node, prefix = "", out = {}) {
  for (const [name, value] of Object.entries(node)) {
    const key = prefix === "" ? name : `${prefix}.${name}`;
    if (value !== null && typeof value === "object" && !Array.isArray(value))
      flatten(value, key, out);
    else out[key] = value;
  }
  return out;
}

/** Read `<i18nDir>/<lang>/<ns>.json` into `{ ns: { lang: { key: text } } }`. */
export function loadCatalogs(i18nDir) {
  const catalogs = {};
  for (const lang of LANGS) {
    const dir = join(i18nDir, lang);
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
      const ns = file.slice(0, -".json".length);
      const flat = flatten(JSON.parse(readFileSync(join(dir, file), "utf8")));
      (catalogs[ns] ??= {})[lang] = flat;
    }
  }
  return catalogs;
}

const placeholders = (text) =>
  [...String(text).matchAll(/\{\{\s*([\w.]+)[\s,}]/g)].map((m) => m[1]).sort();

/** Key sets, empty values and placeholders must agree across EN/JA/VI/ZH in every namespace. */
export function checkCatalogs(catalogs) {
  const findings = [];
  for (const [ns, byLang] of Object.entries(catalogs)) {
    const union = new Set(LANGS.flatMap((lang) => Object.keys(byLang[lang] ?? {})));
    for (const lang of LANGS) {
      const have = byLang[lang];
      if (have === undefined) {
        findings.push({ code: "MISSING_KEY", message: `${ns}: no ${lang} file` });
        continue;
      }
      for (const key of [...union].sort()) {
        const value = have[key];
        if (value === undefined)
          findings.push({ code: "MISSING_KEY", message: `${lang}/${ns}: "${key}" is missing` });
        else if (typeof value !== "string" || value.trim() === "")
          findings.push({
            code: "EMPTY_VALUE",
            message: `${lang}/${ns}: "${key}" is empty or not a string`,
          });
      }
    }
    const en = byLang[BASE] ?? {};
    for (const lang of LANGS.filter((l) => l !== BASE)) {
      for (const [key, value] of Object.entries(byLang[lang] ?? {})) {
        if (key in en && placeholders(value).join() !== placeholders(en[key]).join())
          findings.push({
            code: "PLACEHOLDER",
            message: `${lang}/${ns}: "${key}" uses {{${placeholders(value).join(", ")}}} but en uses {{${placeholders(en[key]).join(", ")}}}`,
          });
      }
    }
  }
  return findings;
}

function sourceFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.tsx?$/.test(name) && !SKIP_FILE.test(name)) out.push(path);
  }
  return out;
}

/** Leaves of `cond ? "a" : "b"` / a plain literal / a template; anything else yields nothing. */
function keyOperands(node) {
  if (ts.isParenthesizedExpression(node)) return keyOperands(node.expression);
  if (ts.isConditionalExpression(node))
    return [...keyOperands(node.whenTrue), ...keyOperands(node.whenFalse)];
  if (ts.isStringLiteralLike(node)) return [{ kind: "key", text: node.text }];
  if (ts.isTemplateExpression(node))
    return node.head.text === "" ? [] : [{ kind: "prefix", text: node.head.text }];
  return [];
}

const isTCall = (callee) =>
  (ts.isIdentifier(callee) && /^t([A-Z]\w*)?$/.test(callee.text)) ||
  (ts.isPropertyAccessExpression(callee) && callee.name.text === "t");

/** Number of syntax errors in a source file (createSourceFile itself never reports them). */
function syntaxErrors(path, text) {
  const out = ts.transpileModule(text, {
    fileName: path,
    reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.Preserve },
  });
  return out.diagnostics?.length ?? 0;
}

/** Collect every string, key reference and hard-coded text of one source file. */
export function scanSource(path, text, root) {
  const rel = relative(root, path).replaceAll("\\", "/");
  const sf = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const lines = text.split(/\r?\n/);
  const result = {
    strings: new Set(),
    prefixes: new Set(),
    keyRefs: [],
    literals: [],
    path: rel,
    parseErrors: syntaxErrors(path, text),
  };
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
  const ignored = (node) => {
    const line = lineOf(node);
    return /i18n-ignore/.test(lines[line] ?? "") || /i18n-ignore/.test(lines[line - 1] ?? "");
  };
  const literal = (node, value) => {
    const trimmed = value.replace(/\s+/g, " ").trim();
    if (!/\p{L}/u.test(trimmed) || TEXT_ALLOWLIST.has(trimmed) || ignored(node)) return;
    result.literals.push({ where: `${rel}:${lineOf(node) + 1}`, text: trimmed });
  };

  const visit = (node) => {
    if (ts.isStringLiteralLike(node)) result.strings.add(node.text);
    if (ts.isTemplateExpression(node) && node.head.text !== "") result.prefixes.add(node.head.text);
    if (ts.isCallExpression(node) && isTCall(node.expression) && node.arguments[0] !== undefined)
      for (const op of keyOperands(node.arguments[0]))
        result.keyRefs.push({ ...op, where: `${rel}:${lineOf(node) + 1}` });
    if (
      ts.isPropertyAssignment(node) &&
      (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
    ) {
      const name = node.name.text;
      if ((/[a-z]Key$/.test(name) || /_key$/.test(name)) && !NON_I18N_KEY_PROPS.has(name))
        for (const op of keyOperands(node.initializer))
          result.keyRefs.push({ ...op, where: `${rel}:${lineOf(node) + 1}` });
    }
    if (ts.isJsxText(node)) literal(node, node.text.replace(/&\w+;|&#\d+;/g, " "));
    if (
      ts.isJsxAttribute(node) &&
      LITERAL_ATTRS.has(node.name.getText(sf)) &&
      node.initializer !== undefined
    ) {
      const init = ts.isJsxExpression(node.initializer)
        ? node.initializer.expression
        : node.initializer;
      if (init !== undefined && ts.isStringLiteralLike(init)) literal(init, init.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return result;
}

const baseKeys = (catalogs) =>
  new Set(Object.values(catalogs).flatMap((byLang) => Object.keys(byLang[BASE] ?? {})));

/** Compare the keys the code refers to with the EN catalog; also list hard-coded text. */
export function checkUsage(catalogs, scans) {
  const findings = [];
  const known = baseKeys(catalogs);
  const strings = new Set(scans.flatMap((s) => [...s.strings]));
  const prefixes = new Set(scans.flatMap((s) => [...s.prefixes]));
  for (const scan of scans) {
    for (const ref of scan.keyRefs) {
      const ok =
        ENGINE_PARAM_KEY.test(ref.text) ||
        (ref.kind === "key"
          ? known.has(ref.text) ||
            [...known].some((k) => k.startsWith(`${ref.text}_`) && PLURAL_SUFFIX.test(k))
          : [...known].some((k) => k.startsWith(ref.text)));
      if (!ok)
        findings.push({
          code: "UNKNOWN_KEY",
          message: `${ref.where}: "${ref.text}${ref.kind === "prefix" ? "…" : ""}" is not in the EN catalog`,
        });
    }
    for (const lit of scan.literals.filter((l) => !DEV_ONLY_SOURCES.test(l.where)))
      findings.push({
        code: "LITERAL_TEXT",
        message: `${lit.where}: hard-coded text "${lit.text}"; use an i18n key or add i18n-ignore`,
      });
  }
  for (const [ns, byLang] of Object.entries(catalogs)) {
    for (const key of Object.keys(byLang[BASE] ?? {})) {
      const base = key.replace(PLURAL_SUFFIX, "");
      const used =
        strings.has(key) ||
        strings.has(base) ||
        [...prefixes].some((p) => key.startsWith(p)) ||
        RESERVED_KEYS.has(key) ||
        ENGINE_KEY_PREFIXES.some((p) => key.startsWith(p));
      if (!used)
        findings.push({
          code: "UNUSED_KEY",
          message: `${BASE}/${ns}: "${key}" is not used by any renderer source`,
        });
    }
  }
  return findings;
}

/** Run every check against `<appDir>/renderer/src` and `main`; returns the findings (empty means pass). */
export function checkI18n(appDir) {
  const src = join(appDir, "renderer", "src");
  const i18nDir = join(src, "i18n");
  const catalogs = loadCatalogs(i18nDir);
  // The Learn family overviews live beside their module (`learn/overviews.i18n.json`) and are
  // merged into the `learn` namespace at runtime; include them in the catalog checks too.
  const overviews = join(src, "learn", "overviews.i18n.json");
  if (existsSync(overviews)) {
    const byLang = JSON.parse(readFileSync(overviews, "utf8"));
    for (const lang of LANGS) {
      if (byLang[lang] === undefined) continue;
      const learn = (catalogs.learn ??= {});
      learn[lang] = { ...(learn[lang] ?? {}), ...flatten(byLang[lang]) };
    }
  }
  const main = join(appDir, "main"); // the native menu uses `app_menu.*` keys
  const scans = [...sourceFiles(src), ...(existsSync(main) ? sourceFiles(main) : [])]
    .filter((f) => !f.startsWith(i18nDir + sep))
    .map((f) => scanSource(f, readFileSync(f, "utf8"), appDir));
  const guard = [];
  if (Object.keys(catalogs).length === 0 || scans.length === 0)
    guard.push({
      code: "MISSING_KEY",
      message: `nothing to check under ${src} (no catalogs or no sources)`,
    });
  for (const scan of scans) {
    if (scan.parseErrors > 0)
      guard.push({
        code: "PARSE_ERROR",
        message: `${scan.path} has ${scan.parseErrors} syntax error(s)`,
      });
  }
  return [...guard, ...checkCatalogs(catalogs), ...checkUsage(catalogs, scans)];
}

if (import.meta.main) {
  const findings = checkI18n(resolve(import.meta.dirname, ".."));
  for (const f of findings) console.error(`${f.code} ${f.message}`);
  console.log(
    findings.length === 0 ? "i18n check: OK" : `i18n check: ${findings.length} finding(s)`,
  );
  process.exit(findings.length === 0 ? 0 : 1);
}
