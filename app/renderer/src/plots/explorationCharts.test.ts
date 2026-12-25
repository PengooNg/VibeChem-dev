// SPDX-License-Identifier: GPL-3.0-or-later
// The real scatter and exploration charts on a recording canvas: whole-number fold ticks (F-15), pale
// neighbours on hover, zoom and lock (Stage 8.1).
import { drawn, installCanvas } from "./testCanvas";

import type { TFunction } from "i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18next from "@/i18n";

import { cvCurveSpec, outerFoldSpec } from "./diagnosticSpec";
import { createExplorationChart, type ExplorationChartSpec } from "./explorationCharts";
import { createScatterChart } from "./scatterChart";
import { buildScatterSeries } from "./scatterData";
import { distributionSpec } from "./stage8Specs";

const t = ((key: string, options?: Record<string, unknown>) =>
  i18next.t(key, options)) as unknown as TFunction;
const host = document.createElement("div");
const cleanups: (() => void)[] = [];
/** The tick labels of the x axis: uPlot writes the x title, the x ticks, then the y title. */
const xTicks = (spec: ExplorationChartSpec) =>
  drawn.texts.slice(drawn.texts.indexOf(spec.xLabel) + 1, drawn.texts.indexOf(spec.yLabel));

function draw(spec: ExplorationChartSpec, onReadout = vi.fn()) {
  drawn.clear();
  const chart = createExplorationChart(host, spec, { width: 900, height: 400 }, onReadout);
  cleanups.push(chart.destroy);
  return { ...chart, onReadout };
}
const folds = (count: number) =>
  outerFoldSpec(
    Array.from({ length: count }, (_, fold) => ({
      fold,
      repeat: 0,
      candidate: 0,
      chain: "pls",
      n_lv: 3,
      inner_rmsecv: 1 + fold / 10,
    })),
    "%",
    t,
  );

beforeEach(installCanvas);
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("axes that count (F-15)", () => {
  it("has one tick per fold, and draws folds as points without a line", () => {
    const spec = folds(3);
    expect(spec.markers).toBe("only");
    draw(spec);
    expect(xTicks(spec)).toEqual(["1", "2", "3"]);
    // Zoomed in between two folds there is still no 1.5.
    const { plot, setRange } = draw(spec);
    drawn.clear();
    plot.batch(() => {
      setRange(0.6, 2.1);
    });
    expect(xTicks(spec)).toEqual(["1", "2"]);
  });

  it("shows whole latent variables as points on the RMSECV line", () => {
    const spec = cvCurveSpec({ lv: [1, 2, 3], rmsecv: [2, 1.5, 1.25], n_lv: 2 }, "%", t);
    expect(spec.markers).toBe("with_line");
    draw(spec);
    expect(xTicks(spec)).toEqual(["1", "2", "3"]);
    // Every read-out of the column keeps its trailing zeros (U08).
    expect(spec.readouts.map(({ values }) => /\d\.\d+/.exec(values[0]?.[1] ?? "")?.[0])).toEqual([
      "2.000",
      "1.500",
      "1.250",
    ]);
  });

  it("labels each group once", () => {
    const table = {
      numRows: 4,
      columns: [
        { name: "y", kind: "number" as const, values: Float64Array.from([1, 2, 3, 4]) },
        { name: "batch", kind: "string" as const, values: ["b", "a", "b", "a"] },
      ],
    };
    const options = { kind: "box" as const, value: "y", group: "batch", x: "y", style: {} };
    draw(distributionSpec(table, options, () => "", t));
    expect(drawn.texts.filter((text) => text === "a" || text === "b")).toEqual(["a", "b"]);
  });
});

describe("hover", () => {
  it("names the point under the pointer and makes the others pale", () => {
    const spec = folds(4);
    const { plot, onReadout } = draw(spec);
    drawn.clear();
    plot.setCursor({ left: plot.valToPos(3, "x"), top: plot.valToPos(1.2, "y") });
    plot.batch(() => undefined);
    expect(onReadout).toHaveBeenLastCalledWith(spec.readouts[2]);
    expect(drawn.alphas.filter((alpha) => alpha < 1)).toHaveLength(3);
    drawn.clear();
    plot.setCursor({ left: -10, top: -10 });
    plot.batch(() => undefined);
    expect(onReadout).toHaveBeenLastCalledWith(null);
    expect(drawn.alphas.every((alpha) => alpha === 1)).toBe(true);
  });

  it("names the line under the pointer", () => {
    const line = (label: string, y: number, colour: number) => ({
      label,
      x: [0, 1, 2],
      y: [y, y, y],
      colour,
    });
    const { plot, onReadout } = draw({
      ...folds(3),
      kind: "line",
      lines: [line("low", 1.02, 0), line("high", 1.18, 1)],
      lineReadout: (hit, index) => ({ name: `${hit.label} ${String(index)}`, values: [] }),
    });
    plot.setCursor({ left: plot.valToPos(1, "x"), top: plot.valToPos(1.17, "y") });
    expect(onReadout).toHaveBeenLastCalledWith({ name: "high 1", values: [] });
  });
});

