// SPDX-License-Identifier: GPL-3.0-or-later
// What a plot block asks for beside its data: point sizes, notches, the Style section, and rows selected
// by brushing. The figures have the fields of the blocks' `to_dict()` and go through `figureCharts`.
import { drawn, installCanvas } from "./testCanvas";

import { cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { TFunction } from "i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18next from "@/i18n";
import { usePipeline } from "@/state/pipeline";
import { figureCharts, type FigureData } from "@/viewers/figure";
import { FigureViewer } from "@/viewers/FigureViewer";

import { ExplorationChart } from "./ExplorationChart";
import { createExplorationChart, type ExplorationChartSpec, pointRadii } from "./explorationCharts";
import { chartStyleOf, withFigureDetails } from "./figureStyle";
import { HeatmapCanvas } from "./HeatmapCanvas";
import { paletteColour } from "./palette";
import { PlotSelectionProvider } from "./PlotSelectionProvider";
import { parseRows } from "./selectedRows";
import { Stage8PlotRenderer } from "./Stage8PlotRenderer";

const t = ((key: string, options?: Record<string, unknown>) =>
  i18next.t(key, options)) as unknown as TFunction;
const host = document.createElement("div");
const cleanups: (() => void)[] = [];

/** `StyleParams` as every block sends it when the user changed nothing. */
const STYLE = {
  font: "sans-serif",
  font_size: 8,
  palette: "okabe_ito",
  legend_position: "right",
  legend_size: 8,
  title_distance: 6,
};
type Figure = FigureData & { style?: unknown };
const figure = (kind: string, series: object[], encodings: object = {}, style = {}): Figure => ({
  kind,
  title: "",
  series: series as Figure["series"],
  encodings: encodings as Record<string, unknown>,
  style: { ...STYLE, ...style },
  axis_labels: { x: { text: "x" }, y: { text: "y" } },
});
const charts = (data: Figure) => withFigureDetails(figureCharts(data, t), data);
function specOf(data: Figure, at = 0): ExplorationChartSpec {
  const chart = charts(data)[at];
  if (chart?.type !== "chart") throw new Error("not a cartesian chart");
  return chart.spec;
}
const points = (size: (number | null)[] | null, rest = {}) => ({
  type: "points",
  panel: 0,
  name: "",
  x: [1, 2, 3],
  y: [1, 2, 3],
  rows: [10, 11, 12],
  color: null,
  size,
  labels: null,
  ...rest,
});
const box = (name: string, rest = {}) => ({
  type: "box",
  panel: 0,
  name,
  n: 9,
  q1: 2,
  median: 3,
  q3: 4,
  whisker_low: 1,
  whisker_high: 5,
  mean: 3,
  notch_low: 2.5,
  notch_high: 3.5,
  outliers: [],
  ...rest,
});

function draw(spec: ExplorationChartSpec, options = {}) {
  drawn.clear();
  const chart = createExplorationChart(host, spec, { width: 900, height: 400 }, vi.fn(), options);
  cleanups.push(chart.destroy);
  chart.plot.batch(() => undefined);
  return chart;
}

beforeEach(installCanvas);
afterEach(() => {
  for (const done of cleanups.splice(0)) done();
  cleanup();
  usePipeline.setState({ nodes: [], edges: [], execGroups: [], groups: [] });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("point sizes", () => {
  it("grow with the value by area, and stay between a smallest and a largest point", () => {
    const at = (size: number) => ({ row: 0, sampleId: "", x: 0, y: 0, size });
    const [small = 0, middle = 0, large = 0] = pointRadii([at(0), at(5), at(10)], {
      min: 0,
      max: 10,
    });
    expect([small, large]).toEqual([2.5, 10]);
    expect(middle ** 2).toBeCloseTo((small ** 2 + large ** 2) / 2);
    // Outside the range, all the same, missing, and a span too large for a number.
    expect(pointRadii([at(-9), at(99)], { min: 0, max: 10 })).toEqual(Float64Array.from([2.5, 10]));
    expect(pointRadii([at(7)], { min: 7, max: 7 })[0]).toBe(3.25);
    expect(pointRadii([at(Number.NaN)], { min: 0, max: 1 })[0]).toBeNaN();
    const huge = pointRadii([at(-1.7e308), at(1.7e308)], { min: -1.7e308, max: 1.7e308 });
    expect(Array.from(huge)).toEqual([2.5, 10]);
  });

  it("are drawn from `size_by`, the large points first, and read out", () => {
    const spec = specOf(figure("scatter", [points([1, 9, null])], { size_by: "protein" }));
    draw(spec);
    expect(new Set(drawn.radii)).toEqual(new Set([10, 3.25, 2.5]));
    expect(drawn.radii[0]).toBe(10);
    // The point without a size is a ring: two fills for three points.
    expect(drawn.radii.length).toBe((drawn.fills.length / 2) * 3);
    expect(spec.readouts[1]?.values).toContainEqual(["protein", "9"]);
    expect(spec.readouts[2]?.values).toContainEqual(["protein", "–"]);
  });

  it("have one scale for all panels, and are left alone without `size_by`", () => {
    const both = figure("scatter", [points([1, 1, 1]), points([9, 9, 9], { panel: 1 })], {
      size_by: "protein",
    });
    expect(specOf(both, 0).size).toMatchObject({ min: 1, max: 9 });
    draw(specOf(both, 1));
    expect(new Set(drawn.radii)).toEqual(new Set([10]));
    draw(specOf(figure("scatter", [points(null)])));
    expect(new Set(drawn.radii)).toEqual(new Set([3.25]));
  });
});

describe("notched boxes", () => {
  it("narrow to a waist at the median, between the ends of the block's interval", () => {
    const spec = specOf(figure("box", [box("a")], { notch: true }));
    expect(spec.boxes?.[0]?.notch).toEqual([2.5, 3.5]);
    const { plot } = draw(spec);
    const y = (value: number) => plot.valToPos(value, "y", true);
    const left = plot.valToPos(-0.24, "x", true);
    const right = plot.valToPos(0.24, "x", true);
    const waist = (right - left) / 4;
    expect(drawn.corners).toEqual(
      expect.arrayContaining([
        [left, y(2.5)],
        [left + waist, y(3)],
        [left, y(3.5)],
        [right - waist, y(3)],
      ]),
    );
  });

  it("are plain without `notch`, and keep an interval that passes the whiskers in sight", () => {
    expect(specOf(figure("box", [box("a")], { notch: false })).boxes?.[0]?.notch).toBeUndefined();
    const wide = figure("box", [box("a", { notch_low: -4, notch_high: 9 })], { notch: true });
    expect(specOf(wide).yRange).toEqual([-4, 9]);
    // The axis a combined figure shares stays as it is.
    const limits = { y: [0, 6] as [number, number] };
    const [shared] = withFigureDetails(figureCharts(wide, t, limits), wide, limits);
    expect(shared?.type === "chart" && shared.spec.yRange[1]).toBeLessThan(7);
  });
});

describe("the Style section", () => {
  const groups = () => [points(null, { name: "a" }), points(null, { name: "b" })];
  const drawWith = (style: object) => {
    const chart = draw(specOf(figure("scatter", groups(), { color_by: "batch" }, style)));
    return { chart, fonts: new Set(drawn.fonts), fills: new Set(drawn.fills) };
  };

  it("keeps the app's look for the values a block starts with", () => {
    const spec = specOf(figure("scatter", groups(), { color_by: "batch" }));
    draw({ ...spec, style: {} });
    const before = { fonts: new Set(drawn.fonts), fills: new Set(drawn.fills) };
    const { fonts, fills } = drawWith({});
    expect({ fonts, fills }).toEqual(before);
  });

  it("changes the font, its size, the colours and the distance of the axis titles", () => {
    expect([...drawWith({ font_size: 16 }).fonts][0]).toMatch(/^24px /);
    expect([...drawWith({ font: "monospace" }).fonts][0]).toMatch(/monospace/);
    for (const palette of ["tableau10", "viridis", "greys"] as const) {
      const { fills } = drawWith({ palette });
      expect(fills).toEqual(new Set([0, 1].map((i) => paletteColour(palette, i, 2))));
    }
    const bottom = (chart: ReturnType<typeof draw>) => chart.plot.bbox.height;
    const near = bottom(drawWith({ title_distance: 0 }).chart);
    expect(near).toBeGreaterThan(bottom(drawWith({ title_distance: 40 }).chart));
  });

  it("recolours a chart without groups too", () => {
    draw(specOf(figure("scatter", [points(null)], {}, { palette: "tableau10" })));
    expect(new Set(drawn.fills)).toEqual(new Set(["#4E79A7"]));
  });

  it("puts the legend where it is asked for, in its own size", () => {
    const show = (style: object) => {
      cleanup();
      const spec = specOf(figure("scatter", groups(), { color_by: "batch" }, style));
      return render(<ExplorationChart spec={spec} />).container.querySelector<HTMLElement>(
        "[data-legend]",
      );
    };
    for (const legend_position of ["right", "bottom", "top", "inside"]) {
      expect(show({ legend_position })?.dataset["legend"]).toBe(legend_position);
    }
    expect(show({ legend_position: "none" })).toBeNull();
    expect(show({ legend_size: 16 })?.style.fontSize).toBe("1.5rem");
  });

  it("reaches the charts the result viewer draws", () => {
    const data = figure("scatter", groups(), { color_by: "batch" }, { legend_size: 16 });
    const { container } = render(<FigureViewer figure={data} />);
    expect(container.querySelector<HTMLElement>("[data-legend]")?.style.fontSize).toBe("1.5rem");
  });

  it("reaches heat maps and biplots", () => {
    const style = { font_size: 16, palette: "greys", legend_position: "none" };
    const heat = figure(
      "heatmap",
      [{ type: "heatmap", panel: 0, x: ["a", "b"], y: ["s"], z: [[1, 2]] }],
      {},
      style,
    );
    const [map] = charts(heat);
    if (map?.type !== "heatmap") throw new Error("not a heat map");
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
    drawn.clear();
    render(<HeatmapCanvas model={map.model} />);
    expect(drawn.fonts[0]).toMatch(/^24px /);
    expect(drawn.texts).not.toContain(map.model.valueLabel);

    const [chart] = charts(figure("linear_projection", [points(null)], {}, style));
    if (chart?.type !== "biplot") throw new Error("not a biplot");
    expect(chart.data.style).toMatchObject({ palette: "greys" });
    expect(chart.data.points.map((p) => p.row)).toEqual([10, 11, 12]);
  });

  it("lets nothing of a project file into a font or a CSS value", () => {
    expect(
      chartStyleOf({
        font: "x; background: url(http://example.com)",
        font_size: 1e9,
        palette: "__proto__",
        legend_position: "constructor",
        legend_size: "8rem",
        title_distance: Number.NaN,
      }),
    ).toEqual({ fontSize: 24 });
    expect(chartStyleOf(null)).toEqual({});
    expect(chartStyleOf("serif")).toEqual({});
  });
});

describe("text of a project file", () => {
  it("stays text in titles, legends and read-outs", () => {
    const evil = '<img src=x onerror="alert(1)">';
    const data = figure(
      "scatter",
      [points(null, { name: evil }), points(null, { name: "b" })],
      { color_by: evil },
      {},
    );
    const { container } = render(<ExplorationChart spec={{ ...specOf(data), title: evil }} />);
    expect(container.querySelector("img[src]")).toBeNull();
    expect(container.querySelector("[data-legend]")?.textContent).toContain(evil);
  });
});

describe("brushing", () => {
  const node = (blockId: string, params = {}) => ({
    id: "nd_1",
    type: "library" as const,
    position: { x: 0, y: 0 },
    data: { blockId, params },
  });
  const rowsOf = () => usePipeline.getState().nodes[0]?.data.params?.["selected_rows"];
  const steps = () => usePipeline.temporal.getState().pastStates.length;

  it("gives the rows of the points in the box, each once", () => {
    const repeated = points(null, { rows: [10, 12, 12] });
    const onBrush = vi.fn();
    const { plot } = draw(specOf(figure("scatter", [repeated])), { onBrush });
    const brush = (from: number, to: number, shiftKey = true) => {
      plot.over.dispatchEvent(new MouseEvent("mousedown", { shiftKey, button: 0 }));
      const [left, right] = [plot.valToPos(from, "x"), plot.valToPos(to, "x")];
      const [top, bottom] = [plot.valToPos(to, "y"), plot.valToPos(from, "y")];
      plot.setSelect({ left, top, width: right - left, height: bottom - top }, true);
    };
    brush(1.5, 3.05);
    expect(onBrush).toHaveBeenLastCalledWith([12]);
    brush(0.95, 3.05);
    expect(onBrush).toHaveBeenLastCalledWith([10, 12]);
    brush(1.2, 1.6);
    expect(onBrush).toHaveBeenLastCalledWith([]);
    onBrush.mockClear();
    brush(1, 3, false); // a plain drag zooms
    expect(onBrush).not.toHaveBeenCalled();
  });

  it("marks the selected points", () => {
    const chart = draw(specOf(figure("scatter", [points(null)])));
    drawn.clear();
    chart.setSelected([11]);
    chart.plot.batch(() => undefined);
    // The fill and the outline of the two others are pale, and the selected one is as it is.
    expect(drawn.alphas.filter((alpha) => alpha < 0.5)).toHaveLength(4);
    chart.setSelected([]);
    drawn.clear();
    chart.plot.batch(() => undefined);
    expect(drawn.alphas.every((alpha) => alpha > 0.5)).toBe(true);
  });

  /** Shift+drag over the whole plot with real mouse events. */
  async function dragAll(container: HTMLElement) {
    await waitFor(() => {
      expect(container.querySelector(".u-over")).not.toBeNull();
    });
    const over = container.querySelector<HTMLElement>(".u-over");
    if (over === null) throw new Error("no plot");
    const [width, height] = [over.style.width, over.style.height].map(Number.parseFloat);
    const at = (part: number) => ({
      shiftKey: true,
      button: 0,
      clientX: (width ?? 0) * part,
      clientY: (height ?? 0) * part,
    });
    fireEvent.mouseMove(over, at(0));
    fireEvent.mouseDown(over, at(0));
    // uPlot skips a drag without movement, and jsdom never reports any.
    const move = createEvent.mouseMove(over, at(1));
    Object.defineProperty(move, "movementX", { value: 1 });
    fireEvent(over, move);
    fireEvent.mouseUp(document, at(1));
  }

  it("writes `selected_rows` of the block in one undo step, and Clear empties it", async () => {
    usePipeline.setState({ nodes: [node("plot.scatter")] });
    usePipeline.temporal.getState().clear();
    const spec = specOf(figure("scatter", [points(null)]));
    const { container } = render(
      <PlotSelectionProvider nodeId="nd_1">
        <ExplorationChart spec={spec} />
      </PlotSelectionProvider>,
    );
    expect(screen.queryByRole("button", { name: "Clear selection" })).toBeNull();
    expect(screen.getByText("Shift+drag on the plot to select.")).toBeDefined();
    await dragAll(container);
    await waitFor(() => {
      expect(rowsOf()).toBe("10,11,12");
    });
    expect(steps()).toBe(1);
    expect(screen.getByText("3 selected")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(rowsOf()).toBeUndefined();
    expect(steps()).toBe(2);
    usePipeline.temporal.getState().undo();
    expect(rowsOf()).toBe("10,11,12");
  });

  it("works on a biplot by the rows of the input, not by the place of a point", async () => {
    usePipeline.setState({ nodes: [node("plot.linear_projection")] });
    const [chart] = charts(figure("linear_projection", [points(null)]));
    if (chart?.type !== "biplot") throw new Error("not a biplot");
    const { container } = render(
      <PlotSelectionProvider nodeId="nd_1">
        <Stage8PlotRenderer plot="biplot" data={chart.data} />
      </PlotSelectionProvider>,
    );
    await dragAll(container);
    await waitFor(() => {
      expect(rowsOf()).toBe("10,11,12");
    });
  });

  it("is off outside a plot block, and for the panels of a combined figure", () => {
    usePipeline.setState({ nodes: [node("plot.combine")] });
    const spec = specOf(figure("scatter", [points(null)]));
    render(
      <>
        <ExplorationChart spec={spec} />
        <PlotSelectionProvider nodeId="nd_1">
          <ExplorationChart spec={spec} />
        </PlotSelectionProvider>
      </>,
    );
    expect(screen.queryByText("Shift+drag on the plot to select.")).toBeNull();
  });

  it("reads the rows a user typed", () => {
    expect(parseRows(" 3, 7,7 ,x,")).toEqual([3, 7]);
    expect(parseRows(undefined)).toEqual([]);
  });
});
