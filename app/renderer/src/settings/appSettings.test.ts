// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/appSettings.test.ts — the saved student-tips switch and its push of the
// saved theme and tips to the engine (DATA_MODEL.md §2.2).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request,
}));

const TIPS_KEY = "vibechem.showStudentTips";
const CURRENT = {
  language: "en",
  theme: "daylight" as const,
  show_student_tips: true,
  cores_to_use: 2,
  memory_budget_fraction: 0.7,
  cache_cap_bytes: 1_000_000,
  default_seed: 69,
  auto_run_limit: "medium" as const,
};

async function loadAppSettings() {
  vi.resetModules();
  return import("./appSettings");
}

beforeEach(() => {
  window.localStorage.clear();
  request.mockReset();
});

afterEach(() => {
  vi.resetModules();
  vi.restoreAllMocks();
  delete document.documentElement.dataset["theme"];
  delete window.vibechem;
});

describe("hydratePrefs", () => {
  it("takes what settings.json keeps, but not over a change made meanwhile", async () => {
    let answer: (saved: Record<string, unknown>) => void = () => undefined;
    const readSettings = () => new Promise((resolve) => (answer = resolve));
    const saveSettings = () => Promise.resolve();
    window.vibechem = { readSettings, saveSettings } as never;
    const { hydratePrefs, setPref, useAppPrefs } = await loadAppSettings();
    const done = hydratePrefs();
    setPref("density", "comfortable");
    answer({ motion: "reduced", density: "compact", sig_figs: 99, default_seed: 7 });
    await done;
    expect(useAppPrefs.getState()).toEqual({
      decimal_sign: "point",
      sig_figs: 4, // 99 is not one of the choices
      density: "comfortable",
      font_size: "medium",
      motion: "reduced",
      autosave_interval_s: 0,
    });
    expect(document.documentElement.dataset["motion"]).toBe("reduced");
    expect(localStorage.getItem("vibechem.prefs")).toContain('"motion":"reduced"');
  });

  it("keeps the preferences when the file cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    window.vibechem = { readSettings: () => Promise.reject(new Error("locked")) } as never;
    const { hydratePrefs, useAppPrefs } = await loadAppSettings();
    await hydratePrefs();
    expect(useAppPrefs.getState().motion).toBe("system");
  });
});

describe("appSettings", () => {
  it("keeps the student tips on by default and restores a saved off choice", async () => {
    const first = await loadAppSettings();
    expect(first.useShowTips.getState().showStudentTips).toBe(true);

    first.setShowStudentTips(false);
    expect(window.localStorage.getItem(TIPS_KEY)).toBe("false");

    const second = await loadAppSettings(); // the next start reads localStorage
    expect(second.useShowTips.getState().showStudentTips).toBe(false);
  });

  it("pushes the saved theme and tips to the engine and updates the settings cache", async () => {
    const settings = await loadAppSettings();
    const { setTheme } = await import("./theme");
    const { QueryClient } = await import("@tanstack/react-query");
    const queries = new QueryClient();
    setTheme("moonlight");
    settings.setShowStudentTips(false);

    const saved = { ...CURRENT, theme: "moonlight", show_student_tips: false };
    request.mockResolvedValueOnce(CURRENT).mockResolvedValueOnce(saved);
    await settings.syncSettingsToEngine(queries);

    expect(request.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      ["get", "/api/v1/settings"],
      ["put", "/api/v1/settings"],
    ]);
    expect(request.mock.calls[1]?.[3]).toEqual({ body: saved });
    expect(queries.getQueryData(["settings"])).toEqual(saved);
  });

  it("logs and never throws when the engine cannot be reached", async () => {
    const settings = await loadAppSettings();
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    request.mockRejectedValueOnce(new Error("down"));

    await expect(settings.syncSettingsToEngine()).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalled();
  });
});

