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
  theme: "golden-hour",
  show_student_tips: true,
  cores_to_use: 2,
  memory_budget_fraction: 0.7,
  cache_cap_bytes: 1_000_000,
  default_seed: 20261117,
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
