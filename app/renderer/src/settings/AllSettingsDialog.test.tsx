// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/AllSettingsDialog.test.tsx — the sections of "All settings"
// (plan_phase7.md §3.2), their "?" help and the engine settings they change.
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request,
}));

import { useProfiles } from "@/hints/profilesState";
import { useExecution } from "@/state/execution";
import { useProject } from "@/state/project";

import { AllSettingsDialog } from "./AllSettingsDialog";
import { setShowStudentTips, useAllSettings, useAppPrefs } from "./appSettings";

const SETTINGS = {
  language: "en",
  theme: "daylight",
  show_student_tips: true,
  cores_to_use: 2,
  memory_budget_fraction: 0.7,
  cache_cap_bytes: 5 * 1024 ** 3,
  default_seed: 69,
  auto_run_limit: "medium",
};
const SYSTEM = {
  engine_version: "0.2.0",
  python_version: "3.14.0",
  memory_total_bytes: 16 * 1024 ** 3,
  memory_available_bytes: 10 * 1024 ** 3,
  cpu_cores_logical: 8,
  cpu_cores_physical: 4,
};

beforeEach(() => {
  request.mockImplementation(
    (_c: unknown, method: string, route: string, options?: { body?: unknown }) => {
      if (route === "/api/v1/system") return Promise.resolve(SYSTEM);
      if (route === "/api/v1/settings")
        return Promise.resolve(method === "put" ? options?.body : SETTINGS);
      if (method === "post") return Promise.resolve({ freed_bytes: 1 });
      return Promise.resolve({ size_bytes: 1024 ** 3, cap_bytes: 2, entries: 1 });
    },
  );
});

afterEach(() => {
  cleanup();
  request.mockReset();
  setShowStudentTips(true);
  useProject.setState({ project: null });
  useExecution.setState({ autoRun: false });
  useAppPrefs.setState({ decimal_sign: "point" });
  window.localStorage.clear();
});

function open() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AllSettingsDialog open onClose={() => undefined} returnFocus={() => undefined} />
    </QueryClientProvider>,
  );
}

const puts = () =>
  request.mock.calls
    .filter((call) => call[1] === "put")
    .map((call) => (call[3] as { body: unknown }).body);

/** A select by its label, once the engine's settings have arrived. */
async function select(name: string): Promise<HTMLSelectElement> {
  const found = screen.getByRole<HTMLSelectElement>("combobox", { name });
  await vi.waitFor(() => expect(found.disabled).toBe(false));
  return found;
}

