// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/recurringMistakes.test.ts — mistakes that came back more than once, each found
// by reading the source (docs/rules/RECURRING_MISTAKES.md). A new case fails here, not in review.
import { expect, it } from "vitest";

import en from "@/i18n/en/common.json";
import enLearn from "@/i18n/en/learn.json";
import ja from "@/i18n/ja/common.json";
import vi from "@/i18n/vi/common.json";
import zh from "@/i18n/zh/common.json";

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

it("pads 28 px interactive controls to a 32 px hit area (UI_GUIDE.md §0 C1)", () => {
  // MenuBar top-level names have an explicit 28 px exception in UI_GUIDE.md §0 C1;
  // Select `sm` is an unused size variant; non-interactive layout rows are not buttons.
  const allowed = /\/shell\/MenuBar\.tsx$|\/Select\.tsx$/;
  const sub32Interactive = Object.entries(SOURCES)
    .filter(([file]) => !DEV_ONLY.test(file) && !allowed.test(file))
    .flatMap(([file, source]) =>
      source
        .split("\n")
        .filter(
          (line) =>
            !/^\s*(\/\/|\*|\/\*)/.test(line) &&
            line.includes("cursor-pointer") &&
            /\b(min-h-7|h-7|size-7)\b/.test(line) &&
            !line.includes("after:-inset"),
        )
        .map((line) => `${file}: ${line.trim().slice(0, 90)}`),
    );
  expect(sub32Interactive).toEqual([]);
});

it("names an export button by what it does, not by the format chosen above it", () => {
  const texts = (node: unknown, path: string): [string, string][] =>
    typeof node === "string"
      ? [[path, node]]
      : Object.entries(node as object).flatMap(([key, value]) => texts(value, `${path}.${key}`));
  const named = texts(en, "")
    .filter(
      ([, text]) =>
        /^(Save|Export|Download)\b.*\b(as|to) \{\{/.test(text) ||
        /^(Save|Export|Download)\s+\{\{/.test(text),
    )
    .map(([path, text]) => `en${path}: ${text}`);
  const actionKey = /\.(export|exporting|save|saving|download)$/;
  const locales = [
    ["en", en],
    ["ja", ja],
    ["vi", vi],
    ["zh", zh],
  ] as const;
  for (const [loc, bundle] of locales) {
    for (const [path, text] of texts(bundle, "")) {
      if (actionKey.test(path) && text.includes("{{")) {
        named.push(`${loc}${path}: ${text}`);
      }
    }
  }
  expect(named).toEqual([]);
});

it("uses American English spelling in EN user-facing copy", () => {
  const uk =
    /\b(normalis(?:e|ed|es|ing|ation)|centr(?:e|es|ed|ing)|colour\w*|neighbour\w*|favour\w*|grey(?:s|ed|ing|ish)?|modelling|modelled|labelling|labelled|regularis(?:e|ed|es|ing|ation)|recognis(?:e|ed|es|ing)|optimis(?:e|ed|es|ing|ation)|standardis(?:e|ed|es|ing|ation)|visualis(?:e|ed|es|ing|ation)|behaviour\w*|organis(?:e|ed|es|ing|ation)|minimis(?:e|ed|es|ing)|maximis(?:e|ed|es|ing))\b/i;
  const walk = (node: unknown, path: string): string[] => {
    if (typeof node === "string") return uk.test(node) ? [`${path}: ${node.slice(0, 90)}`] : [];
    if (typeof node !== "object" || node === null) return [];
    return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
      k === "refs" ? [] : walk(v, `${path}.${k}`),
    );
  };
  expect([...walk(en, "common"), ...walk(enLearn, "learn")]).toEqual([]);
});

it("avoids vague AI-slop phrasing in EN UI messages", () => {
  const slop = /\b(ways to try|have a scale each|exact text to be shared)\b/i;
  const walk = (node: unknown, path: string): string[] => {
    if (typeof node === "string") return slop.test(node) ? [`${path}: ${node}`] : [];
    if (typeof node !== "object" || node === null) return [];
    return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
      walk(v, `${path}.${k}`),
    );
  };
  expect(walk(en, "common")).toEqual([]);
});
