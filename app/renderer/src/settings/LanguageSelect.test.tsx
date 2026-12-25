// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/LanguageSelect.test.tsx — the language list.
import "@/i18n";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { setLanguage } from "@/i18n";

import { LanguageSelect } from "./LanguageSelect";

afterEach(() => {
  act(() => {
    setLanguage("en");
  });
  localStorage.removeItem("vibechem.language");
  cleanup();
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

  it("switches to Chinese at once and keeps it for the next start", async () => {
    render(<LanguageSelect />);
    fireEvent.change(screen.getByRole("combobox", { name: "Language" }), {
      target: { value: "zh" },
    });
    expect(await screen.findByRole("combobox", { name: "语言" })).toBeTruthy();
    expect(localStorage.getItem("vibechem.language")).toBe("zh");
  });
});
