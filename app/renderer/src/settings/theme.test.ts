// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/theme.test.ts — Day & Night theme choice, legacy migration, OS default, chrome sync.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initialTheme, normalizeTheme, setTheme, startTheme, THEMES, useTheme } from "./theme";

function osDark(dark: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({ matches: dark } as MediaQueryList);
}

describe("theme", () => {
  const setChrome = vi.fn(() => Promise.resolve());
  beforeEach(() => {
    localStorage.clear();
    window.vibechem = {
      engine: () => Promise.reject(new Error("unused")),
      pickFolder: () => Promise.resolve(null),
      saveFile: () => Promise.resolve(null),
      pickDataFile: () => Promise.resolve(null),
      setTheme: setChrome,
    };
  });
  afterEach(() => {
    setChrome.mockClear();
    delete document.documentElement.dataset["theme"];
  });

  it("exposes exactly the two Phase 7 themes (Day and Night)", () => {
    expect(THEMES).toEqual(["daylight", "moonlight"]);
  });

  it.each([
    [false, "daylight"],
    [true, "moonlight"],
  ] as const)("first start follows the OS (dark %s → %s)", (dark, theme) => {
    osDark(dark);
    expect(initialTheme()).toBe(theme);
  });

  it("migrates legacy golden-hour and campfire values and ignores unknown strings", () => {
    osDark(true);
    expect(normalizeTheme("golden-hour")).toBe("daylight");
    expect(normalizeTheme("campfire")).toBe("moonlight");
    expect(normalizeTheme("unknown")).toBeNull();
    localStorage.setItem("vibechem.theme", "golden-hour");
    expect(initialTheme()).toBe("daylight");
    localStorage.setItem("vibechem.theme", "campfire");
    expect(initialTheme()).toBe("moonlight");
    localStorage.setItem("vibechem.theme", "dark");
    expect(initialTheme()).toBe("moonlight");
  });

  it("first start saves nothing until the user picks", () => {
    osDark(false);
    startTheme();
    expect(document.documentElement.dataset["theme"]).toBe("daylight");
    expect(localStorage.getItem("vibechem.theme")).toBeNull();
    expect(setChrome).toHaveBeenCalledWith("light");
  });

  it("setTheme applies, saves and syncs the window chrome", () => {
    setTheme("moonlight");
    expect(useTheme.getState().theme).toBe("moonlight");
    expect(document.documentElement.dataset["theme"]).toBe("moonlight");
    expect(localStorage.getItem("vibechem.theme")).toBe("moonlight");
    expect(setChrome).toHaveBeenLastCalledWith("dark");
    setTheme("daylight");
    expect(setChrome).toHaveBeenLastCalledWith("light");
    osDark(true);
    expect(initialTheme()).toBe("daylight");
  });

  it("works without the preload bridge (plain browser)", () => {
    delete window.vibechem;
    expect(() => {
      setTheme("moonlight");
    }).not.toThrow();
  });
});