describe("zoom and lock", () => {
  it("moves x, fits the height, and stays put while locked", () => {
    const { plot, setRange, setLocked, fitHeight, reset } = draw(folds(10));
    const height = { ...plot.scales["y"] };
    plot.batch(() => {
      setRange(0, 3);
    });
    expect(plot.scales["x"]?.max).toBe(3);
    expect(plot.scales["y"]?.max).toBe(height.max);
    plot.batch(fitHeight);
    expect(plot.scales["y"]?.max).toBeLessThan(1.4);
    setLocked(true);
    reset();
    expect(plot.scales["x"]?.max).toBe(3);
    setLocked(false);
    reset();
    expect(plot.scales["x"]?.max).toBe(10.5);
  });

  it("pans with middle-button drag and Space+drag, and not while locked", () => {
    const { plot, setLocked } = draw(folds(10));
    const range = (): [number, number, number, number] => [
      plot.scales["x"]?.min ?? 0,
      plot.scales["x"]?.max ?? 0,
      plot.scales["y"]?.min ?? 0,
      plot.scales["y"]?.max ?? 0,
    ];
    const full = range();
    const pan = (button: number, space: boolean, dx: number, dy: number) => {
      if (space) window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }));
      plot.over.dispatchEvent(
        new MouseEvent("mousedown", { button, clientX: 100, clientY: 100, bubbles: true }),
      );
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 100 + dx, clientY: 100 + dy }));
      window.dispatchEvent(new MouseEvent("mouseup", { button }));
      if (space) window.dispatchEvent(new KeyboardEvent("keyup", { code: "Space" }));
    };
    pan(1, false, 120, 0);
    const middle = range();
    expect(middle[0]).not.toBe(full[0]);
    expect(middle[2]).toBeCloseTo(full[2], 8);
    expect(middle[0]).toBeLessThan(full[0]);
    expect(middle[1] - middle[0]).toBeCloseTo(full[1] - full[0], 5);
    pan(0, true, -60, 20);
    const space = range();
    expect(space[0]).toBeGreaterThan(middle[0]);
    expect(space[1] - space[0]).toBeCloseTo(full[1] - full[0], 5);
    setLocked(true);
    const locked = range();
    pan(1, false, 100, 0);
    pan(0, true, 100, 0);
    expect(range()).toEqual(locked);
  });

  it("zooms the scatter plot along x with the wheel, and selects with a click", () => {
    const values = Float64Array.from([1, 2, 3]);
    const column = { name: "y", measured: values, predicted: values, residual: values };
    const series = buildScatterSeries("pred_vs_meas", ["a", "b", "c"], [0, 0, 0], column);
    const onPick = vi.fn();
    const chart = createScatterChart(host, {
      kind: "pred_vs_meas",
      series,
      xLabel: "x",
      yLabel: "y",
      width: 600,
      height: 300,
      onReadout: vi.fn(),
      onPick,
    });
    cleanups.push(chart.destroy);
    const { plot } = chart;
    const [min, max] = series.xRange;
    expect([plot.scales["x"]?.min, plot.scales["x"]?.max]).toEqual([min, max]);
    plot.setCursor({ left: plot.valToPos(2, "x"), top: plot.valToPos(2, "y") });
    expect(chart.cursorIndex()).toBe(1);
    plot.over.dispatchEvent(new MouseEvent("pointerdown"));
    plot.over.dispatchEvent(new MouseEvent("pointerup"));
    expect(onPick).toHaveBeenCalledWith([1], "toggle");
    plot.over.dispatchEvent(new WheelEvent("wheel", { deltaY: -100 }));
    plot.batch(() => undefined);
    const zoomed = plot.scales["x"];
    expect((zoomed?.max ?? 0) - (zoomed?.min ?? 0)).toBeCloseTo((max - min) * 0.8, 6);
  });
});
