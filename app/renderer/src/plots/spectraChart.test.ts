// SPDX-License-Identifier: GPL-3.0-or-later
// The real spectra chart on a recording canvas: view, lock, selection box, and the time and work of a
// redraw of 2,000 spectra (Stage 8.1). The time on a real canvas is measured in e2e/spectra-viewer.spec.ts.
import { drawn, installCanvas } from "./testCanvas";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ChartInput, createSpectraChart, type SpectraChart } from "./spectraChart";

let chart: SpectraChart | undefined;
const host = document.createElement("div");

function build(lines: number, points: number, input: Partial<ChartInput> = {}): SpectraChart {
  const x = Float32Array.from({ length: points }, (_, i) => 1000 + i);
  // A high left half and a low right half; each spectrum lies 0.001 above the one before.
  const y = Array.from({ length: lines }, (_, s) =>
    Float32Array.from({ length: points }, (_, i) => (i < points / 2 ? 2 : 1) + s / 1000),
  );
  chart = createSpectraChart(host, {
    preview: { mode: "lines", x, y, rows: y.map((_, i) => i * 10) },
    xLabel: "x",
    yLabel: "y",
    width: 1000,
    height: 300,
    onReadout: vi.fn(),
    ...input,
  });
  chart.plot.batch(() => undefined);
  return chart;
}
const range = (key: "x" | "y") => {
  const { min, max } = chart?.plot.scales[key] ?? {};
  return [min, max];
};

beforeEach(() => {
  installCanvas();
  document.body.append(host);
});
afterEach(() => {
  chart?.destroy();
  chart = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the view of the spectra chart", () => {
  it("keeps the vertical scale while x moves; Fit height fits it to the visible part", () => {
    const { plot, setRange, fitHeight, reset } = build(3, 100);
    const full = range("y");
    plot.batch(() => {
      setRange(1060, 1090);
    });
    expect(range("x")).toEqual([1060, 1090]);
    expect(range("y")).toEqual(full);
    plot.batch(fitHeight);
    expect(range("y")[1]).toBeLessThan(1.5);
    expect(range("y")[0]).toBeGreaterThan(0.5);
    reset();
    expect(range("x")).toEqual([1000, 1099]);
    expect(range("y")).toEqual(full);
  });

  it("reports the visible range and the plot area", () => {
    const onArea = vi.fn();
    const { plot, setRange } = build(3, 100, { onArea });
    plot.batch(() => {
      setRange(1010, 1020);
    });
    expect(onArea).toHaveBeenLastCalledWith(expect.objectContaining({ min: 1010, max: 1020 }));
    const { left, width } = onArea.mock.lastCall?.[0] as { left: number; width: number };
    expect(left).toBeGreaterThan(0);
    expect(left + width).toBeLessThanOrEqual(1000);
  });

  it("does not move while it is locked, and moves again after", () => {
    const { plot, setLocked, setRange, fitHeight, zoomBy, reset } = build(3, 100, { locked: true });
    const view = [range("x"), range("y")];
    const everything = () => {
      plot.batch(() => {
        setRange(1010, 1020);
        zoomBy(0.5);
        fitHeight();
      });
      plot.over.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, cancelable: true }));
      plot.batch(() => undefined);
    };
    everything();
    reset();
    plot.over.dispatchEvent(new MouseEvent("dblclick", { button: 0 }));
    expect([range("x"), range("y")]).toEqual(view);
    // The page may scroll with the wheel of a locked chart.
    const wheel = new WheelEvent("wheel", { deltaY: -100, cancelable: true });
    plot.over.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(false);
    setLocked(false);
    everything();
    expect(range("x")).not.toEqual(view[0]);
  });

  /** Press at one place of the plot area and release at another. */
  function drag(from: [number, number], to: [number, number], shiftKey: boolean): void {
    const { over, bbox } = (chart as SpectraChart).plot;
    over.getBoundingClientRect = () => new DOMRect(0, 0, bbox.width, bbox.height);
    const at = ([clientX, clientY]: [number, number]) => ({
      clientX,
      clientY,
      shiftKey,
      button: 0,
      bubbles: true,
    });
    (chart as SpectraChart).plot.syncRect();
    over.dispatchEvent(new MouseEvent("mousedown", at(from)));
    // uPlot skips a move of zero pixels, and that is what jsdom reports for every one.
    const move = new MouseEvent("mousemove", at(to));
    Object.defineProperty(move, "movementX", { value: to[0] - from[0] });
    over.dispatchEvent(move);
    document.dispatchEvent(new MouseEvent("mouseup", at(to)));
    chart?.plot.batch(() => undefined);
  }

  it("zooms with a drag, and selects the spectra in a Shift+drag box, locked or not", () => {
    const onBrushRows = vi.fn();
    const { plot, setLocked, reset } = build(5, 100, { onBrushRows });
    drag([100, 20], [400, 25], false);
    const [from, to] = range("x");
    expect(from).toBeGreaterThan(1000);
    expect(to).toBeLessThan(1099);
    expect(onBrushRows).not.toHaveBeenCalled();
    reset();
    setLocked(true);
    drag([100, 20], [400, 25], false);
    expect(range("x")).toEqual([1000, 1099]);
    // A box around the third spectrum only.
    const top = plot.valToPos(2.0024, "y");
    const bottom = plot.valToPos(2.0016, "y");
    plot.setCursor({ left: 0, top: 0 });
    drag([100, top], [140, bottom], true);
    expect(range("x")).toEqual([1000, 1099]);
    expect(onBrushRows).toHaveBeenCalledTimes(1);
    // Rows are the engine's (0, 10, 20 …), not positions in the preview.
    expect(onBrushRows.mock.calls[0]?.[0]).toEqual([20]);
  });
});

