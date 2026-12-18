// SPDX-License-Identifier: GPL-3.0-or-later
// When the metrics in the output preview are marked as out of date (T5.05c).
import "@/i18n";

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useProject } from "@/state/project";
import { EMPTY_HUD, useRun } from "@/state/run";

import { OutputPreview } from "./OutputPreview";

// uPlot needs a real canvas; the e2e tests cover drawing.
vi.mock("@/plots/SpectraOutput", () => ({ SpectraOutput: () => null }));
vi.mock("@/plots/ValidationPlots", () => ({
  ValidationPlots: ({ resultKey }: { resultKey: string }) => (
    <div data-testid="validation-plots">{resultKey}</div>
  ),
}));

const outputs = vi.hoisted(() => ({
  error: null as Error | null,
  fetching: false,
  metrics: { rmsecv: 1 } as Record<string, number>,
}));
vi.mock("./useNodeOutputs", () => ({
  useNodeOutputs: () => ({
    ready: true,
    error: outputs.error,
    fetching: outputs.fetching,
    list: [
      {
        port_id: "results",
        port_type: "Results",
        result_key: "res_1",
        summary: { kind: "nested_cv", y_unit: null, leakage_safe: true, metrics: outputs.metrics },
      },
    ],
  }),
}));

const done = { nd_1: { state: "done" as const, warning: false, stored: true } };
const note = () => screen.queryByText(/out of date/);

afterEach(() => {
  cleanup();
  useRun.setState({ nodes: {}, hud: EMPTY_HUD });
  useProject.setState({ checked: null });
  outputs.error = null;
  outputs.fetching = false;
  outputs.metrics = { rmsecv: 1 };
});

describe("OutputPreview", () => {
  it("marks the metrics when the engine lists the block as stale (a rewired input)", () => {
    useRun.setState({ nodes: done });
    render(<OutputPreview nodeId="nd_1" />);
    expect(note()).toBeNull();
    act(() => {
      useProject.setState({
        checked: { valid: false, leakageSafe: false, staleNodes: ["nd_1"], issues: [] },
      });
    });
    expect(note()).not.toBeNull();
  });

  it("marks them while a run is going or the new numbers are not here yet", () => {
    useRun.setState({ nodes: done, hud: { ...EMPTY_HUD, kind: "running" } });
    render(<OutputPreview nodeId="nd_1" />);
    expect(note()).not.toBeNull();
    cleanup();
    useRun.setState({ hud: EMPTY_HUD });
    outputs.fetching = true;
    render(<OutputPreview nodeId="nd_1" />);
    expect(note()).not.toBeNull();
  });

  it("says that the outputs could not be read", () => {
    useRun.setState({ nodes: done });
    outputs.error = new Error("boom");
    render(<OutputPreview nodeId="nd_1" />);
    expect(screen.getByRole("alert").textContent).toBe(
      "Cannot reach the engine. Check that it is running.",
    );
    expect(note()).not.toBeNull();
  });

  it("mounts validation plots for regression results and hides them for classification results", () => {
    useRun.setState({ nodes: done });
    render(<OutputPreview nodeId="nd_1" />);
    expect(screen.getByTestId("validation-plots").textContent).toBe("res_1");
    cleanup();
    outputs.metrics = { accuracy_cv: 0.92 };
    render(<OutputPreview nodeId="nd_1" />);
    expect(screen.queryByTestId("validation-plots")).toBeNull();
  });
});
