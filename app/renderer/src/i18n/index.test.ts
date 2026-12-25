// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/i18n/index.test.ts — the start-up language (T4.10) and the language switch (T5.00b).
import { describe, expect, it } from "vitest";

import { ensureLearnI18n } from "@/learn/registry";

import i18next, { initialLanguage, resources, setLanguage } from ".";

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

describe("initialLanguage", () => {
  it("reads ja, vi and zh from the query", () => {
    expect(initialLanguage("?lng=ja")).toBe("ja");
    expect(initialLanguage("?lng=zh")).toBe("zh");
    expect(initialLanguage("?theme=dark&lng=vi")).toBe("vi");
  });

  it("falls back to en for nothing or an unknown code", () => {
    expect(initialLanguage("")).toBe("en");
    expect(initialLanguage("?lng=fr")).toBe("en");
  });
});

describe("language switch", () => {
  it("does not ship replacement question marks in Japanese or Vietnamese copy", () => {
    for (const language of ["ja", "vi", "zh"] as const) {
      expect(
        strings(resources[language].common).filter((value) => /\?{3,}/.test(value)),
        language,
      ).toEqual([]);
    }
  });

  it("prefers the query, then the saved choice", () => {
    expect(initialLanguage("", "ja")).toBe("ja");
    expect(initialLanguage("?lng=vi", "ja")).toBe("vi");
    expect(initialLanguage("", "xx")).toBe("en");
  });

  it("sets <html lang>, saves the choice and switches the strings", async () => {
    setLanguage("ja");
    await Promise.resolve();
    expect(document.documentElement.lang).toBe("ja");
    expect(localStorage.getItem("vibechem.language")).toBe("ja");
    expect(i18next.t("settings.language")).toBe("言語");
    setLanguage("en");
    expect(document.documentElement.lang).toBe("en");
    localStorage.removeItem("vibechem.language");
  });
});

describe("Chinese", () => {
  it("shows the Chinese texts, those of Learn too", async () => {
    setLanguage("zh");
    expect(document.documentElement.lang).toBe("zh");
    expect(i18next.t("settings.language")).toBe("语言");
    await ensureLearnI18n();
    expect(i18next.t("panel.use_for", { ns: "learn" })).toBe("适用场景");
    setLanguage("en");
    localStorage.removeItem("vibechem.language");
  });
});
