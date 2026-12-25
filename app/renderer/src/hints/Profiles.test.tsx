// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/Profiles.test.tsx — the start-screen line and Settings → Profile
// (plan_phase7.md §3.3), against a fake of the preload bridge.
import "@/i18n";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAllSettings } from "@/settings/appSettings";

import { bindHints, markUsed, useHints } from "./hintsState";
import { ProfileMenu } from "./ProfileMenu";
import { ProfileSettingsSection, ShowHintsAgain } from "./ProfileSettingsSection";
import { emptySettings, type ProfileList, type ProfilesBridge, useProfiles } from "./profilesState";

const toasted = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { success: toasted } }));

const ann = {
  id: "a",
  name: "Ann",
  settings: { ...emptySettings(), seenHints: ["drag_from_port"] },
};
const bob = { id: "b", name: "Bob", settings: emptySettings() };

function fakeBridge(start: ProfileList) {
  let list = start;
  const set = (next: ProfileList) => Promise.resolve((list = next));
  return {
    list: vi.fn(() => Promise.resolve(list)),
    create: vi.fn((name: string) =>
      set({
        profiles: [...list.profiles, { id: "n", name, settings: emptySettings() }],
        activeId: "n",
      }),
    ),
    switchTo: vi.fn((activeId: string | null) => set({ ...list, activeId })),
    update: vi.fn(() => Promise.resolve()),
    remove: vi.fn((id: string) =>
      set({ profiles: list.profiles.filter((p) => p.id !== id), activeId: null }),
    ),
    rename: vi.fn((id: string, name: string) =>
      set({ ...list, profiles: list.profiles.map((p) => (p.id === id ? { ...p, name } : p)) }),
    ),
    exportProfile: vi.fn(() => Promise.resolve(true)),
    importProfile: vi.fn(() =>
      set({
        ...list,
        profiles: [...list.profiles, { id: "i", name: "Imported", settings: emptySettings() }],
      }),
    ),
  } satisfies ProfilesBridge;
}

function install(bridge: ProfilesBridge | undefined) {
  Object.assign(window, { vibechem: bridge === undefined ? undefined : { profiles: bridge } });
}

/** Lets the bridge's answers reach the page. */
const settle = () => act(() => new Promise<void>((done) => setTimeout(done)));
const click = async (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await settle();
};

beforeEach(() => {
  localStorage.clear();
  bindHints(null);
  useProfiles.setState({ list: null, failed: false });
});
afterEach(() => {
  cleanup();
  install(undefined);
  vi.restoreAllMocks();
});

describe("start-screen line", () => {
  it("is absent without the desktop app", async () => {
    const { container } = render(<ProfileMenu />);
    await settle();
    expect(container.textContent).toBe("");
  });

  it("creates a profile from one line, then names the one in use", async () => {
    const bridge = fakeBridge({ profiles: [], activeId: null });
    install(bridge);
    const { container } = render(<ProfileMenu />);
    await settle();
    await click("Several people use this computer? Create a profile.");
    const create = screen.getByRole("button", { name: "Create profile" });
    expect((create as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Profile name" }), {
      target: { value: "  Raman  " },
    });
    await click("Create profile");
    expect(bridge.create).toHaveBeenCalledWith("Raman");
    expect(container.textContent).toContain("Raman");
  });

  it.each([
    ["a", "Profile: Ann · Switch"],
    [null, "Profile: None · Switch"],
  ])("with profiles, says which is in use (%s) and opens the list to switch", async (id, text) => {
    install(fakeBridge({ profiles: [ann], activeId: id }));
    render(<ProfileMenu />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: text }));
    expect(useAllSettings.getState().open).toBe("profile");
    useAllSettings.setState({ open: false });
  });
});

