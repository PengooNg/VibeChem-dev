// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/translations.ts — "Load a translation file" (plan_phase7.md §11.2): corrections from a
// CSV or JSON file, kept in `userData/translation-override.json` so they stay after a restart.
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";

const LOCALES: readonly string[] = ["en", "ja", "vi", "zh"];
const MAX_BYTES = 10 * 1024 * 1024;
/** Columns of `docs/i18n/translations.csv` that hold no translation. */
const NOT_TEXT = ["key", "place", "status", "note"];
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);

interface Tree {
  [key: string]: string | Tree;
}

export interface TranslationOverride {
  fileName: string;
  /** The language the texts are shown in. */
  language: string;
  keyCount: number;
  bundle: { common?: Tree; learn?: Tree };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** RFC 4180: quoted cells may hold commas, line breaks and doubled quotes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === "," || char === "\n") {
      row.push(cell);
      cell = "";
      if (char === "\n") {
        rows.push(row);
        row = [];
      }
    } else cell += char;
  }
  if (quoted) throw new Error("translation file: a quoted cell is not closed");
  if (cell !== "" || row.length > 0) rows.push([...row, cell]);
  return rows;
}

/** The `key` column and one column of text; `language` picks it when the file has several. */
function csvEntries(
  text: string,
  language: string,
): { language: string; entries: [string, string][] } {
  const [first = [], ...rows] = parseCsv(text.replace(/\r\n?/g, "\n"));
  const header = first.map((name) => name.trim().toLowerCase());
  const key = header.indexOf("key");
  if (key < 0) throw new Error("translation file: no key column");
  let value = header.indexOf("translation");
  if (value < 0) value = header.indexOf(language);
  if (value < 0) {
    value = header.findLastIndex(
      (name, at) => !NOT_TEXT.includes(name) && rows.some((row) => (row[at] ?? "").trim() !== ""),
    );
  }
  if (value < 0) throw new Error("translation file: no column with texts");
  const column = header[value] ?? "";
  return {
    language: LOCALES.includes(column) ? column : language,
    entries: rows.map((row) => [(row[key] ?? "").trim(), row[value] ?? ""]),
  };
}

/** `{a: {b: "x"}}` as `[["a.b", "x"]]`. */
function flatten(node: unknown, prefix = ""): [string, string][] {
  if (!isObject(node)) throw new Error("translation file: not an object of texts");
  return Object.entries(node).flatMap(([name, value]) => {
    const key = `${prefix}${name}`;
    if (typeof value === "string") return [[key, value] as [string, string]];
    return flatten(value, `${key}.`);
  });
}

/** `{common?, learn?}`, or one map of keys in which `learn.` marks the Learn texts. */
function jsonEntries(data: unknown): [string, string][] {
  if (
    isObject(data) &&
    Object.entries(data).every(
      ([name, value]) => (name === "common" || name === "learn") && isObject(value),
    )
  ) {
    return [...flatten(data["common"] ?? {}), ...flatten(data["learn"] ?? {}, "learn.")];
  }
  return flatten(data);
}

/** A key below a text ("settings.language.x") stays one dotted name, as in `scripts/i18n_csv.py`. */
function insert(root: Tree, parts: string[], value: string): void {
  let node = root;
  for (const [at, part] of parts.slice(0, -1).entries()) {
    const child = Object.hasOwn(node, part) ? node[part] : (node[part] = {});
    if (typeof child !== "object") {
      node[parts.slice(at).join(".")] = value;
      return;
    }
    node = child;
  }
  node[parts.at(-1) ?? ""] = value;
}

/** The i18next namespaces of the texts. Blank texts are left out: the app's own text stays. */
function build(
  fileName: string,
  language: string,
  entries: [string, string][],
): TranslationOverride {
  const texts = new Map(entries.filter(([, value]) => value.trim() !== ""));
  if (texts.size === 0) throw new Error("translation file: no texts");
  const bundle: TranslationOverride["bundle"] = {};
  // Sorted, so that a text is in place before the keys below it.
  for (const key of [...texts.keys()].sort()) {
    const parts = key.split(".");
    const ns = parts[0] === "learn" && parts.length > 1 ? "learn" : "common";
    if (ns === "learn") parts.shift();
    if (parts.some((part) => part === "" || RESERVED.has(part))) {
      throw new Error(`translation file: bad key "${key}"`);
    }
    insert((bundle[ns] ??= {}), parts, texts.get(key) ?? "");
  }
  return { fileName, language, keyCount: texts.size, bundle };
}

/** The text of a `.csv` or `.json` translation file. Throws when it is not usable. */
export function parseTranslationFile(
  text: string,
  fileName: string,
  language: string,
): TranslationOverride {
  if (fileName.toLowerCase().endsWith(".json")) {
    return build(fileName, language, jsonEntries(JSON.parse(text)));
  }
  const csv = csvEntries(text, language);
  return build(fileName, csv.language, csv.entries);
}

export function createTranslationsStore(file: string) {
  return {
    /**
     * Loads the file `pick` chooses and keeps it; null when the dialog is cancelled.
     * `language` is the one on screen. Throws when the file is not usable.
     */
    async pickAndLoad(
      pick: () => Promise<string | null>,
      language: unknown,
    ): Promise<TranslationOverride | null> {
      const path = await pick();
      if (path === null) return null;
      if (statSync(path).size > MAX_BYTES) throw new Error("translation file: too large");
      // Fatal: another encoding is refused, not shown as broken characters. Drops the BOM.
      const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
      const loaded = parseTranslationFile(
        text,
        basename(path),
        LOCALES.includes(language as string) ? (language as string) : "en",
      );
      const { fileName, bundle } = loaded;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify({ fileName, language: loaded.language, bundle }));
      renameSync(`${file}.tmp`, file);
      return loaded;
    },
    /** The kept override, or null when there is none or it cannot be used. Never throws. */
    get(): TranslationOverride | null {
      try {
        const saved: unknown = JSON.parse(readFileSync(file, "utf8"));
        if (!isObject(saved) || typeof saved["fileName"] !== "string") {
          throw new Error("not a kept translation");
        }
        const language = saved["language"];
        if (!LOCALES.includes(language as string)) throw new Error("unknown language");
        return build(saved["fileName"], language as string, jsonEntries(saved["bundle"]));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          console.warn("[translations] kept file not usable", error);
        }
        return null;
      }
    },
    clear(): void {
      rmSync(file, { force: true });
    },
  };
}
