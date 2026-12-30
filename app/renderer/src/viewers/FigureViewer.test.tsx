// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/FigureViewer.test.tsx — biplots, heat maps and combined figures on their way
// to the figure composer, whose files hold only line and scatter panels (`Panel`, figures.py).
import { installCanvas } from "@/plots/testCanvas";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { TFunction } from "i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18next from "@/i18n";
import {
  buildFigureOptions,
  MAX_FIGURE_PANELS,
  figureColours,
  useFigureComposer,
} from "@/plots/figureComposer";

import type { FigureData, FigureSeriesData } from "./figure";
import { figurePanels, FigureViewer } from "./FigureViewer";

const t = ((key: string, options?: Record<string, unknown>) =>
  i18next.t(key, options)) as unknown as TFunction;
const panels = () => useFigureComposer.getState().panels;
const press = (name: string | RegExp) => {
  fireEvent.click(screen.getByRole("button", { name }));
};

const scores = (name: string, x: (number | null)[], y: number[]): FigureSeriesData => ({
  type: "points",
  panel: 0,
  name,
  x,
  y,
  rows: x.map((_, i) => i),
});
const biplot = (points: FigureSeriesData[], loadings: number[][]): FigureData => ({
  kind: "linear_projection",
  title: "Oils",
  series: [
    ...points,
    { type: "vectors", panel: 0, names: loadings.map((_, i) => `v${String(i)}`), loadings },
  ],
  encodings: { explained_variance_ratio: [0.7, 0.2] },
  axis_labels: { x: { text: "pc_1" }, y: { text: "pc_2" } },
});
const heatmap = (rest: Partial<FigureSeriesData> = {}, content = "values"): FigureData => ({
  kind: "heatmap",
  title: "Map",
  // Clustering has put 1200 before 1100.
  series: [
    { type: "heatmap", panel: 0, x: [1200, 1100, 1300], y: ["s1", "s2"], z: [[2, 1, 3], [5, 4, null]], ...rest }, // prettier-ignore
  ],
  encodings: { content },
  axis_labels: { x: { key: "plot.axis.spectral", unit: "nm" }, y: { key: "plot.axis.sample" } },
});
const line = (y: number[]): FigureData => ({
  kind: "line",
  title: "Line",
  series: [{ type: "line", panel: 0, name: "", x: [1, 2], y }],
});
const box: FigureData = {
  kind: "box",
  title: "Box",
  series: [
    { type: "box", panel: 0, name: "a", n: 4, q1: 2, median: 3, q3: 4, whisker_low: 1, whisker_high: 5 }, // prettier-ignore
  ],
};
const combined = (figures: FigureData[], titles: string[]): FigureData => ({
  kind: "combined",
  title: "",
  series: figures.map((figure, panel) => ({
    type: "figure",
    panel,
    letter: "ABCD".charAt(panel),
    figure,
  })),
  subplots: { titles },
});

beforeEach(installCanvas);
afterEach(() => {
  cleanup();
  useFigureComposer.getState().reset();
  vi.unstubAllGlobals();
});

