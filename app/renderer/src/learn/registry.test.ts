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

import {
  clearLearnCache,
  hasLearnContent,
  listLearnBlockIds,
  loadLearnContent,
  registerLearnContent,
} from "./registry";
import type { LearnContent } from "./types";

const COVERED_CLASSES = ["data", "preprocess", "explore"] as const;

const EXTRA_PILOT_BLOCKS: Readonly<Record<string, readonly string[]>> = {
  "model.pls": [
    "wold1984collinearity",
    "geladi1986pls",
    "hoskuldsson1988",
    "wold2001pls",
    "mevik2007pls",
    "dejong1993simpls",
    "wold1993vip",
    "pedregosa2011sklearn",
  ],
};

function loadCoreBlocksByClass(
  classes: readonly string[],
): Readonly<Record<string, readonly string[]>> {
  const repoRoot = resolve(import.meta.dirname, "../../../..");
  const script = [
    "import json, sys",
    "from vibechem_core.blocks import default_registry",
    "wanted = set(sys.argv[1:])",
    "r = default_registry()",
    "out = {m.block_id: list(m.references) for m in r.metadata() if m.block_class in wanted}",
    "print(json.dumps(out))",
  ].join("; ");
  const raw = execFileSync("uv", ["run", "python", "-c", script, ...classes], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  return JSON.parse(raw) as Record<string, string[]>;
}

const SAMPLE: LearnContent = {
  blockId: "test.block",
  intro: {
    summaryKey: "blocks.preprocess.snv.summary",
    overviewKey: "blocks.preprocess.snv.overview",
    intuitionKey: "blocks.preprocess.snv.intuition",
    popoverUseKey: "blocks.preprocess.snv.popover_use",
  },
  math: [],
  params: [],
  uses: [],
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
    content.intro.intuitionKey,
    content.intro.popoverUseKey,
    ...content.math.flatMap((m) => m.symbols.map((s) => s.meaningKey)),
    ...content.params.flatMap((p) =>
      [p.rangeKey, p.unitKey, p.effectKey].filter((k): k is string => k !== undefined),
    ),
    ...content.uses.map((u) => u.textKey),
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
  it("registers every data, preprocess and explore block and returns null for unknown ones", async () => {
    const coreBlocks = loadCoreBlocksByClass(COVERED_CLASSES);
    const expectedIds = [...Object.keys(coreBlocks), ...Object.keys(EXTRA_PILOT_BLOCKS)];
    expect(Object.keys(coreBlocks).length).toBeGreaterThanOrEqual(29);

    const registered = listLearnBlockIds();
    for (const blockId of expectedIds) {
      expect(hasLearnContent(blockId), `missing Learn content for ${blockId}`).toBe(true);
      expect(registered).toContain(blockId);
    }
    expect(hasLearnContent("unknown.block")).toBe(false);
    expect(await loadLearnContent("unknown.block")).toBeNull();
  }, 30_000); // spawns `uv run python`: over the 5 s default on a loaded machine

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

  it("validates refs, KaTeX formulas, empty slots, and EN/JA/VI completeness for all covered blocks", async () => {
    const enKeys = collectLeafKeys(enLearn);
    expect(collectLeafKeys(jaLearn)).toEqual(enKeys);
    expect(collectLeafKeys(viLearn)).toEqual(enKeys);

    const allBlocks: Record<string, readonly string[]> = {
      ...loadCoreBlocksByClass(COVERED_CLASSES),
      ...EXTRA_PILOT_BLOCKS,
    };

    for (const [blockId, expectedRefs] of Object.entries(allBlocks)) {
      const content = await loadLearnContent(blockId);
      expect(content, `null Learn content for ${blockId}`).not.toBeNull();
      const loaded = content as LearnContent;
      expect(loaded.blockId).toBe(blockId);
      expect(loaded.animation).toBeUndefined();
      expect(loaded.demo).toBeUndefined();
      expect(loaded.uses.length, `missing uses for ${blockId}`).toBeGreaterThan(0);
      expect(loaded.limits.length, `missing limits for ${blockId}`).toBeGreaterThan(0);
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
  });
});
