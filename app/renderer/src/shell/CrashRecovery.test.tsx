// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/shell/CrashRecovery.test.tsx
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CrashRecoveryBanner, EngineCrashNotice } from "./CrashRecoveryBanner";
import { ReportProblemModal } from "./ReportProblemModal";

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

describe("ReportProblemModal", () => {
  const DIAGNOSTICS = '{\n  "app_version": "0.2.0"\n}';
  let network: ReturnType<typeof vi.fn>[];

  beforeEach(() => {
    network = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    const [fetchFn, socket, xhr, beacon] = network;
    vi.stubGlobal("fetch", fetchFn);
    vi.stubGlobal("WebSocket", socket);
    vi.stubGlobal("XMLHttpRequest", xhr);
    vi.stubGlobal("navigator", { sendBeacon: beacon, userAgent: navigator.userAgent });
  });

  const type = (label: string, value: string) => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  };
  const preview = () => screen.getByTestId("report-preview").textContent;

  it("shows exactly the text that is shared, with no path or file name, and sends nothing", async () => {
    const openReport = vi.fn(() => Promise.resolve({ complete: true }));
    bridge({ reportDiagnostics: () => Promise.resolve(DIAGNOSTICS), openReport });
    render(<ReportProblemModal open onClose={vi.fn()} />);
    type(
      "What went wrong, in one sentence",
      "PLS stops on C:\\Users\\Jane Doe\\My Data\\patient 17.csv",
    );
    type(
      "What did you do before it happened?",
      [
        "1. Open /home/hanako/lab notes/run",
        '2. Load "patient 17.csv" and sample.0',
        "3. Open \\\\server\\share\\hanako and data\\patient_17.xlsx",
        "4. See file:///Users/hanako/a b",
        "See https://github.com/PengooNg/VibeChem and/or retry.",
        "5. In lab\\hanako\\run",
      ].join("\n"),
    );
    await vi.waitFor(() => expect(preview()).toContain("app_version"));

    const body = [
      "## What did you do before it happened?",
      "1. Open [path]",
      "2. Load [file] and [file]",
      "3. Open [path]",
      "4. See [path]",
      "See https://github.com/PengooNg/VibeChem and/or retry.",
      "5. In [path]",
      "",
      "## Diagnostics",
      "```json",
      DIAGNOSTICS,
      "```",
    ].join("\n");
    expect(preview()).toBe(`PLS stops on [path]\n\n${body}`);

    fireEvent.click(screen.getByRole("button", { name: "Report on GitHub" }));
    fireEvent.click(screen.getByRole("button", { name: "Report by email" }));
    const shared = expect.objectContaining({ title: "PLS stops on [path]", body }) as unknown;
    expect(openReport.mock.calls).toEqual([
      ["github", shared],
      ["email", shared],
    ]);
    const sent = JSON.stringify(openReport.mock.calls);
    for (const secret of ["Jane", "Doe", "hanako", "patient", ".csv", "sample.0", "server"]) {
      expect(sent).not.toContain(secret);
    }
    for (const request of network) expect(request).not.toHaveBeenCalled();
  });

  it("shows the preview without opening anything, and offers to attach a screenshot", async () => {
    bridge({ reportDiagnostics: () => Promise.resolve(DIAGNOSTICS) });
    render(<ReportProblemModal open onClose={vi.fn()} />);
    type("What went wrong, in one sentence", "x");
    expect(document.querySelector("details")).toBeNull();
    await vi.waitFor(() => expect(preview()).toContain("app_version"));
    const shot = screen.getByRole("switch", { name: "I will attach a screenshot" });
    expect(shot.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(shot);
    expect(shot.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(/VibeChem does not take or send it/)).toBeDefined();
    expect(preview()).toContain("## Screenshot\nI will attach a screenshot.");
  });

  it("copies the diagnostics", async () => {
    let copied = "";
    document.execCommand = vi.fn(() => {
      const event = new Event("copy") as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { setData: (_type: string, text: string) => (copied = text) },
      });
      document.dispatchEvent(event);
      return true;
    });
    bridge({ reportDiagnostics: () => Promise.resolve(DIAGNOSTICS) });
    render(<ReportProblemModal open onClose={vi.fn()} />);
    const button = screen.getByRole("button", { name: "Copy diagnostics" });
    await vi.waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button);
    expect(copied).toBe(DIAGNOSTICS);
    expect(screen.getByRole("status").textContent).toContain("Diagnostics copied");
  });

  it("says when the link could not hold the text, or could not be opened", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const openReport = vi
      .fn()
      .mockResolvedValueOnce({ complete: false })
      .mockRejectedValueOnce(new Error("no mail program"));
    bridge({ reportDiagnostics: () => Promise.resolve(DIAGNOSTICS), openReport });
    render(<ReportProblemModal open onClose={vi.fn()} />);
    type("What went wrong, in one sentence", "x");
    const github = screen.getByRole("button", { name: "Report on GitHub" });
    await vi.waitFor(() => expect(github.hasAttribute("disabled")).toBe(false));
    fireEvent.click(github);
    expect(await screen.findByText(/text was too long to take over whole/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Report by email" }));
    expect((await screen.findByRole("alert")).textContent).toContain("did not open");
  });

  it("still lets the user report when the diagnostics cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    bridge({ reportDiagnostics: () => Promise.reject(new Error("no handler")) });
    render(<ReportProblemModal open onClose={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toContain("diagnostics could not");
    type("What went wrong, in one sentence", "x");
    expect(preview()).not.toContain("## Diagnostics");
    const github = screen.getByRole("button", { name: "Report on GitHub" });
    expect(github.hasAttribute("disabled")).toBe(false);
    expect(screen.getByRole("button", { name: "Copy diagnostics" }).hasAttribute("disabled")).toBe(
      true,
    );
  });
});
