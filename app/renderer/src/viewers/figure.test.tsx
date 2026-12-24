// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/figure.test.tsx — the `Figure` of the plot blocks in the result viewer. The
// fixtures have the field names of the blocks' `to_dict()` (`plot/*.py`).
import { installCanvas } from "@/plots/testCanvas";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { TFunction } from "i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18next from "@/i18n";
import { useFigureComposer } from "@/plots/figureComposer";

import { composerPanel, figureCharts, type FigureData, type FigureSeriesData } from "./figure";
import { summaryPayloads } from "./payloads";
import { ResultViewer } from "./ResultViewer";

const t = ((key: string, options?: Record<string, unknown>) =>
  i18next.t(key, options)) as unknown as TFunction;

const figure = (
  kind: string,
  series: FigureSeriesData[],
  rest: Partial<FigureData> = {},
): FigureData => ({
  kind,
  title: "",
  series,
  encodings: {},
  axis_labels: { x: { text: "batch" }, y: { text: "protein", unit: "%" } },
  ...rest,
});

const stats = { n: 4, q1: 2, median: 3, q3: 4, whisker_low: 1, whisker_high: 5, mean: 3.2 };

/** The chart of a figure that has exactly one. */
function only(data: FigureData) {
  const [chart, ...more] = figureCharts(data, t);
  expect(more).toEqual([]);
  if (chart?.type !== "chart") throw new Error("not a cartesian chart");
  return chart.spec;
}

