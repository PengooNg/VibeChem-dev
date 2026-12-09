// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/registry.test.ts — unit tests for the lazy Learn content registry and
// pilot content integrity (EN/JA/VI key parity, references, empty slots).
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

const PILOT_BLOCKS: Readonly<Record<string, readonly string[]>> = {
  "preprocess.snv": ["barnes1989snv"],
  "preprocess.savgol": ["savitzky1964", "steinier1972"],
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
  const keys = [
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
  return keys;
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
  clearLearnCache();
});

describe("learn registry", () => {
  it("reports all three pilot blocks as registered and returns null for unregistered ones", async () => {
    for (const blockId of Object.keys(PILOT_BLOCKS)) {
      expect(hasLearnContent(blockId)).toBe(true);
      expect(listLearnBlockIds()).toContain(blockId);
    }
    expect(hasLearnContent("unknown.block")).toBe(false);
    expect(await loadLearnContent("unknown.block")).toBeNull();
  });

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

  it("loads all three pilot blocks with matching refs, empty slots, and complete EN/JA/VI keys", async () => {
    const enKeys = collectLeafKeys(enLearn);
    expect(collectLeafKeys(jaLearn)).toEqual(enKeys);
    expect(collectLeafKeys(viLearn)).toEqual(enKeys);

    for (const [blockId, expectedRefs] of Object.entries(PILOT_BLOCKS)) {
      const content = await loadLearnContent(blockId);
      expect(content).not.toBeNull();
      expect(content?.blockId).toBe(blockId);
      expect(content?.animation).toBeUndefined();
      expect(content?.demo).toBeUndefined();
      expect(content?.math.length).toBeGreaterThan(0);
      expect(content?.params.length).toBeGreaterThan(0);
      expect(content?.uses.length).toBeGreaterThan(0);
      expect(content?.limits.length).toBeGreaterThan(0);
      expect(content?.refs).toEqual(expectedRefs);

      for (const locale of ["en", "ja", "vi"] as const) {
        expect(i18next.hasResourceBundle(locale, "learn")).toBe(true);
        for (const key of collectLearnKeys(content as LearnContent)) {
          const text = i18next.t(key, { ns: "learn", lng: locale, defaultValue: "" });
          expect(text.trim().length, `missing ${locale}:${key}`).toBeGreaterThan(0);
        }
      }
    }
  });
});