describe("a biplot in the figure composer", () => {
  it("has a series for each group, and each loading as dots from the origin to its tip", () => {
    render(
      <FigureViewer
        figure={biplot([scores("a", [10, null], [5, 1]), scores("b", [-4], [2])], [[0.5, 0.1]])}
      />,
    );
    press("Add to figure");
    const [panel] = panels();
    expect(panel).toMatchObject({ kind: "scatter", title: "Oils" });
    expect(panel?.x_label).toContain("(70.0 %)");
    expect(panel?.series.slice(0, 2)).toEqual([
      { x: [10], y: [5], label: "a" }, // a score without a value stays out: a file refuses it
      { x: [-4], y: [2], label: "b" },
    ]);
    const loading = panel?.series[2];
    expect(loading?.label).toBe("v0");
    // As on the screen: 0.8 of the largest score, the direction unchanged.
    expect(loading?.x.at(-1)).toBeCloseTo(8, 10);
    expect(loading?.y.at(-1)).toBeCloseTo(1.6, 10);
    expect(loading?.x.every((x, i) => Math.abs((loading.y[i] ?? 0) / x - 0.2) < 1e-12)).toBe(true);
  });

  it("never gives a loading the colour of a group", () => {
    const many = Array.from({ length: 30 }, (_, i) => [i + 1, 1]);
    const names = (groups: number) => {
      const points = Array.from({ length: groups }, (_, i) => scores(`g${String(i)}`, [i], [1]));
      const { panels: made } = figurePanels(biplot(points, many), t);
      const names = new Set(made[0]?.series.map((series) => series.label));
      const colours = figureColours({ palette: "okabe_ito", panels: made });
      expect(new Set(colours.slice(0, names.size)).size).toBe(names.size);
      return names;
    };
    expect(names(2).size).toBe(8);
    expect(names(2)).toContain("g1");
    expect(names(20).size).toBe(8);
    expect(names(20)).toContain("Scores"); // too many groups to tell apart: one series
  });
});

describe("a heat map in the figure composer", () => {
  it("goes in as lines, one per row, and its button says so", () => {
    render(<FigureViewer figure={heatmap()} />);
    expect(screen.queryByRole("button", { name: "Add to figure" })).toBeNull();
    press("Add to figure as lines, one per row");
    expect(panels()).toMatchObject([
      {
        kind: "line",
        title: "Map",
        invert_x: false,
        series: [
          { x: [1100, 1200, 1300], y: [1, 2, 3], label: "s1" },
          { x: [1100, 1200], y: [4, 5], label: "s2" },
        ],
      },
    ]);
  });

  it("offers no lines between named columns, nor of correlations", () => {
    render(<FigureViewer figure={heatmap({ x: ["oil", "water", "ash"] })} />);
    render(<FigureViewer figure={heatmap({}, "correlation")} />);
    expect(screen.queryByRole("button", { name: /Add to figure/ })).toBeNull();
  });
});

describe("a combined figure in the figure composer", () => {
  const figure = combined(
    [line([1, 2]), biplot([scores("", [1], [2])], [[1, 0]]), box, heatmap()],
    ["Mine", "", "", ""],
  );

  it("goes in at once, in its order and with its titles, and says what stays out", () => {
    render(<FigureViewer figure={figure} />);
    expect(screen.getByText(/stay out.*: 2$/)).toBeDefined(); // the box plot and the heat map
    press("Add all charts to figure");
    expect(panels().map((panel) => [panel.kind, panel.title])).toEqual([
      ["line", "Mine"],
      ["scatter", "Oils"],
    ]);
    expect(new Set(panels().map((panel) => panel.id)).size).toBe(2);
  });

  it("is exported with the fields that the engine knows, and only those", () => {
    for (const panel of figurePanels(figure, t).panels)
      useFigureComposer.getState().addPanel(panel);
    const { panels: sent } = buildFigureOptions(useFigureComposer.getState()) as {
      panels: { kind: string; series: { x: number[]; y: number[] }[] }[];
    };
    expect(sent.map((panel) => panel.kind)).toEqual(["line", "scatter"]);
    for (const panel of sent) {
      expect(Object.keys(panel).sort()).toEqual(
        ["invert_x", "kind", "series", "title", "x_label", "y_label"], // prettier-ignore
      );
      for (const { x, y } of panel.series) {
        expect(x).toHaveLength(y.length);
        expect([...x, ...y].every(Number.isFinite)).toBe(true);
      }
    }
  });

  it("is not added in part when the page has no room for all of it", () => {
    const { addPanel } = useFigureComposer.getState();
    for (let i = 1; i < MAX_FIGURE_PANELS; i++) {
      for (const panel of figurePanels(line([1, i]), t).panels) addPanel(panel);
    }
    render(<FigureViewer figure={figure} />);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /Add all charts/ }).disabled).toBe(
      true,
    );
  });
});
