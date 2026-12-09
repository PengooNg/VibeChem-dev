// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/registry.test.ts — unit tests for the lazy Learn content registry.
import { afterEach, describe, expect, it, vi } from "vitest";

import i18next from "@/i18n";

import {
  clearLearnCache,
  hasLearnContent,
  listLearnBlockIds,
  loadLearnContent,
  registerLearnContent,
} from "./registry";
import type { LearnContent } from "./types";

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

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
  clearLearnCache();
});

describe("learn registry", () => {
  it("reports built-in registered blocks and returns null for unregistered ones", async () => {
    expect(hasLearnContent("preprocess.snv")).toBe(true);
    expect(hasLearnContent("unknown.block")).toBe(false);
    expect(listLearnBlockIds()).toContain("preprocess.snv");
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

  it("loads the learn i18n namespace for EN, JA, and VI on demand", async () => {
    const snv = await loadLearnContent("preprocess.snv");
    expect(snv).not.toBeNull();
    expect(snv?.animation).toBeUndefined();
    expect(snv?.demo).toBeUndefined();
    expect(snv?.refs).toEqual(["barnes1989snv"]);

    expect(i18next.hasResourceBundle("en", "learn")).toBe(true);
    expect(i18next.hasResourceBundle("ja", "learn")).toBe(true);
    expect(i18next.hasResourceBundle("vi", "learn")).toBe(true);
  });
});