beforeEach(installCanvas);
afterEach(() => {
  cleanup();
  useFigureComposer.getState().reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("figureCharts", () => {
  it("draws the block's own box statistics, with its mean when asked for", () => {
    const series = [{ type: "box", panel: 0, name: "a", ...stats, outliers: [9] }];
    const spec = only(figure("box", series, { encodings: { show_mean: true } }));
    expect(spec.boxes?.[0]).toMatchObject({ q1: 2, median: 3, q3: 4, lower: 1, upper: 5 });
    expect(spec.categories).toEqual(["a"]);
    expect(Array.from(spec.extraLines?.[0]?.y ?? [])).toEqual([3.2, 3.2]);
    expect(spec.yLabel).toBe("protein (%)");
    expect(spec.readouts[0]).toContain("outliers=1");
  });

  it("counts no outliers for a violin, which does not list them", () => {
    const violin = { type: "violin", panel: 0, name: "a", ...stats, grid: [0, 1], density: [1, 2] };
    expect(only(figure("violin", [violin])).readouts[0]).not.toContain("outliers");
  });

  it("gives each group of spectra one colour and breaks a line between two ranges", () => {
    const x = [1100, 1110, 1500];
    const series: FigureSeriesData[] = [
      { type: "lines", panel: 0, name: "a", x, y: [[1, 2, 3]], labels: ["s1"] },
      { type: "mean", panel: 0, name: "b", x, y: [2, null, 4], sd: [1, 1, 1] },
    ];
    const spec = only(
      figure("spectra", series, {
        encodings: { breaks: [2], x_reversed: true },
        axis_labels: {
          x: { key: "plot.axis.spectral", unit: "nm" },
          y: { key: "plot.axis.signal", unit: "absorbance" },
        },
      }),
    );
    expect(spec.lines?.map((line) => line.colour)).toEqual([0, 1]);
    expect(spec.lines?.[0]?.label).toBe("a · s1");
    expect(spec.lines?.[0]?.y[2]).toBeNaN();
    expect(spec.legend).toEqual(["a", "b"]);
    expect(spec.extraLines).toHaveLength(2);
    expect(spec.xDirection).toBe(-1);
    expect(spec.xLabel).toBe(t("plots.axis_nm"));
    expect(composerPanel(spec, "p")?.series[0]).toMatchObject({
      x: [1100, 1110, 1500],
      y: [1, 2, 3],
      label: "a · s1",
    });
  });

  it("colours the y columns of one line plot apart", () => {
    const series = ["moisture", "oil"].map((column) => ({
      type: "line",
      panel: 0,
      name: "",
      column,
      x: [1, 2],
      y: [3, 4],
    }));
    const spec = only(figure("line", series, { axis_labels: { x: { text: "n" }, y: {} } }));
    expect(spec.legend).toEqual(["moisture", "oil"]);
    expect(spec.yLabel).toBe(t("plots.exploration.value_column"));
  });

  it("names samples in a scatter and draws the identity line", () => {
    const series = [
      { type: "points", panel: 0, name: "a", x: [1, 2], y: [1, 3], rows: [0, 1], labels: ["s1", "s2"] }, // prettier-ignore
    ];
    const spec = only(figure("scatter", series, { encodings: { identity_line: true } }));
    expect(spec.readouts[1]).toContain("s2");
    expect(spec.extraLines).toHaveLength(1);
    expect(composerPanel(spec, "p")).toMatchObject({ kind: "scatter" });
  });

  it("stands bars on zero", () => {
    const bars = { type: "bars", panel: 0, name: "", x: ["a", "b"], y: [5, 7], error: [1, 1], n: [3, 3] }; // prettier-ignore
    const spec = only(figure("bar", [bars]));
    expect(spec.yRange[0]).toBe(0);
    expect(spec.categories).toEqual(["a", "b"]);
    expect(composerPanel(spec, "p")).toBeNull();
  });

  it("reads a density histogram back as counts", () => {
    const series = [
      { type: "histogram", panel: 0, name: "", edges: [0, 2, 4], heights: [0.25, 0.25], n: 8 },
    ];
    const spec = only(figure("distribution", series, { encodings: { stat: "density" } }));
    expect(spec.readouts[0]).toContain("n=4");
    expect(spec.yRange[0]).toBe(0);
  });

  it("draws a heat map, the images of a map, and a biplot", () => {
    const [heat] = figureCharts(
      figure("heatmap", [{ type: "heatmap", panel: 0, x: ["a", "b"], y: ["s1"], z: [[1, null]] }]),
      t,
    );
    expect(heat).toMatchObject({ type: "heatmap", model: { rows: 1, cols: 2, min: 1, max: 1 } });
    const map = figureCharts(
      figure("spectral_map", [
        { type: "image", panel: 0, x: [0], y: [0], z: [[2]] },
        { type: "area_spectrum", panel: null, x: [1, 2], y: [3, 4], sd: [0, 0] },
      ]),
      t,
    );
    expect(map.map((chart) => chart.type).sort()).toEqual(["chart", "heatmap"]);
    const [biplot] = figureCharts(
      figure("linear_projection", [
        { type: "points", panel: 0, name: "", x: [1], y: [2], rows: [0] },
        { type: "vectors", panel: 0, names: ["oil"], x: [9], y: [9], loadings: [[0.5, 0.1]] },
      ]),
      t,
    );
    expect(biplot).toMatchObject({
      type: "biplot",
      data: { loadings: [{ label: "oil", x: 0.5, y: 0.1 }] },
    });
  });

  it("letters the panels of a combined figure", () => {
    const inner = figure("box", [{ type: "box", panel: 0, name: "a", ...stats }]);
    const charts = figureCharts(
      figure("combined", [{ type: "figure", panel: 0, letter: "A", figure: inner }], {
        encodings: { y_limits: [0, 100] },
      }),
      t,
    );
    expect(charts).toMatchObject([{ type: "figure", limits: { y: [0, 100] } }]);
    expect(charts[0]?.title.startsWith("A ")).toBe(true);
  });
});

describe("a Figure output in the result viewer", () => {
  const data = figure(
    "scatter",
    [{ type: "points", panel: 0, name: "", x: [1, 2], y: [1, 3], rows: [0, 1] }],
    { warnings: [{ code: "BLOCK_MISSING_VALUES", params: { port_id: "table", count: 1 } }] },
  );

  it("says so when a summary has no points to draw", () => {
    const summary = { kind: "scatter", title: "", n_series: 2 };
    expect(summaryPayloads(summary as never, t)).toMatchObject([{ kind: "text" }]);
  });

  it("is drawn from its summary, with its warnings, and goes to the figure composer", async () => {
    expect(summaryPayloads(data as never, t)).toEqual([{ kind: "figure", data }]);
    render(<ResultViewer payload={{ kind: "figure", data }} />);
    expect(await screen.findByRole("img")).toBeDefined();
    expect(screen.getByText(/missing values/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /Add to figure/ }));
    expect(useFigureComposer.getState().panels).toHaveLength(1);
  });
});

describe("a scatter of very many points", () => {
  it("takes its colour scale without overflowing the stack", () => {
    const x = Array.from({ length: 200_000 }, (_, i) => i);
    const series = [{ type: "points", panel: 0, x, y: x, color: x }];
    const spec = only(figure("scatter", series, { encodings: { color_scale: true } }));
    expect(spec.colour).toMatchObject({ kind: "continuous", min: 0, max: 199_999 });
  });
});