describe("app preferences", () => {
  it("keeps a choice for the next start and hands it to the main process", async () => {
    const save = vi.fn(() => Promise.resolve());
    Object.assign(window, { vibechem: { saveSettings: save } });
    const first = await loadAppSettings();
    first.setPref("sig_figs", 6);
    first.setPref("decimal_sign", "comma");
    expect(save.mock.calls).toEqual([[{ sig_figs: 6 }], [{ decimal_sign: "comma" }]]);

    const second = await loadAppSettings();
    expect(second.useAppPrefs.getState()).toEqual({
      decimal_sign: "comma",
      sig_figs: 6,
      density: "compact",
      font_size: "medium",
      motion: "system",
      autosave_interval_s: 0,
    });
  });

  it.each(["{", "null", JSON.stringify({ sig_figs: 99, font_size: "huge" })])(
    "starts from the defaults when the saved value is %s",
    async (saved) => {
      window.localStorage.setItem("vibechem.prefs", saved);
      const settings = await loadAppSettings();
      expect(settings.useAppPrefs.getState()).toMatchObject({ sig_figs: 4, font_size: "medium" });
    },
  );
});

describe("computing settings kept for the next engine start (R79)", () => {
  const KEY = ["settings"];

  async function watching(saveSettings?: (values: unknown) => Promise<void>) {
    if (saveSettings !== undefined) Object.assign(window, { vibechem: { saveSettings } });
    const settings = await loadAppSettings();
    const { QueryClient } = await import("@tanstack/react-query");
    const queries = new QueryClient();
    const stop = settings.keepComputingSettings(queries);
    await queries.fetchQuery({ queryKey: KEY, queryFn: () => Promise.resolve(CURRENT) });
    return { settings, queries, stop };
  }

  it("saves only what the user changed, never the engine's defaults", async () => {
    const save = vi.fn(() => Promise.resolve());
    const { queries, stop } = await watching(save);
    expect(save).not.toHaveBeenCalled(); // an answer to GET is not a choice

    queries.setQueryData(KEY, { ...CURRENT, cores_to_use: 5 });
    expect(save.mock.calls).toEqual([[{ cores_to_use: 5 }]]);

    queries.setQueryData(KEY, { ...CURRENT, cores_to_use: 5, theme: "moonlight" });
    expect(save).toHaveBeenCalledTimes(1); // the theme has its own store

    queries.setQueryData(KEY, {
      ...CURRENT,
      cores_to_use: 5,
      memory_budget_fraction: 0.4,
      cache_cap_bytes: 9,
      default_seed: 3,
    });
    expect(save).toHaveBeenLastCalledWith({
      memory_budget_fraction: 0.4,
      cache_cap_bytes: 9,
      default_seed: 3,
    });

    stop();
    queries.setQueryData(KEY, CURRENT);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("saves a chosen Auto-run limit", async () => {
    const save = vi.fn(() => Promise.resolve());
    const { queries } = await watching(save);
    queries.setQueryData(KEY, { ...CURRENT, auto_run_limit: "unlimited" });
    expect(save.mock.calls).toEqual([[{ auto_run_limit: "unlimited" }]]);
  });

  it("does not take the values of a restarted engine for the user's choice", async () => {
    const save = vi.fn(() => Promise.resolve());
    const { settings, queries } = await watching(save);
    request.mockResolvedValue({ ...CURRENT, cores_to_use: 1 });
    await settings.syncSettingsToEngine(queries);
    expect(queries.getQueryData(KEY)).toMatchObject({ cores_to_use: 1 });
    expect(save).not.toHaveBeenCalled();
  });

  it("does nothing in a plain browser and logs a failed save", async () => {
    const plain = await watching();
    expect(() => plain.queries.setQueryData(KEY, { ...CURRENT, cores_to_use: 5 })).not.toThrow();

    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { queries } = await watching(() => Promise.reject(new Error("disk full")));
    queries.setQueryData(KEY, { ...CURRENT, cores_to_use: 5 });
    await vi.waitFor(() => expect(logged).toHaveBeenCalled());
  });
});

describe("the appearance preferences", () => {
  const root = document.documentElement;

  afterEach(() => {
    root.style.fontSize = "";
  });

  it("are on the page from the start and follow every change", async () => {
    window.localStorage.setItem(
      "vibechem.prefs",
      JSON.stringify({ motion: "reduced", density: "compact", font_size: "large" }),
    );
    const settings = await loadAppSettings();
    const { MotionGlobalConfig } = await import("motion/react");

    expect(root.dataset["motion"]).toBe("reduced");
    expect(root.dataset["density"]).toBe("compact");
    expect(root.style.fontSize).toBe("112.5%");
    expect(MotionGlobalConfig.skipAnimations).toBe(true);

    settings.setPref("motion", "system");
    settings.setPref("density", "comfortable");

    expect(root.dataset["motion"]).toBe("system");
    expect(root.dataset["density"]).toBe("comfortable");
    expect(MotionGlobalConfig.skipAnimations).toBe(false);
  });

  it("follow a change made in another window", async () => {
    await loadAppSettings();
    window.localStorage.setItem("vibechem.prefs", JSON.stringify({ density: "compact" }));
    window.dispatchEvent(new StorageEvent("storage", { key: "vibechem.prefs" }));

    expect(root.dataset["density"]).toBe("compact");
  });
});

describe("autosave interval, logs and reset", () => {
  it("keeps the autosave interval and turns it into a delay", async () => {
    const settings = await loadAppSettings();
    expect(settings.autosaveDelayMs()).toBe(500);
    settings.setPref("autosave_interval_s", 60);
    expect(settings.useAppPrefs.getState().autosave_interval_s).toBe(60);
    expect(settings.autosaveDelayMs()).toBe(60_000);
    expect(JSON.parse(localStorage.getItem("vibechem.prefs") ?? "{}")).toMatchObject({
      autosave_interval_s: 60,
    });
  });

  it("opens the log folder only when the desktop bridge offers it", async () => {
    const settings = await loadAppSettings();
    expect(settings.canOpenLogsFolder()).toBe(false);
    await expect(settings.openLogsFolder()).resolves.toBe(false);

    const openLogs = vi.fn(() => Promise.resolve());
    window.vibechem = { openLogs } as never;
    expect(settings.canOpenLogsFolder()).toBe(true);
    await expect(settings.openLogsFolder()).resolves.toBe(true);
    expect(openLogs).toHaveBeenCalledOnce();
  });

  it("resets the app settings to defaults and restores the snapshot on undo", async () => {
    const saveSettings = vi.fn(() => Promise.resolve());
    const setThemeBridge = vi.fn(() => Promise.resolve());
    window.vibechem = { saveSettings, setTheme: setThemeBridge } as never;
    const settings = await loadAppSettings();
    const { setTheme, useTheme } = await import("./theme");
    const i18n = (await import("@/i18n")).default;

    settings.setPref("decimal_sign", "comma");
    settings.setPref("sig_figs", 6);
    settings.setPref("density", "comfortable");
    settings.setPref("autosave_interval_s", 30);
    settings.setShowStudentTips(false);
    setTheme("moonlight");
    const { setLanguage } = await import("@/i18n");
    setLanguage("ja");
    await vi.waitFor(() => expect(i18n.language).toBe("ja"));

    const before = settings.currentAppSettings();
    settings.resetAppSettings();
    expect(settings.useAppPrefs.getState()).toEqual(settings.DEFAULT_PREFS);
    expect(JSON.parse(localStorage.getItem("vibechem.prefs") ?? "{}")).toEqual(
      settings.DEFAULT_PREFS,
    );
    expect(settings.useShowTips.getState().showStudentTips).toBe(true);
    expect(useTheme.getState().theme).toBe("daylight");
    expect(document.documentElement.dataset["theme"]).toBe("daylight");
    expect(saveSettings).toHaveBeenLastCalledWith({
      decimal_sign: "point",
      sig_figs: 4,
      density: "compact",
      font_size: "medium",
      motion: "system",
    });
    await vi.waitFor(() => expect(i18n.language).toBe("en"));

    settings.restoreAppSettings(before);
    expect(settings.useAppPrefs.getState()).toMatchObject({
      decimal_sign: "comma",
      sig_figs: 6,
      density: "comfortable",
      autosave_interval_s: 30,
    });
    expect(settings.useShowTips.getState().showStudentTips).toBe(false);
    expect(useTheme.getState().theme).toBe("moonlight");
    await vi.waitFor(() => expect(i18n.language).toBe("ja"));
  });
});
