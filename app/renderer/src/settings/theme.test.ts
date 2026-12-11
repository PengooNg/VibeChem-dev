// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/theme.test.ts — theme choice: OS default, persistence, root attribute, window chrome.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initialTheme, setTheme, startTheme, THEMES, useTheme } from "./theme";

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

  it("has the four themes of UI_GUIDE §1.2", () => {
    expect(THEMES).toEqual(["daylight", "golden-hour", "moonlight", "campfire"]);
  });

  it.each([
    [false, "daylight"],
    [true, "moonlight"],
  ] as const)("first start follows the OS (dark %s → %s)", (dark, theme) => {
    osDark(dark);
    expect(initialTheme()).toBe(theme);
  });

  it("a saved choice wins over the OS; a broken saved value is ignored", () => {
    osDark(true);
    localStorage.setItem("vibechem.theme", "campfire");
    expect(initialTheme()).toBe("campfire");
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
    setTheme("campfire");
    expect(useTheme.getState().theme).toBe("campfire");
    expect(document.documentElement.dataset["theme"]).toBe("campfire");
    expect(localStorage.getItem("vibechem.theme")).toBe("campfire");
    expect(setChrome).toHaveBeenLastCalledWith("dark");
    setTheme("golden-hour");
    expect(setChrome).toHaveBeenLastCalledWith("light");
    osDark(true);
    expect(initialTheme()).toBe("golden-hour"); // persisted across a restart
  });

  it("works without the preload bridge (plain browser)", () => {
    delete window.vibechem;
    expect(() => {
      setTheme("moonlight");
    }).not.toThrow();
  });
});
