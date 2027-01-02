// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/AllSettingsDialog.test.tsx — the sections of "All settings"
// (plan_phase7.md §3.2), their "?" help and the engine settings they change.
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request,
}));
vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: toastError } }));

import { emptySettings, useProfiles } from "@/hints/profilesState";
import { useExecution } from "@/state/execution";
import { useProject } from "@/state/project";

import { AllSettingsDialog } from "./AllSettingsDialog";
import {
  DEFAULT_PREFS,
  setShowStudentTips,
  useAllSettings,
  useAppPrefs,
  useShowTips,
} from "./appSettings";
import { setTheme, useTheme } from "./theme";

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
  toastSuccess.mockClear();
  toastError.mockClear();
  delete window.vibechem;
  setShowStudentTips(true);
  useProject.setState({ project: null });
  useExecution.setState({ autoRun: false });
  useProfiles.setState({ list: null, failed: false });
  useAppPrefs.setState(DEFAULT_PREFS);
  window.localStorage.clear();
});

function open() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AllSettingsDialog open onClose={() => undefined} returnFocus={() => undefined} />
    </QueryClientProvider>,
  );
}

/** Shows a category of the open dialog. */
const show = (category: string) => {
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "Settings categories" })).getByRole("button", {
      name: category,
    }),
  );
};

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

