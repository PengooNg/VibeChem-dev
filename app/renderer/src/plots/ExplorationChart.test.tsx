// SPDX-License-Identifier: GPL-3.0-or-later
// Click-to-toggle, additive Shift+drag selection, Escape clear and keyboard focus of ExplorationChart.
import { installCanvas } from "./testCanvas";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import "@/i18n";
import { usePipeline } from "@/state/pipeline";

import { ExplorationChart } from "./ExplorationChart";
import type { ExplorationChartSpec } from "./explorationCharts";
import { PlotSelectionProvider } from "./PlotSelectionProvider";

const spec: ExplorationChartSpec = {
  kind: "scatter",
  title: "Scores",
  xLabel: "x",
  yLabel: "y",
  summary: "Two points",
  x: Float64Array.from([5, 8]),
  y: Float64Array.from([5, 8]),
  readouts: [],
  xRange: [0, 10],
  yRange: [0, 10],
  points: [
    { row: 7, sampleId: "s7", x: 5, y: 5 },
    { row: 9, sampleId: "s9", x: 8, y: 8 },
  ],
};

const node = (id: string, blockId: string) => ({
  id,
  type: "library" as const,
  position: { x: 0, y: 0 },
  data: { blockId, params: {} },
});

const rows = () => usePipeline.getState().nodes[0]?.data.params?.["selected_rows"];

beforeEach(() => {
  installCanvas();
  usePipeline.setState({ nodes: [node("nd_1", "plot.scatter")], edges: [] });
});
afterEach(() => {
  cleanup();
  usePipeline.setState({ nodes: [], edges: [] });
});

describe("ExplorationChart selection", () => {
  it("is focusable and clears the selection with Escape", async () => {
    render(
      <PlotSelectionProvider nodeId="nd_1">
        <ExplorationChart spec={spec} />
      </PlotSelectionProvider>,
    );
    const chart = screen.getByRole("img", { name: "Scores" });
    expect(chart.tabIndex).toBe(0);
    await waitFor(() => {
      expect(chart.querySelector(".u-over")).not.toBeNull();
    });
    const over = chart.querySelector<HTMLElement>(".u-over");
    if (over === null) throw new Error("no plot");
    const value = (css: string) => Number.parseFloat(css) || 0;
    const left = value(over.style.left) + value(over.style.width) / 2;
    const top = value(over.style.top) + value(over.style.height) / 2;
    fireEvent.click(chart, { clientX: left, clientY: top });
    await waitFor(() => {
      expect(rows()).toBe("7");
    });
    // A click on the same point removes it again.
    fireEvent.click(chart, { clientX: left, clientY: top });
    await waitFor(() => {
      expect(rows()).toBeUndefined();
    });
    fireEvent.click(chart, { clientX: left, clientY: top });
    await waitFor(() => {
      expect(rows()).toBe("7");
    });
    fireEvent.keyDown(chart, { key: "Escape" });
    await waitFor(() => {
      expect(rows()).toBeUndefined();
    });
  });
});
