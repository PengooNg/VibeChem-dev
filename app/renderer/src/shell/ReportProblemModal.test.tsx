// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/shell/ReportProblemModal.test.tsx — what "Report a problem" shows and shares.
import "@/i18n";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { recordLastError, useLastError } from "@/state/lastError";

import { ReportProblemModal } from "./ReportProblemModal";

function bridge(parts: Record<string, unknown>): void {
  window.vibechem = parts as unknown as NonNullable<Window["vibechem"]>;
}

afterEach(() => {
  cleanup();
  delete window.vibechem;
  useLastError.setState({ error: null });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
    type("Summary", "PLS stops on C:\\Users\\Jane Doe\\My Data\\patient 17.csv");
    type(
      "Steps to reproduce",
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
      "## Steps to reproduce",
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

    fireEvent.click(screen.getByRole("button", { name: "Open GitHub issue" }));
    fireEvent.click(screen.getByRole("button", { name: "Email" }));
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
    type("Summary", "x");
    // The technical text is folded away until it is asked for.
    expect(document.querySelector("details")?.open).toBe(false);
    expect(screen.getByText("Technical diagnostics (preview)")).toBeDefined();
    await vi.waitFor(() => expect(preview()).toContain("app_version"));
    const shot = screen.getByRole("switch", { name: "I will attach a screenshot" });
    expect(shot.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(shot);
    expect(shot.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(/VibeChem does not take or send it/)).toBeDefined();
    expect(preview()).toContain("## Screenshot\nI will attach a screenshot.");
  });

  it("copies the whole report, not only the diagnostics", async () => {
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
    type("Summary", "x");
    const button = screen.getByRole("button", { name: "Copy report" });
    await vi.waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button);
    expect(copied).toBe(preview());
    expect(copied).toContain("## Steps to reproduce");
    expect(copied).toContain(DIAGNOSTICS);
    expect(screen.getByRole("status").textContent).toContain("Report copied");
  });

  it("says when the link could not hold the text, or could not be opened", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const openReport = vi
      .fn()
      .mockResolvedValueOnce({ complete: false })
      .mockRejectedValueOnce(new Error("no mail program"));
    bridge({ reportDiagnostics: () => Promise.resolve(DIAGNOSTICS), openReport });
    render(<ReportProblemModal open onClose={vi.fn()} />);
    type("Summary", "x");
    const github = screen.getByRole("button", { name: "Open GitHub issue" });
    await vi.waitFor(() => expect(github.hasAttribute("disabled")).toBe(false));
    fireEvent.click(github);
    expect(await screen.findByText(/exceeded the URL length limit/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Email" }));
    expect((await screen.findByRole("alert")).textContent).toContain("did not open");
  });

  it("still lets the user report when the diagnostics cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    bridge({ reportDiagnostics: () => Promise.reject(new Error("no handler")) });
    render(<ReportProblemModal open onClose={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toContain("diagnostics could not");
    type("Summary", "x");
    expect(preview()).not.toContain("## Diagnostics");
    const github = screen.getByRole("button", { name: "Open GitHub issue" });
    expect(github.hasAttribute("disabled")).toBe(false);
    expect(screen.getByRole("button", { name: "Copy report" }).hasAttribute("disabled")).toBe(
      false,
    );
  });

  it("attaches the captured error by itself, shows it first, and without a path", async () => {
    const openReport = vi.fn(() => Promise.resolve({ complete: true }));
    bridge({ reportDiagnostics: () => Promise.resolve(DIAGNOSTICS), openReport });
    recordLastError(
      new Error("cannot write C:\\Users\\Jane\\out.pdf"),
      "report_export.save",
      "No.",
    );
    render(<ReportProblemModal open onClose={vi.fn()} />);
    const card = screen.getByRole("region", { name: "Captured error" });
    expect(card.textContent).toContain("No.");
    expect(card.textContent).toContain("Error · cannot write [path]");
    expect(card.textContent).toContain("Already included in your report.");
    expect(card.compareDocumentPosition(screen.getByLabelText("Summary"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    type("Summary", "x");
    await vi.waitFor(() => expect(preview()).toContain("app_version"));
    expect(preview()).toContain("## Captured error\nreport_export.save · ");
    expect(preview()).not.toContain("Jane");
    fireEvent.click(screen.getByRole("button", { name: "Email" }));
    expect(JSON.stringify(openReport.mock.calls)).toContain("cannot write [path]");
    expect(JSON.stringify(openReport.mock.calls)).not.toContain("Jane");
  });

  it("shows no card while nothing has failed", () => {
    bridge({});
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<ReportProblemModal open onClose={vi.fn()} />);
    expect(screen.queryByRole("region", { name: "Captured error" })).toBeNull();
  });
});
