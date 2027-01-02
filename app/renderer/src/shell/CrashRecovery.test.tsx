// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/shell/CrashRecovery.test.tsx
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CrashRecoveryBanner, EngineCrashNotice } from "./CrashRecoveryBanner";

const OFFER = {
  lastProjectPath: "/projects/a",
  lastPipelineId: "ppl_1",
  autosaveSnapshotPath: null,
  crashedAt: "2026-12-23T01:02:03.000Z",
  automatic: false,
};

function bridge(parts: Record<string, unknown>): void {
  window.vibechem = parts as unknown as NonNullable<Window["vibechem"]>;
}

afterEach(() => {
  cleanup();
  delete window.vibechem;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("CrashRecoveryBanner", () => {
  it("asks after an unclean exit, and restores when the user says so", async () => {
    const onRestore = vi.fn();
    const dismissRecovery = vi.fn(() => Promise.resolve());
    bridge({ recoveryStatus: () => Promise.resolve(OFFER), dismissRecovery });
    render(<CrashRecoveryBanner onRestore={onRestore} />);
    expect(
      await screen.findByText("VibeChem closed unexpectedly. Restore your work?"),
    ).toBeTruthy();
    expect(onRestore).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Restore my work" }));
    await vi.waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(onRestore).toHaveBeenCalledExactlyOnceWith(OFFER);
    expect(dismissRecovery).toHaveBeenCalledOnce();
  });

  it("forgets the offer when the user dismisses it", async () => {
    const onRestore = vi.fn();
    const dismissRecovery = vi.fn(() => Promise.resolve());
    bridge({ recoveryStatus: () => Promise.resolve(OFFER), dismissRecovery });
    render(<CrashRecoveryBanner onRestore={onRestore} />);
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(dismissRecovery).toHaveBeenCalledOnce();
    expect(onRestore).not.toHaveBeenCalled();
  });

  it("restores by itself, once, in a window that was reloaded after a crash", async () => {
    const onRestore = vi.fn();
    const automatic = { ...OFFER, automatic: true };
    bridge({
      recoveryStatus: () => Promise.resolve(automatic),
      dismissRecovery: () => Promise.resolve(),
    });
    render(
      <StrictMode>
        <CrashRecoveryBanner onRestore={onRestore} />
      </StrictMode>,
    );
    expect(await screen.findByText("Your work is back after an unexpected stop.")).toBeTruthy();
    expect(onRestore).toHaveBeenCalledExactlyOnceWith(automatic);
  });

  it("keeps the offer and says so when the restore fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const dismissRecovery = vi.fn(() => Promise.resolve());
    bridge({ recoveryStatus: () => Promise.resolve(OFFER), dismissRecovery });
    render(<CrashRecoveryBanner onRestore={() => Promise.reject(new Error("gone"))} />);
    fireEvent.click(await screen.findByRole("button", { name: "Restore my work" }));
    expect((await screen.findByRole("alert")).textContent).toContain("could not be restored");
    expect(screen.getByRole("button", { name: "Restore my work" })).toBeTruthy();
    expect(dismissRecovery).not.toHaveBeenCalled();
  });

  it.each([
    ["nothing to restore", null],
    ["a value that is not an offer", "x"],
  ])("shows nothing for %s", async (_name, answer) => {
    const recoveryStatus = vi.fn(() => Promise.resolve(answer));
    bridge({ recoveryStatus });
    const { container } = render(<CrashRecoveryBanner onRestore={vi.fn()} />);
    await vi.waitFor(() => expect(recoveryStatus).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});

describe("EngineCrashNotice", () => {
  const crash = {
    crashedNodeId: "nd_1",
    crashedBlockName: "PLS",
    crashCountForNode: 1,
    locked: false,
  };

  it("names the block and offers to run it again", () => {
    const onRunAgain = vi.fn();
    render(<EngineCrashNotice crash={crash} onRunAgain={onRunAgain} onDismiss={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toContain("stopped unexpectedly in PLS");
    fireEvent.click(screen.getByRole("button", { name: "Run again" }));
    expect(onRunAgain).toHaveBeenCalledExactlyOnceWith("nd_1");
  });

  it("offers no run for a locked block", () => {
    render(
      <EngineCrashNotice
        crash={{ ...crash, crashCountForNode: 2, locked: true }}
        onRunAgain={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain("PLS is locked");
    expect(screen.queryByRole("button", { name: "Run again" })).toBeNull();
  });
});
