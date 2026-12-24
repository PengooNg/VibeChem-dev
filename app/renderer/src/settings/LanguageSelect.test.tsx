// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/LanguageSelect.test.tsx — the language list and the translation file.
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import i18next, { clearTranslationOverride } from "@/i18n";

import { LanguageSelect, TranslationFile } from "./LanguageSelect";

const FILE = {
  fileName: "mine.csv",
  language: "en",
  keyCount: 1,
  bundle: { common: { settings: { language: "Tongue" } } },
};

function bridge() {
  const translations = {
    pickAndLoad: vi.fn().mockResolvedValue(FILE),
    get: vi.fn().mockResolvedValue(null),
    clear: vi.fn().mockResolvedValue(undefined),
  };
  vi.stubGlobal("vibechem", { translations });
  return translations;
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

afterEach(() => {
  cleanup();
  clearTranslationOverride();
  vi.unstubAllGlobals();
});

describe("language setting", () => {
  it("offers the four languages, each in its own name", () => {
    render(<LanguageSelect />);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "English",
      "日本語",
      "Tiếng Việt",
      "简体中文",
    ]);
  });

  it("shows a loaded file at once and takes it off again", async () => {
    const translations = bridge();
    render(
      <>
        <LanguageSelect />
        <TranslationFile />
      </>,
    );
    press("Load a translation file");
    expect(await screen.findByText("Using mine.csv for English (1 texts).")).toBeTruthy();
    expect(translations.pickAndLoad).toHaveBeenCalledWith("en");
    expect(await screen.findByRole("combobox", { name: "Tongue" })).toBeTruthy();
    press("Reset");
    expect(await screen.findByRole("combobox", { name: "Language" })).toBeTruthy();
    expect(translations.clear).toHaveBeenCalledOnce();
    expect(screen.queryByRole("status")).toBeNull();
    expect(i18next.t("settings.language")).toBe("Language");
  });

  it("says so when the file cannot be used", async () => {
    bridge().pickAndLoad.mockRejectedValue(new Error("no key column"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    render(<TranslationFile />);
    press("Load a translation file");
    expect((await screen.findByRole("alert")).textContent).toContain("could not be loaded");
    warn.mockRestore();
  });

  it("is not offered in a plain browser", () => {
    const { container } = render(<TranslationFile />);
    expect(container.textContent).toBe("");
  });
});
