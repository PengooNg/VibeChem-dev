// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/update.test.tsx
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EMPTY } from "@/state/run";

import { runContextOf } from "./diagnosticsContext";
import { useUpdate } from "./update";
import { UpdateCheckSetting } from "./UpdateCheckSetting";
import { UpdateNotice } from "./UpdateNotice";

afterEach(() => {
  cleanup();
  useUpdate.setState({ status: null, dismissed: false, failed: null });
  delete window.vibechem;
  vi.restoreAllMocks();
});

function bridge(parts: Partial<NonNullable<Window["vibechem"]>>): void {
  window.vibechem = parts as NonNullable<Window["vibechem"]>;
}

describe("update notice", () => {
  it("names the newer version and opens the download page", async () => {
    const openDownloadPage = vi.fn(() => Promise.resolve());
    bridge({
      updateStatus: () => Promise.resolve({ enabled: true, newVersion: "0.2.0" }),
      openDownloadPage,
    });
    render(<UpdateNotice />);
    expect(await screen.findByText("VibeChem 0.2.0 is available.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open download page" }));
    expect(openDownloadPage).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows nothing without a newer version, or when the main process fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    bridge({ updateStatus: () => Promise.reject(new Error("no handler")) });
    const { container } = render(<UpdateNotice />);
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("shows the open error even when no newer version is known", () => {
    useUpdate.setState({ status: { enabled: true, newVersion: null }, failed: "open" });
    render(<UpdateNotice />);
    expect(screen.getByRole("alert").textContent).toContain("download page could not be opened");
  });

  it("shows the choice at once, while the main process is still asking GitHub", () => {
    bridge({ setUpdateCheck: () => new Promise<never>(() => undefined) });
    useUpdate.setState({ status: { enabled: false, newVersion: null } });
    render(<UpdateCheckSetting />);
    const box = screen.getByRole("switch");
    fireEvent.click(box);
    expect(box.getAttribute("aria-checked")).toBe("true");
  });

  it("switches the check off, and says so when that cannot be saved", async () => {
    const setUpdateCheck = vi.fn(() => Promise.resolve({ enabled: false, newVersion: null }));
    bridge({ setUpdateCheck });
    useUpdate.setState({ status: { enabled: true, newVersion: null } });
    render(<UpdateCheckSetting />);
    const box = screen.getByRole("switch", { name: /Check for updates daily/ });
    fireEvent.click(box);
    expect(setUpdateCheck).toHaveBeenCalledWith(false);
    await vi.waitFor(() => expect(box.getAttribute("aria-checked")).toBe("false"));

    vi.spyOn(console, "error").mockImplementation(() => undefined);
    bridge({ setUpdateCheck: () => Promise.reject(new Error("read-only disk")) });
    fireEvent.click(box);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(box.getAttribute("aria-checked")).toBe("false"); // back to what is saved
  });
});

describe("runContextOf", () => {
  it("lists the shown run and the running, failed and selected nodes once each", () => {
    const view = {
      ...EMPTY,
      hud: { ...EMPTY.hud, runId: "run_a", activeNodeId: "nd_1", failedNodeId: "nd_2" },
      nodes: { nd_2: { state: "error" as const, warning: false, stored: false } },
    };
    expect(runContextOf(view, ["nd_1", "nd_3"])).toEqual({
      run_ids: ["run_a"],
      node_ids: ["nd_1", "nd_2", "nd_3"],
    });
    expect(runContextOf(EMPTY, [])).toEqual({ run_ids: [], node_ids: [] });
  });
});