describe("Settings → Profile", () => {
  const select = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Profile in use" });
  const choose = async (value: string) => {
    fireEvent.change(select(), { target: { value } });
    await settle();
  };

  it("switches, and each profile has its own hints", async () => {
    const bridge = fakeBridge({ profiles: [ann, bob], activeId: null });
    install(bridge);
    render(<ProfileSettingsSection />);
    await settle();
    expect(select().value).toBe("");
    await choose("a");
    expect(bridge.switchTo).toHaveBeenLastCalledWith("a");
    expect(useHints.getState().seenHints).toEqual(["drag_from_port"]);
    markUsed("block_waiting");
    expect(bridge.update).toHaveBeenLastCalledWith("a", {
      seenHints: ["drag_from_port", "block_waiting"],
      dismissedHints: {},
    });
    await choose("b");
    expect(useHints.getState().seenHints).toEqual([]);
    await choose("");
    expect(bridge.switchTo).toHaveBeenLastCalledWith(null);
  });

  it("imports, exports and deletes after a second click", async () => {
    const bridge = fakeBridge({ profiles: [ann], activeId: "a" });
    install(bridge);
    render(<ProfileSettingsSection />);
    await settle();
    await click("Import profile…");
    expect(screen.getByRole("option", { name: "Imported" })).toBeTruthy();
    const [text, options] = toasted.mock.lastCall as [string, { action: { onClick(): void } }];
    expect(text).toBe("Profile imported");
    options.action.onClick(); // "Switch now"
    await settle();
    expect(bridge.switchTo).toHaveBeenLastCalledWith("i");
    await choose("a");
    await click("Export…");
    expect(bridge.exportProfile).toHaveBeenCalledWith("a");
    expect(toasted).toHaveBeenLastCalledWith("Profile exported");
    toasted.mockClear();
    bridge.exportProfile.mockResolvedValueOnce(false); // cancelled
    await click("Export…");
    expect(toasted).not.toHaveBeenCalled();
    await click("Delete…");
    expect(bridge.remove).not.toHaveBeenCalled();
    await click("Cancel");
    await click("Delete…");
    await click("Delete Ann");
    expect(bridge.remove).toHaveBeenCalledWith("a");
    expect(screen.queryByRole("option", { name: "Ann" })).toBeNull();
  });

  it("renames the profile in use, in place", async () => {
    const bridge = fakeBridge({ profiles: [ann], activeId: "a" });
    install(bridge);
    render(<ProfileSettingsSection />);
    await settle();
    await click("Rename…");
    const name = screen.getByRole<HTMLInputElement>("textbox", { name: "Profile name" });
    expect(name.value).toBe("Ann");
    fireEvent.change(name, { target: { value: " Anna " } });
    await click("Save name");
    expect(bridge.rename).toHaveBeenCalledWith("a", "Anna");
    expect(screen.getByRole("option", { name: "Anna" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("offers export and delete only for a profile, and says what a profile is before the first", async () => {
    install(fakeBridge({ profiles: [], activeId: null }));
    render(<ProfileSettingsSection />);
    await settle();
    expect(screen.getByText(/^A profile keeps/)).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Profile name" })).toBeTruthy();
    for (const name of ["Export…", "Delete…", "New profile…"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("says when something failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const bridge = fakeBridge({ profiles: [], activeId: null });
    bridge.importProfile.mockRejectedValueOnce(new Error("not a profile"));
    install(bridge);
    render(<ProfileSettingsSection />);
    await settle();
    await click("Import profile…");
    expect(screen.getByRole("alert").textContent).toContain("profile");
    await click("Import profile…");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Show hints again", () => {
  it("is there only after a hint was used, and brings them back", () => {
    render(<ShowHintsAgain />);
    const button = () => screen.queryByRole("button", { name: "Show hints again" });
    expect(button()).toBeNull();
    act(() => markUsed("drag_from_port"));
    fireEvent.click(button() as HTMLElement);
    expect(useHints.getState().seenHints).toEqual([]);
    expect(button()).toBeNull();
  });
});
