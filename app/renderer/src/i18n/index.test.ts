// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/i18n/index.test.ts — the start-up language (T4.10) and the language switch (T5.00b).
import { describe, expect, it } from "vitest";

import i18next, { initialLanguage, setLanguage } from ".";

describe("initialLanguage", () => {
  it("reads ja and vi from the query", () => {
    expect(initialLanguage("?lng=ja")).toBe("ja");
    expect(initialLanguage("?theme=dark&lng=vi")).toBe("vi");
  });

  it("falls back to en for nothing or an unknown code", () => {
    expect(initialLanguage("")).toBe("en");
    expect(initialLanguage("?lng=fr")).toBe("en");
  });
});

describe("language switch", () => {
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
