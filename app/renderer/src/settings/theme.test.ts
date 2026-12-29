// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/theme.test.ts — Day & Night theme choice, legacy migration, OS default, chrome sync.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerThemeRedraw } from "@/plots/palette";

import {
  initialTheme,
  normalizeTheme,
  setTheme,
  startTheme,
  THEMES,
  toggleTheme,
  useTheme,
} from "./theme";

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

describe("theme reveal (View Transitions API)", () => {
  const root = document.documentElement;
  /** One entry per started transition; the browser runs `update` later, so the tests do too. */
  let started: { update: () => void; finish: () => void; abort: () => void }[] = [];

  function reducedMotion(reduce: boolean) {
    window.matchMedia = vi.fn((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)" && reduce,
    })) as unknown as typeof window.matchMedia;
  }

  beforeEach(() => {
    localStorage.clear();
    started = [];
    setTheme("daylight");
    reducedMotion(false);
    document.startViewTransition = vi.fn((update: () => void) => {
      let finish = () => {};
      let abort = () => {};
      const finished = new Promise<void>((resolve, reject) => {
        finish = resolve;
        abort = () => {
          reject(new DOMException("skipped", "AbortError"));
        };
      });
      started.push({ update, finish, abort });
      return { finished, ready: finished } as unknown as ViewTransition;
    }) as unknown as typeof document.startViewTransition;
  });
  it("fades when All settings ask for less motion, whatever the system says", () => {
    root.dataset["motion"] = "reduced";
    setTheme("moonlight", { x: 1, y: 1 });
    expect(root.dataset["themeTransition"]).toBe("fade");
  });
  afterEach(() => {
    Reflect.deleteProperty(document, "startViewTransition");
    delete root.dataset["motion"];
    delete root.dataset["theme"];
    delete root.dataset["themeTransition"];
    root.removeAttribute("style");
  });

  it("reveals a circle that reaches the farthest corner, then cleans up", async () => {
    vi.stubGlobal("innerWidth", 1000);
    vi.stubGlobal("innerHeight", 800);
    setTheme("moonlight", { x: 700, y: 200 });
    vi.unstubAllGlobals();
    expect(root.dataset["themeTransition"]).toBe("circle");
    expect(root.style.getPropertyValue("--theme-reveal-x")).toBe("700px");
    expect(root.style.getPropertyValue("--theme-reveal-y")).toBe("200px");
    // Farthest corner is bottom left: 700 across, 600 down.
    expect(Number.parseFloat(root.style.getPropertyValue("--theme-reveal-r"))).toBeCloseTo(
      921.954,
      2,
    );
    expect(root.dataset["theme"]).toBe("daylight"); // the old snapshot is not taken yet

    started[0]?.update();
    expect(root.dataset["theme"]).toBe("moonlight");
    started[0]?.finish();
    await vi.waitFor(() => expect(root.dataset["themeTransition"]).toBeUndefined());
    for (const name of ["x", "y", "r"]) {
      expect(root.style.getPropertyValue(`--theme-reveal-${name}`)).toBe("");
    }
  });

  it("fades under reduced motion, whatever the origin", () => {
    reducedMotion(true);
    setTheme("moonlight", { x: 10, y: 10 });
    expect(root.dataset["themeTransition"]).toBe("fade");
    expect(root.style.getPropertyValue("--theme-reveal-r")).toBe("");
  });

  it("repaints the plots in the new theme before the update callback returns", () => {
    const seen: (string | undefined)[] = [];
    const unregister = registerThemeRedraw(() => seen.push(root.dataset["theme"]));
    setTheme("moonlight");
    expect(seen).toEqual([]);
    started[0]?.update();
    expect(seen).toEqual(["moonlight"]);
    expect(useTheme.getState().theme).toBe("moonlight");
    expect(localStorage.getItem("vibechem.theme")).toBe("moonlight");
    unregister();
  });

  it("an aborted reveal does not clean up the one that replaced it", async () => {
    setTheme("moonlight", { x: 1, y: 1 });
    setTheme("daylight", { x: 2, y: 2 });
    started[0]?.abort();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.dataset["themeTransition"]).toBe("circle");
    expect(root.style.getPropertyValue("--theme-reveal-x")).toBe("2px");
    started[1]?.abort();
    await vi.waitFor(() => expect(root.dataset["themeTransition"]).toBeUndefined());
  });

  it("toggles from the last requested theme, even before the browser applied it", () => {
    expect(toggleTheme()).toBe("moonlight");
    expect(toggleTheme()).toBe("daylight");
    started.forEach(({ update }) => {
      update();
    });
    expect(useTheme.getState().theme).toBe("daylight");
  });

  it("repaints at once without the API, and one failing plot does not block the others", () => {
    Reflect.deleteProperty(document, "startViewTransition");
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const good = vi.fn();
    const stops = [
      registerThemeRedraw(() => {
        throw new Error("lost context");
      }),
      registerThemeRedraw(good),
    ];
    expect(toggleTheme({ x: 1, y: 1 })).toBe("moonlight");
    expect(root.dataset["theme"]).toBe("moonlight");
    expect(root.dataset["themeTransition"]).toBeUndefined();
    expect(good).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalled();
    stops.forEach((stop) => {
      stop();
    });
    setTheme("daylight");
    expect(good).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});