describe("the work of a redraw", () => {
  it("prepares and redraws 2,000 spectra of 1,000 points well within 100 ms", () => {
    const { plot, setRange } = build(2000, 1000);
    drawn.clear();
    const times: number[] = [];
    for (let i = 0; i < 7; i++) {
      const start = performance.now();
      plot.batch(() => {
        setRange(1000 + i, 1990 - i);
      });
      times.push(performance.now() - start);
    }
    // One path per spectrum and redraw, and far fewer points than the 2,000,000 of the data.
    expect(drawn.paths).toBeGreaterThanOrEqual(7 * 2000);
    expect(drawn.points / 7).toBeLessThan(700_000);
    // The middle of seven: a pause of the machine does not decide the test.
    const median = times.sort((a, b) => a - b)[3] ?? Infinity;
    expect(median).toBeLessThan(100);
  });

  it("draws the spectra lines in the primary CSS colour, not a fixed teal", () => {
    const previous = document.documentElement.style.getPropertyValue("--primary");
    document.documentElement.style.setProperty("--primary", "#123456");
    try {
      drawn.clear();
      build(1, 10);
      expect(drawn.strokes).toContain("rgba(18, 52, 86, 0.55)");
    } finally {
      if (previous === "") document.documentElement.style.removeProperty("--primary");
      else document.documentElement.style.setProperty("--primary", previous);
    }
  });

  it("does not trace the spectra again for a hover or a new selection", () => {
    const onReadout = vi.fn();
    const { plot, setDisplay } = build(200, 300, { onReadout });
    const before = drawn.paths;
    drawn.clear();
    plot.setCursor({ left: 200, top: 100 });
    setDisplay({ selectedRows: [10] });
    plot.batch(() => undefined);
    expect(onReadout).toHaveBeenLastCalledWith(
      expect.objectContaining({ row: expect.any(Number) }),
    );
    expect(before).toBeGreaterThanOrEqual(200);
    expect(drawn.paths).toBeLessThan(50);
  });
});
