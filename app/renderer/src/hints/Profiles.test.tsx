// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/Profiles.test.tsx — the start-screen line and Settings → Profile
// (plan_phase7.md §3.3), against a fake of the preload bridge.
import "@/i18n";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bindHints, markUsed, useHints } from "./hintsState";
import { ProfileMenu } from "./ProfileMenu";
import { ProfileSettingsSection, ShowHintsAgain } from "./ProfileSettingsSection";
import { emptySettings, type ProfileList, type ProfilesBridge, useProfiles } from "./profilesState";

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
    exportProfile: vi.fn(() => Promise.resolve()),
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

  it("creates a profile from one line and then goes away", async () => {
    const bridge = fakeBridge({ profiles: [], activeId: null });
    install(bridge);
    const { container } = render(<ProfileMenu />);
    await settle();
    await click("Shared computer? Create a profile.");
    const create = screen.getByRole("button", { name: "Create" });
    expect((create as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Profile name" }), {
      target: { value: "  Raman  " },
    });
    await click("Create");
    expect(bridge.create).toHaveBeenCalledWith("Raman");
    expect(container.textContent).toBe("");
  });

  it("is absent when profiles exist", async () => {
    install(fakeBridge({ profiles: [ann], activeId: null }));
    const { container } = render(<ProfileMenu />);
    await settle();
    expect(container.textContent).toBe("");
  });
});

describe("Settings → Profile", () => {
  const select = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Active profile" });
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

  it("imports, exports and removes after a second click", async () => {
    const bridge = fakeBridge({ profiles: [ann], activeId: "a" });
    install(bridge);
    render(<ProfileSettingsSection />);
    await settle();
    await click("Import");
    expect(screen.getByRole("option", { name: "Imported" })).toBeTruthy();
    await click("Export");
    expect(bridge.exportProfile).toHaveBeenCalledWith("a");
    await click("Remove");
    expect(bridge.remove).not.toHaveBeenCalled();
    await click("Cancel");
    await click("Remove");
    await click("Remove Ann");
    expect(bridge.remove).toHaveBeenCalledWith("a");
    expect(screen.queryByRole("option", { name: "Ann" })).toBeNull();
  });

  it("has nothing to export or remove with no profile", async () => {
    install(fakeBridge({ profiles: [], activeId: null }));
    render(<ProfileSettingsSection />);
    await settle();
    for (const name of ["Export", "Remove"]) {
      expect(screen.getByRole<HTMLButtonElement>("button", { name }).disabled).toBe(true);
    }
  });

  it("says when something failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const bridge = fakeBridge({ profiles: [], activeId: null });
    bridge.importProfile.mockRejectedValueOnce(new Error("not a profile"));
    install(bridge);
    render(<ProfileSettingsSection />);
    await settle();
    await click("Import");
    expect(screen.getByRole("alert").textContent).toContain("profile");
    await click("Import");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Show hints again", () => {
  it("is off until a hint was used, and then brings them back", () => {
    render(<ShowHintsAgain />);
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Show hints again" });
    expect(button.disabled).toBe(true);
    act(() => markUsed("drag_from_port"));
    fireEvent.click(button);
    expect(useHints.getState().seenHints).toEqual([]);
    expect(button.disabled).toBe(true);
  });
});
