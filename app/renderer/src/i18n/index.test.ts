// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/i18n/index.test.ts — the start-up language (T4.10) and the language switch (T5.00b).
import { afterEach, describe, expect, it, vi } from "vitest";

import { ensureLearnI18n } from "@/learn/registry";

import i18next, {
  applyTranslationOverride,
  clearTranslationOverride,
  initialLanguage,
  resources,
  setLanguage,
} from ".";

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
  it("shows the Chinese texts and loads the Learn texts with them", async () => {
    setLanguage("zh");
    expect(document.documentElement.lang).toBe("zh");
    expect(i18next.t("settings.language")).toBe("语言");
    await vi.waitFor(() => {
      expect(i18next.t("panel.use_for", { ns: "learn" })).toBe("适用场景");
    });
    setLanguage("en");
    localStorage.removeItem("vibechem.language");
  });
});

describe("translation file", () => {
  afterEach(() => {
    clearTranslationOverride();
  });

  it("lays its texts over one language and takes them off again", async () => {
    await applyTranslationOverride(
      {
        common: {
          settings: { "language.load_file": "Open my file", title: "My settings" },
          toolbar: "not allowed to replace a group",
        },
      },
      "en",
    );
    expect(i18next.t("settings.title")).toBe("My settings");
    expect(i18next.t("settings.language.load_file")).toBe("Open my file");
    expect(i18next.t("settings.language")).toBe("Language");
    expect(i18next.t("toolbar.run")).toBe("Run");
    expect(i18next.getFixedT("ja")("settings.title")).toBe(resources.ja.common.settings.title);
    expect(resources.en.common.settings.title).toBe("Settings");
    clearTranslationOverride();
    expect(i18next.t("settings.title")).toBe("Settings");
    expect(i18next.t("settings.language.load_file")).toBe("Load a translation file");
  });

  it("keeps the EN fallback for what neither the file nor the language has", async () => {
    await applyTranslationOverride({ common: { settings: { title: "Mine" } } }, "zh");
    expect(i18next.getFixedT("zh")("settings.title")).toBe("Mine");
    expect(i18next.getFixedT("zh")("settings.theme")).toBe("主题");
  });

  it("changes Learn texts too, and a later load of Learn does not undo it", async () => {
    await applyTranslationOverride({ learn: { panel: { use_for: "Good for" } } }, "en");
    await ensureLearnI18n();
    expect(i18next.t("panel.use_for", { ns: "learn" })).toBe("Good for");
    clearTranslationOverride();
    expect(i18next.t("panel.use_for", { ns: "learn" })).toBe("Use it for");
  });
});