describe("All settings", () => {
  it("opens with the focus on the profile list when asked for it", async () => {
    useAllSettings.setState({ open: "profile" });
    const ann = { id: "a", name: "Ann", settings: {} } as never;
    useProfiles.setState({ list: { profiles: [ann], activeId: null }, failed: false });
    open();
    const list = screen.getByRole("combobox", { name: "Profile in use" });
    await vi.waitFor(() => expect(document.activeElement).toBe(list));
    useAllSettings.setState({ open: false });
    useProfiles.setState({ list: null });
  });

  it("has its sections in order", () => {
    open();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Appearance",
      "Numbers",
      "Help",
      "Calculations",
      "Profile",
      "Updates and privacy",
      "Advanced",
    ]);
  });

  it("explains the hard settings with a ?, also when student tips are off", () => {
    setShowStudentTips(false);
    open();
    const helped = () =>
      screen.queryAllByRole("button", { name: /^About / }).map((b) => b.ariaLabel);
    expect(helped()).toEqual([
      "About Auto-run threshold",
      "About CPU cores to use",
      "About Memory for calculations",
      "About Seed for random choices",
      "About Result cache limit",
    ]);
  });

  it.each(["still there", "gone"])(
    "gives the focus back to its opener when that is %s",
    (state) => {
      const opener = document.body.appendChild(document.createElement("button"));
      opener.focus();
      const returnFocus = vi.fn();
      const dialog = (shown: boolean) => (
        <QueryClientProvider client={queries}>
          <AllSettingsDialog open={shown} onClose={() => undefined} returnFocus={returnFocus} />
        </QueryClientProvider>
      );
      const queries = new QueryClient();
      const view = render(dialog(true));
      expect(document.activeElement).not.toBe(opener);
      if (state === "gone") opener.remove();
      view.rerender(dialog(false));
      return vi.waitFor(() => {
        if (state === "gone") expect(returnFocus).toHaveBeenCalledOnce();
        else {
          expect(document.activeElement).toBe(opener);
          expect(returnFocus).not.toHaveBeenCalled();
          opener.remove();
        }
      });
    },
  );

  it("offers eight memory limits from 20 % to 90 % and shows the engine and Python versions", async () => {
    open();
    const memory = await select("Memory for calculations");
    await vi.waitFor(() =>
      expect([...memory.options].map((o) => o.textContent)).toEqual([
        "20 %",
        "30 %",
        "40 %",
        "50 %",
        "60 %",
        "70 %",
        "80 %",
        "90 %",
      ]),
    );
    expect(memory.value).toBe("0.7");
    expect(await screen.findByText("Engine 0.2.0 · Python 3.14.0 · 16 GB memory")).toBeDefined();
  });

  it("shows what numbers look like instead of a count of digits", () => {
    open();
    fireEvent.change(screen.getByRole("combobox", { name: "Decimal sign" }), {
      target: { value: "comma" },
    });
    const numbers = screen.getByRole<HTMLSelectElement>("combobox", {
      name: "Significant figures",
    });
    expect(numbers.selectedOptions[0]?.textContent).toBe("12,35");
  });

  it("sends a changed computing setting to the engine with the others", async () => {
    useExecution.setState({ autoRun: true });
    open();
    fireEvent.change(await select("Auto-run threshold"), { target: { value: "unlimited" } });
    await vi.waitFor(() => expect(puts()).toEqual([{ ...SETTINGS, auto_run_limit: "unlimited" }]));

    fireEvent.change(await select("Memory for calculations"), { target: { value: "0.5" } });
    await vi.waitFor(() =>
      expect(puts().at(-1)).toEqual({
        ...SETTINGS,
        auto_run_limit: "unlimited",
        memory_budget_fraction: 0.5,
      }),
    );
  });

  it("takes a whole seed of 0 or more and puts anything else back", async () => {
    open();
    await select("Memory for calculations");
    const seed = () =>
      screen.getByRole<HTMLInputElement>("spinbutton", { name: "Seed for random choices" });
    for (const bad of ["-1", "1.5", ""]) {
      fireEvent.change(seed(), { target: { value: bad } });
      fireEvent.blur(seed());
      expect(seed().value).toBe("69");
    }
    expect(puts()).toEqual([]);
    fireEvent.change(seed(), { target: { value: "7" } });
    fireEvent.blur(seed());
    await vi.waitFor(() => expect(puts()).toEqual([{ ...SETTINGS, default_seed: 7 }]));
  });

  it("keeps a preference", () => {
    open();
    fireEvent.change(screen.getByRole("combobox", { name: "Decimal sign" }), {
      target: { value: "comma" },
    });
    expect(useAppPrefs.getState().decimal_sign).toBe("comma");
  });

  it("clears the unused cache of the open project only", async () => {
    open();
    const clear = () => screen.queryByRole("button", { name: "Delete unused results" });
    expect(clear()).toBeNull();
    cleanup();

    useProject.setState({ project: { project_id: "prj_1" } as never });
    open();
    expect(await screen.findByText("This project uses 1 GB.")).toBeDefined();
    fireEvent.click(clear() as HTMLElement);
    await vi.waitFor(() =>
      expect(request.mock.calls.find((call) => call[1] === "post")?.slice(2)).toEqual([
        "/api/v1/projects/{project_id}/cache/clear",
        { path: { project_id: "prj_1" }, body: { scope: "unused" } },
      ]),
    );
  });
});
