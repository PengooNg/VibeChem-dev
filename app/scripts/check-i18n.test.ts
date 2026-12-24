// SPDX-License-Identifier: GPL-3.0-or-later
// app/scripts/check-i18n.test.ts — the i18n completeness check passes on the real tree and fails on
// each kind of defect (TASKS.md T4.10). Fixture apps are built in a temp directory.
// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { checkI18n, type FindingCode } from "./check-i18n.mjs";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Write `files` (path relative to `renderer/src`) into a fresh fake app and return its root. */
function fakeApp(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "i18n-check-"));
  dirs.push(root);
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, "renderer", "src", name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
}

const catalog = (en: object, ja: object = en, vi: object = en): Record<string, string> => ({
  "i18n/en/common.json": JSON.stringify(en),
  "i18n/ja/common.json": JSON.stringify(ja),
  "i18n/vi/common.json": JSON.stringify(vi),
  "i18n/zh/common.json": JSON.stringify(en),
});

const codes = (root: string): FindingCode[] => checkI18n(root).map((f) => f.code);

describe("i18n completeness check", () => {
  it("passes on the real renderer tree", () => {
    const appDir = resolve(import.meta.dirname, "..");
    expect(checkI18n(appDir)).toEqual([]);
  }, 30_000); // reads the whole tree: over the 5 s default on a loaded machine

  it("passes a consistent fake app", () => {
    const root = fakeApp({
      ...catalog({
        hello: "Hello {{name}}",
        count_one: "1",
        count_other: "{{n}}",
        dyn: { a: "A" },
      }),
      "App.tsx": `export const A = () => <p>{t("hello")}{t("count", { count: 1 })}{t(\`dyn.\${x}\`)}</p>;`,
    });
    expect(checkI18n(root)).toEqual([]);
  });

  it("fails on a key missing in JA or VI", () => {
    const root = fakeApp({
      ...catalog({ a: "A", b: "B" }, { a: "A" }, { a: "A", b: "B" }),
      "App.tsx": `t("a"); t("b");`,
    });
    const found = checkI18n(root);
    expect(found.map((f) => f.code)).toEqual(["MISSING_KEY"]);
    expect(found[0]?.message).toContain('ja/common: "b"');
  });

  it("fails on an empty translation and on changed placeholders", () => {
    const root = fakeApp({
      ...catalog({ a: "A {{x}}", b: "B" }, { a: "A {{y}}", b: " " }),
      "App.tsx": `t("a"); t("b");`,
    });
    expect(codes(root).sort()).toEqual(["EMPTY_VALUE", "PLACEHOLDER"]);
  });

  it("fails on a key used in code but not defined, literal or dynamic", () => {
    const root = fakeApp({
      ...catalog({ a: "A" }),
      "App.tsx": `t("a"); t("nope"); t(\`ghost.\${x}\`); const o = { titleKey: "also.nope" };`,
    });
    expect(codes(root)).toEqual(["UNKNOWN_KEY", "UNKNOWN_KEY", "UNKNOWN_KEY"]);
  });

  it("ignores calls that only look like t(...)", () => {
    const root = fakeApp({
      ...catalog({ a: "A" }),
      "App.tsx": `t("a"); token("--border"); const s = { storageKey: "x.y" };`,
    });
    expect(checkI18n(root)).toEqual([]);
  });

  it("fails on an EN key nothing uses, except engine-supplied prefixes", () => {
    const root = fakeApp({
      ...catalog({ a: "A", unused: "U", blocks: { x: { title: "X" } } }),
      "App.tsx": `t("a");`,
    });
    const found = checkI18n(root);
    expect(found.map((f) => f.code)).toEqual(["UNUSED_KEY"]);
    expect(found[0]?.message).toContain('"unused"');
  });

  it("fails on literal JSX text and attributes, not on i18n-ignore, brand or symbols", () => {
    const root = fakeApp({
      ...catalog({ a: "A" }),
      "App.tsx": [
        `export const A = () => (`,
        `  <div aria-label="Close panel" title={t("a")}>`,
        `    Save the file`,
        `    <span>VibeChem</span><span>×</span><span>{" "}</span>`,
        `    {/* i18n-ignore */}`,
        `    <code>fixed text</code>`,
        `    <input placeholder="Search" />`,
        `  </div>`,
        `);`,
      ].join("\n"),
    });
    const found = checkI18n(root);
    expect(found.map((f) => f.code)).toEqual(["LITERAL_TEXT", "LITERAL_TEXT", "LITERAL_TEXT"]);
    expect(found.map((f) => f.message).join("\n")).toMatch(
      /Close panel[\s\S]*Save the file[\s\S]*Search/,
    );
  });

  it("does not scan tests or the dev-only design sheets for literals", () => {
    const root = fakeApp({
      ...catalog({ a: "A" }),
      "App.tsx": `t("a");`,
      "App.test.tsx": `export const T = () => <p>Plain words</p>;`,
      "canvas/glyphs/ContactSheet.tsx": `export const C = () => <p>Design sheet words</p>;`,
    });
    expect(checkI18n(root)).toEqual([]);
  });

  it("fails when there is nothing to check or a source does not parse", () => {
    expect(codes(fakeApp({ "App.tsx": "export {};" }))).toEqual(["MISSING_KEY"]);
    const broken = fakeApp({ ...catalog({ a: "A" }), "App.tsx": `t("a"); const = ;` });
    expect(codes(broken)).toContain("PARSE_ERROR");
  });
});
