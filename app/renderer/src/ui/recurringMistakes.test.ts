// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/recurringMistakes.test.ts — mistakes that came back more than once, each found
// by reading the source (docs/rules/RECURRING_MISTAKES.md). A new case fails here, not in review.
import { expect, it } from "vitest";

import en from "@/i18n/en/common.json";

const SOURCES = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*"], {
  query: "?raw",
  import: "default",
  eager: true,
});
/** Pages only the developers see. */
const DEV_ONLY = /\/canvas\/glyphs\/ContactSheet\.tsx$/;

function find(pattern: RegExp, except?: RegExp): string[] {
  return Object.entries(SOURCES)
    .filter(([file]) => !DEV_ONLY.test(file) && except?.test(file) !== true)
    .flatMap(([file, source]) =>
      source
        .split("\n")
        .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line) && pattern.test(line))
        .map((line) => `${file}: ${line.trim().slice(0, 90)}`),
    );
}

it("reads the whole source", () => {
  expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
});

it("uses three text sizes: text-xs, text-sm and text-base (UI_GUIDE.md §3)", () => {
  expect(find(/text-\[[0-9.]+(px|rem|em)\]|\btext-(2xs|lg|[2-9]?xl)\b/)).toEqual([]);
});

it("takes every dropdown from ui/Select", () => {
  expect(find(/<select\b/, /\/Select\.tsx$/)).toEqual([]);
});

it("takes every colour from the tokens; only figures, which are also printed, have their own", () => {
  const figures = /\/plots\/|\/viewers\/(ElementActions|capture)\.tsx?$/;
  const named = /-(gray|slate|zinc|neutral|stone|red|amber|green|teal|sky|blue)-\d{2,3}\b/;
  expect(find(/-\[#[0-9a-fA-F]{3,8}\]/)).toEqual([]);
  expect(find(named, figures)).toEqual([]);
  expect(find(/["'`]#[0-9a-fA-F]{6}["'`]/, figures)).toEqual([]);
});

it("cuts no ring of the surface colour round a control", () => {
  expect(
    find(/shadow-\[0_0_0_\d+px_var\(--(surface|bg)\)|\bring-(surface|background|white)\b/),
  ).toEqual([]);
});

it("repeats − and + while they are held down", () => {
  const once = Object.entries(SOURCES)
    .filter(([, source]) => source.includes("<Minus") && !source.includes("useHoldRepeat("))
    .map(([file]) => file);
  expect(once).toEqual([]);
});

it("names an export button by what it does, not by the format chosen above it", () => {
  const texts = (node: unknown, path: string): [string, string][] =>
    typeof node === "string"
      ? [[path, node]]
      : Object.entries(node as object).flatMap(([key, value]) => texts(value, `${path}.${key}`));
  const named = texts(en, "")
    .filter(([, text]) => /^(Save|Export|Download)\b.*\b(as|to) \{\{/.test(text))
    .map(([path, text]) => `${path}: ${text}`);
  expect(named).toEqual([]);
});
