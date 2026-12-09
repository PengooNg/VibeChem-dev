// SPDX-License-Identifier: GPL-3.0-or-later
// Component tests for ExecutionToolbar: accessible names, Auto-run toggle, Stop guard (T4.09b).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { useExecution } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";

import { ExecutionToolbar } from "./ExecutionToolbar";

afterEach(() => {
  cleanup();
  useExecution.setState({ autoRun: true, manualRunId: null, focusNodeRequest: null, error: null });
  useProject.setState({ project: null, save: null, error: null, checked: null });
  usePipeline.setState({ meta: null, nodes: [], edges: [] });
});

describe("ExecutionToolbar", () => {
  it("renders icon-only buttons with accessible names and toggles Auto-run", () => {
    const onFallbackRun = vi.fn();
    render(<ExecutionToolbar onFallbackRun={onFallbackRun} fallbackRunning={false} />);

    const runBtn = screen.getByRole("button", { name: "Run" });
    expect(runBtn.textContent).toBe("");
    fireEvent.click(runBtn);
    expect(onFallbackRun).toHaveBeenCalledTimes(1);

    expect(screen.getByRole("button", { name: "Run to selected" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(screen.getByRole("button", { name: "Run next block" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(screen.getByRole("button", { name: "Stop" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: /Pause/i })).toBeNull();

    const autoBtn = screen.getByRole("button", { name: "Auto-run light blocks: on" });
    expect(autoBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(autoBtn);
    expect(useExecution.getState().autoRun).toBe(false);
    expect(
      screen
        .getByRole("button", { name: "Auto-run light blocks: off" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("enables Stop only while a manual run is active", () => {
    useExecution.setState({ manualRunId: "run_manual_1" });
    render(<ExecutionToolbar onFallbackRun={vi.fn()} fallbackRunning={false} />);
    expect(screen.getByRole("button", { name: "Stop" }).hasAttribute("disabled")).toBe(false);
  });
});
