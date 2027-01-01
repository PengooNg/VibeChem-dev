// SPDX-License-Identifier: GPL-3.0-or-later
// Click-to-toggle, additive Shift+drag selection, Escape clear and keyboard focus of ExplorationChart.
import { drawn, installCanvas } from "./testCanvas";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import "@/i18n";
import { usePipeline } from "@/state/pipeline";
import { useViewState } from "@/state/viewState";

import { ExplorationChart } from "./ExplorationChart";
import type { ExplorationChartSpec } from "./explorationCharts";
import { PlotSelectionProvider } from "./PlotSelectionProvider";
import { ScatterPlot } from "./ScatterPlot";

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

describe("the zoom of a plot", () => {
  const values = Float64Array.from([3, 1, 2]);
  const column = { name: "y", measured: values, predicted: values, residual: values };
  const plots = {
    "exploration chart": <ExplorationChart spec={spec} viewKey="plots:a" />,
    "predicted against measured": (
      <ScatterPlot
        kind="pred_vs_meas"
        sampleIds={["a", "b", "c"]}
        repeats={[0, 0, 0]}
        column={column}
        viewKey="plots:a"
      />
    ),
  };
  const saved = () =>
    useViewState.getState().views["plots:a:zoom"]?.["view"] as
      { x: [number, number]; y: [number, number] } | undefined;

  afterEach(() => {
    useViewState.getState().reset();
  });

  // A pop-out window that closes unmounts nothing: what is written down only then is lost.
  it.each(Object.entries(plots))("is written down while the %s is on screen", async (_n, plot) => {
    const { container, unmount } = render(plot);
    await waitFor(() => {
      expect(saved()).toBeDefined();
    });
    const all = saved();
    const over = container.querySelector<HTMLElement>(".u-over");
    if (over === null || all === undefined) throw new Error("no plot");
    fireEvent.wheel(over, { deltaY: -100 });
    await waitFor(() => {
      expect(saved()?.x).not.toEqual(all.x);
    });
    const zoomed = saved();
    unmount();
    render(plot);
    await waitFor(() => {
      expect(document.querySelector(".u-over")).not.toBeNull();
    });
    expect(saved()).toEqual(zoomed);
  });

  it("goes back without the other choices of the plot", async () => {
    useViewState.getState().setView("plots:a", { pcXChoice: 3 });
    const { container } = render(plots["exploration chart"]);
    await waitFor(() => {
      expect(container.querySelector(".u-over")).not.toBeNull();
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }));
    expect(useViewState.getState().views["plots:a"]).toEqual({ pcXChoice: 3 });
  });
});

describe("the palette of a plot", () => {
  const colour = { kind: "category" as const, name: "Cultivar", categories: ["A", "B"] };
  const grouped: ExplorationChartSpec = {
    ...spec,
    points: spec.points?.map((point, i) => ({ ...point, colour: i })) ?? [],
    colour,
    legend: ["A", "B"],
  };

  afterEach(() => {
    useViewState.getState().reset();
  });

  it("is offered beside what the plot colours by, paints it again, and is kept", async () => {
    const view = <ExplorationChart spec={grouped} viewKey="plots:a" />;
    const { container, unmount } = render(view);
    await waitFor(() => {
      expect(container.querySelector(".u-over")).not.toBeNull();
    });
    drawn.clear();
    fireEvent.change(screen.getByLabelText("Palette"), { target: { value: "tableau10" } });
    await waitFor(() => {
      expect(drawn.fills).toContain("#4E79A7");
    });
    unmount();
    render(view);
    expect(screen.getByLabelText<HTMLSelectElement>("Palette").value).toBe("tableau10");
  });

  it("gives way to a new palette in the settings of the block", () => {
    const styled = (palette: "okabe_ito" | "plasma") => (
      <ExplorationChart spec={{ ...grouped, style: { palette } }} viewKey="plots:a" />
    );
    const { rerender } = render(styled("okabe_ito"));
    fireEvent.change(screen.getByLabelText("Palette"), { target: { value: "greys" } });
    rerender(styled("plasma"));
    expect(screen.getByLabelText<HTMLSelectElement>("Palette").value).toBe("plasma");
  });

  it("offers a number only scales, and shows which value has which colour", () => {
    const scale = { kind: "continuous" as const, name: "protein", min: 9, max: 15 };
    const { container } = render(<ExplorationChart spec={{ ...grouped, colour: scale }} />);
    const offered = [...screen.getByLabelText<HTMLSelectElement>("Palette").options];
    expect(offered.map(({ value }) => value)).not.toContain("okabe_ito");
    expect(container.querySelector("[data-colour-scale]")?.textContent).toMatch(/protein9.*15/);
  });

  it("is not offered where there is one colour", () => {
    render(<ExplorationChart spec={spec} />);
    expect(screen.queryByLabelText("Palette")).toBeNull();
  });
});
