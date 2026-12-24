// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/registry.test.ts — unit tests for the lazy Learn content registry and
// completeness check (EN/JA/VI key parity, references, KaTeX validity, empty animation/demo slots).
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

import katex from "katex";
import { afterEach, describe, expect, it, vi } from "vitest";

import i18next from "@/i18n";
import enLearn from "@/i18n/en/learn.json";
import jaLearn from "@/i18n/ja/learn.json";
import viLearn from "@/i18n/vi/learn.json";
import zhLearn from "@/i18n/zh/learn.json";

import {
  clearLearnCache,
  ensureLearnI18n,
  hasLearnContent,
  listLearnBlockIds,
  loadLearnContent,
  registerLearnContent,
} from "./registry";
import { OVERVIEWS, overviewKeys } from "./overviews";
import overviewText from "./overviews.i18n.json";
import type { LearnContent } from "./types";

interface CoreBlock {
  readonly refs: readonly string[];
  readonly params: readonly string[];
}

let cachedCoreBlocks: Readonly<Record<string, CoreBlock>> | null = null;

function loadCoreBlocks(): Readonly<Record<string, CoreBlock>> {
  if (cachedCoreBlocks !== null) return cachedCoreBlocks;
  const repoRoot = resolve(import.meta.dirname, "../../../..");
  const script = [
    "import json",
    "from vibechem_core.blocks import default_registry",
    "r = default_registry()",
    "out = {m.block_id: {'refs': m.references, 'params': [n for n, _ in m.params]} for m in r.metadata()}",
    "print(json.dumps(out))",
  ].join("\n");
  const raw = execFileSync("uv", ["run", "python", "-c", script], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  cachedCoreBlocks = JSON.parse(raw) as Record<string, CoreBlock>;
  return cachedCoreBlocks;
}

const SAMPLE: LearnContent = {
  blockId: "test.block",
  intro: {
    summaryKey: "blocks.preprocess.snv.summary",
    overviewKey: "blocks.preprocess.snv.overview",
    popoverUseKey: "blocks.preprocess.snv.popover_use",
  },
  math: [],
  params: [],
  limits: [],
  refs: [],
};

function collectLeafKeys(obj: unknown, prefix = ""): string[] {
  if (typeof obj !== "object" || obj === null) return [prefix];
  return Object.entries(obj as Record<string, unknown>)
    .flatMap(([k, v]) => collectLeafKeys(v, prefix === "" ? k : `${prefix}.${k}`))
    .sort();
}

function collectLearnKeys(content: LearnContent): string[] {
  return [
    content.intro.summaryKey,
    content.intro.overviewKey,
    content.intro.popoverUseKey,
    ...content.math.flatMap((m) => m.symbols.map((s) => s.meaningKey)),
    ...content.params.flatMap((p) =>
      [p.rangeKey, p.unitKey, p.effectKey].filter((k): k is string => k !== undefined),
    ),
    ...content.limits,
    ...content.refs.map((r) => `refs.${r}`),
  ];
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
  clearLearnCache();
});

describe("learn registry", () => {
  it("registers every block in vibechem_core and returns null for unknown ones", async () => {
    const coreBlocks = loadCoreBlocks();
    const expectedIds = Object.keys(coreBlocks);
    expect(expectedIds.length).toBeGreaterThanOrEqual(72);

    const registered = listLearnBlockIds();
    for (const blockId of expectedIds) {
      expect(hasLearnContent(blockId), `missing Learn content for ${blockId}`).toBe(true);
      expect(registered).toContain(blockId);
    }
    expect(hasLearnContent("unknown.block")).toBe(false);
    expect(await loadLearnContent("unknown.block")).toBeNull();
  }, 30_000); // spawns `uv run python`: over the 5 s default on a loaded machine

  it("explains exactly the parameters each block has", async () => {
    const expected: Record<string, string[]> = {};
    const explained: Record<string, string[]> = {};
    for (const [blockId, { params }] of Object.entries(loadCoreBlocks())) {
      // The short page of a plot block explains none on purpose (content/plot.common.ts).
      expected[blockId] = blockId.startsWith("plot.") ? [] : [...params].sort();
      const page = await loadLearnContent(blockId);
      explained[blockId] = (page?.params ?? []).map(({ paramId }) => paramId).sort();
    }
    expect(explained).toEqual(expected);
  }, 30_000);

  it("loads a block's module lazily and caches the promise", async () => {
    const loader = vi.fn(() => Promise.resolve({ default: SAMPLE }));
    cleanups.push(registerLearnContent("test.block", loader));

    expect(hasLearnContent("test.block")).toBe(true);
    expect(loader).not.toHaveBeenCalled();

    const first = await loadLearnContent("test.block");
    const second = await loadLearnContent("test.block");
    expect(first).toEqual(SAMPLE);
    expect(second).toBe(first);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("has every family overview text in EN/JA/VI and links only to real pages", async () => {
    const enKeys = collectLeafKeys(overviewText.en);
    expect(collectLeafKeys(overviewText.ja)).toEqual(enKeys);
    expect(collectLeafKeys(overviewText.vi)).toEqual(enKeys);
    await ensureLearnI18n();
    for (const overview of OVERVIEWS) {
      for (const { blockId } of overview.options) {
        if (blockId !== undefined) expect(hasLearnContent(blockId), blockId).toBe(true);
      }
      for (const lng of ["en", "ja", "vi"] as const) {
        for (const key of overviewKeys(overview)) {
          const text = i18next.t(key, { ns: "learn", lng, defaultValue: "" });
          expect(text.trim().length, `missing ${lng}:${key}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it("validates refs, KaTeX formulas, empty slots, and EN/JA/VI completeness for all core blocks", async () => {
    const enKeys = collectLeafKeys(enLearn);
    expect(collectLeafKeys(jaLearn)).toEqual(enKeys);
    expect(collectLeafKeys(viLearn)).toEqual(enKeys);
    expect(collectLeafKeys(zhLearn)).toEqual(expect.arrayContaining(enKeys)); // plus the overviews

    const allBlocks = loadCoreBlocks();

    for (const [blockId, { refs: expectedRefs }] of Object.entries(allBlocks)) {
      const content = await loadLearnContent(blockId);
      expect(content, `null Learn content for ${blockId}`).not.toBeNull();
      const loaded = content as LearnContent;
      expect(loaded.blockId).toBe(blockId);
      expect(loaded.animation).toBeUndefined();
      expect(loaded.demo).toBeUndefined();
      expect(loaded.limits.length, `missing limits for ${blockId}`).toBeGreaterThanOrEqual(2);
      expect(loaded.refs, `mismatched refs for ${blockId}`).toEqual(expectedRefs);

      for (const item of loaded.math) {
        expect(() =>
          katex.renderToString(item.tex, {
            displayMode: item.display ?? true,
            throwOnError: true,
            strict: "ignore",
          }),
        ).not.toThrow();
        for (const sym of item.symbols) {
          expect(() =>
            katex.renderToString(sym.symbol, {
              displayMode: false,
              throwOnError: true,
              strict: "ignore",
            }),
          ).not.toThrow();
        }
      }

      for (const locale of ["en", "ja", "vi"] as const) {
        expect(i18next.hasResourceBundle(locale, "learn")).toBe(true);
        for (const key of collectLearnKeys(loaded)) {
          const text = i18next.t(key, { ns: "learn", lng: locale, defaultValue: "" });
          expect(text.trim().length, `missing ${locale}:${key}`).toBeGreaterThan(0);
        }
      }
    }
  }, 30_000);
});