describe("Low memory mode", () => {
  it("is kept for the next start and says that it needs one", async () => {
    const now = { enabled: false, active: false };
    const setLowMemoryMode = vi.fn((enabled: boolean) => Promise.resolve({ ...now, enabled }));
    window.vibechem = {
      getLowMemoryMode: () => Promise.resolve(now),
      setLowMemoryMode,
    } as never;
    open();
    show("Calculations");
    const toggle = await screen.findByRole("switch", { name: "Low memory mode" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    const note = "Restart VibeChem to apply this change.";
    expect(screen.queryByText(note)).toBeNull();
    fireEvent.click(toggle);
    await screen.findByText(note);
    expect(setLowMemoryMode.mock.calls[0]?.[0]).toBe(true);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    await vi.waitFor(() => expect(screen.queryByText(note)).toBeNull());
  });

  it("is not offered without the desktop app", async () => {
    open();
    show("Calculations");
    await select("Memory for calculations");
    expect(screen.queryByRole("switch", { name: "Low memory mode" })).toBeNull();
  });
});

describe("All settings", () => {
  it("opens with the focus on the profile list when asked for it", async () => {
    useAllSettings.setState({ open: "profile" });
    const ann = { id: "a", name: "Ann", settings: {} } as never;
    useProfiles.setState({ list: { profiles: [ann], activeId: null }, failed: false });
    open();
    const list = screen.getByRole("combobox", { name: "Profile in use" });
    await vi.waitFor(() => expect(document.activeElement).toBe(list));
    expect(screen.getByRole("button", { name: "Profile" }).getAttribute("aria-current")).toBe(
      "page",
    );
    useAllSettings.setState({ open: false });
    useProfiles.setState({ list: null });
  });

  it("goes to Profile when that is asked for while it is open", () => {
    useAllSettings.setState({ open: "top" });
    open();
    expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("Appearance");
    act(() => {
      useAllSettings.setState({ open: "profile" });
    });
    expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("Profile");
    act(() => {
      useAllSettings.setState({ open: false });
    });
  });

  it("lists its categories in order and shows the settings of one at a time", () => {
    open();
    const nav = screen.getByRole("navigation", { name: "Settings categories" });
    const buttons = within(nav).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual([
      "Appearance",
      "Numbers",
      "Calculations",
      "Profile",
      "Updates",
      "Advanced",
    ]);
    const current = () =>
      buttons.filter((b) => b.getAttribute("aria-current") === "page").map((b) => b.textContent);
    const headings = () =>
      screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
    expect(current()).toEqual(["Appearance"]);
    expect(headings()).toEqual(["Appearance"]);
    expect(screen.getByRole("combobox", { name: "Text size" })).toBeDefined();
    expect(screen.queryByRole("combobox", { name: "Decimal sign" })).toBeNull();
    // The app follows the system's motion, and its tooltips are always there.
    expect(screen.queryByRole("combobox", { name: "Animations" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Show tooltips" })).toBeNull();

    show("Numbers");
    expect(current()).toEqual(["Numbers"]);
    expect(headings()).toEqual(["Numbers"]);
    expect(screen.getByRole("combobox", { name: "Decimal sign" })).toBeDefined();
    expect(screen.queryByRole("combobox", { name: "Text size" })).toBeNull();
  });

  it("explains the hard settings with a ?, also where the old tips switch was left off", () => {
    setShowStudentTips(false);
    open();
    show("Calculations");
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

  describe('the "?" tooltip', () => {
    const text = "Longer calculations wait until you press Run.";
    const about = () => {
      open();
      show("Calculations");
      return screen.getByRole("button", { name: "About Auto-run threshold" });
    };
    const shown = () => screen.queryByRole("tooltip")?.textContent ?? null;
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("opens after 400 ms of hover and closes 150 ms after the pointer has left", async () => {
      const button = about();
      expect(button.closest("label")).toBeNull(); // a press on the name reaches the control
      fireEvent.pointerMove(button, { pointerType: "mouse" });
      await wait(390);
      expect(shown()).toBeNull();
      await wait(20);
      expect(shown()).toBe(text);
      fireEvent.pointerLeave(button, { pointerType: "mouse" });
      fireEvent.pointerMove(document.body, { pointerType: "mouse", clientX: 500, clientY: 500 });
      await wait(100);
      expect(shown()).toBe(text);
      await wait(60);
      expect(shown()).toBeNull();
    });

    it("opens at once on focus, and Escape closes it but not the dialog", async () => {
      const button = about();
      act(() => {
        button.focus();
      });
      expect(shown()).toBe(text);
      fireEvent.keyDown(button, { key: "Escape" });
      await wait(200);
      expect(shown()).toBeNull();
      expect(screen.getByRole("dialog", { name: "All settings" })).toBeDefined();
    });

    it("stays open after a click until a second click", async () => {
      const button = about();
      fireEvent.click(button);
      expect(shown()).toBe(text);
      await wait(1000);
      expect(shown()).toBe(text);
      fireEvent.click(button);
      await wait(200);
      expect(shown()).toBeNull();
    });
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
    show("Calculations");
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
    show("Advanced");
    expect(await screen.findByText("Engine 0.2.0 · Python 3.14.0 · 16 GB memory")).toBeDefined();
  });

  it("shows what numbers look like beside a short choice of digits", () => {
    open();
    show("Numbers");
    fireEvent.change(screen.getByRole("combobox", { name: "Decimal sign" }), {
      target: { value: "comma" },
    });
    const digits = screen.getByRole<HTMLSelectElement>("combobox", {
      name: "Significant figures",
    });
    const example = screen.getByTestId("sig-figs-example");
    expect([...digits.options].map((o) => o.textContent)).toEqual(["2", "3", "4", "5", "6"]);
    expect(example.textContent).toBe("12,35");
    expect(example.compareDocumentPosition(digits)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.change(digits, { target: { value: "6" } });
    expect(useAppPrefs.getState().sig_figs).toBe(6);
    expect(example.textContent).toBe("12,3457");
  });

  it("sends a changed computing setting to the engine with the others", async () => {
    useExecution.setState({ autoRun: true });
    open();
    show("Calculations");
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
    show("Calculations");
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
    show("Numbers");
    fireEvent.change(screen.getByRole("combobox", { name: "Decimal sign" }), {
      target: { value: "comma" },
    });
    expect(useAppPrefs.getState().decimal_sign).toBe("comma");
  });

  it("clears the unused cache of the open project only", async () => {
    open();
    show("Calculations");
    const clear = () => screen.queryByRole("button", { name: "Clear unused cache" });
    expect(clear()).toBeNull();
    cleanup();

    useProject.setState({ project: { project_id: "prj_1" } as never });
    open();
    show("Calculations");
    expect(await screen.findByText("Cached results: 1 GB")).toBeDefined();
    expect(screen.getByRole("button", { name: "About Clear unused cache" })).toBeDefined();
    fireEvent.click(clear() as HTMLElement);
    await vi.waitFor(() =>
      expect(request.mock.calls.find((call) => call[1] === "post")?.slice(2)).toEqual([
        "/api/v1/projects/{project_id}/cache/clear",
        { path: { project_id: "prj_1" }, body: { scope: "unused" } },
      ]),
    );
  });

  it("keeps the autosave interval in the app preferences", () => {
    open();
    show("Calculations");
    fireEvent.change(screen.getByRole("combobox", { name: "Autosave" }), {
      target: { value: "60" },
    });
    expect(useAppPrefs.getState().autosave_interval_s).toBe(60);
  });

  it("edits the default folder, missing value words and profile defaults", async () => {
    const pickFolder = vi.fn(() => Promise.resolve("/data/lab"));
    window.vibechem = { pickFolder } as never;
    useProfiles.setState({
      list: {
        profiles: [{ id: "a", name: "Ann", settings: emptySettings() }],
        activeId: "a",
      },
      failed: false,
    });
    open();
    show("Profile");
    const current = () => useProfiles.getState().list?.profiles[0]?.settings;

    fireEvent.click(screen.getByRole("button", { name: "Choose default folder" }));
    await vi.waitFor(() => expect(current()?.defaultFolder).toBe("/data/lab"));
    expect(pickFolder).toHaveBeenCalledWith("Choose default folder");
    fireEvent.click(screen.getByRole("button", { name: "Clear default folder" }));
    expect(current()?.defaultFolder).toBeNull();

    const words = screen.getByRole("textbox", { name: "Missing value words" });
    fireEvent.change(words, { target: { value: "NA, n/d, na, , -" } });
    fireEvent.blur(words);
    expect(current()?.importSetups.missingValueWords).toEqual(["NA", "n/d", "-"]);

    fireEvent.change(screen.getByRole("combobox", { name: "Default validation" }), {
      target: { value: "venetian" },
    });
    const folds = screen.getByRole<HTMLInputElement>("spinbutton", { name: "Default folds" });
    fireEvent.change(folds, { target: { value: "7" } });
    fireEvent.blur(folds);
    // Invalid text like "5e" reverts cleanly to the previous saved value (7) instead of deleting it.
    fireEvent.change(folds, { target: { value: "5e" } });
    fireEvent.blur(folds);
    expect(folds.value).toBe("7");
    expect(current()?.validation?.folds).toBe(7);
    const seed = screen.getByRole("spinbutton", { name: "Default seed" });
    fireEvent.change(seed, { target: { value: "12" } });
    fireEvent.blur(seed);
    expect(current()?.validation).toEqual({ scheme: "venetian", folds: 7, seed: 12 });

    fireEvent.change(screen.getByRole("combobox", { name: "Default figure size" }), {
      target: { value: "double" },
    });
    const dpi = screen.getByRole("spinbutton", { name: "Default figure resolution (DPI)" });
    fireEvent.change(dpi, { target: { value: "600" } });
    fireEvent.blur(dpi);
    fireEvent.change(screen.getByRole("combobox", { name: "Default figure file type" }), {
      target: { value: "png" },
    });
    expect(current()?.figureStyle).toEqual({ journalSize: "double", dpi: 600, fileType: "png" });

    fireEvent.change(screen.getByRole("combobox", { name: "Default report file type" }), {
      target: { value: "pdf" },
    });
    expect(current()?.reports).toEqual({ choices: { type: "pdf" }, templates: [] });
  });

  it("offers Open logs only with a desktop bridge and says why otherwise", async () => {
    open();
    show("Advanced");
    const disabled = screen.getByRole<HTMLButtonElement>("button", { name: "Open logs" });
    expect(disabled.disabled).toBe(true);
    expect(screen.getByText("Logs are not available in this build.")).toBeDefined();
    cleanup();

    const openLogs = vi.fn(() => Promise.resolve());
    window.vibechem = { openLogs } as never;
    open();
    show("Advanced");
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Open logs" });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await vi.waitFor(() => expect(openLogs).toHaveBeenCalledOnce());
  });

  it("resets the app settings after confirmation, with an Undo that restores them", async () => {
    window.vibechem = { setTheme: () => Promise.resolve() } as never;
    useAppPrefs.setState({
      decimal_sign: "comma",
      sig_figs: 6,
      density: "comfortable",
      autosave_interval_s: 60,
    });
    setShowStudentTips(false);
    setTheme("moonlight");
    open();
    show("Advanced");

    fireEvent.click(screen.getByRole("button", { name: "Reset settings…" }));
    expect(screen.getByText(/Reset appearance, numbers, language/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(useAppPrefs.getState().decimal_sign).toBe("comma");
    expect(useAppPrefs.getState().sig_figs).toBe(6);

    fireEvent.click(screen.getByRole("button", { name: "Reset settings…" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(useAppPrefs.getState()).toMatchObject(DEFAULT_PREFS);
    expect(useAppPrefs.getState().autosave_interval_s).toBe(0);
    expect(useShowTips.getState().showStudentTips).toBe(true);
    expect(screen.queryByRole("group", { name: "Reset settings…" })).toBeNull();
    expect(useTheme.getState().theme).toBe("daylight");
    const [message, options] = toastSuccess.mock.lastCall as [
      string,
      { action: { onClick(): void } },
    ];
    expect(message).toBe("Settings reset to defaults.");
    act(() => {
      options.action.onClick();
    });
    expect(useAppPrefs.getState().decimal_sign).toBe("comma");
    expect(useAppPrefs.getState().sig_figs).toBe(6);
    expect(useAppPrefs.getState().density).toBe("comfortable");
    expect(useAppPrefs.getState().autosave_interval_s).toBe(60);
    expect(useShowTips.getState().showStudentTips).toBe(false);
    expect(useTheme.getState().theme).toBe("moonlight");
  });
});
