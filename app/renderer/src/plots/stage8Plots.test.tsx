// SPDX-License-Identifier: GPL-3.0-or-later
// The Stage 8 plots: their models, the data-first options with a folded Style part, the lock, the theme
// repaint, and samples selected in the scatter plot. The charts are real, on a recording canvas.
import { drawn, installCanvas } from "./testCanvas";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { TFunction } from "i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18next from "@/i18n";

import { flushThemeRedraws } from "./palette";
import { ScatterPlot } from "./ScatterPlot";
import { Stage8PlotRenderer } from "./Stage8PlotRenderer";
import {
  biplotSpec,
  DISTRIBUTION_KINDS,
  type DistributionOptions,
  distributionSpec,
  figurePanelSpec,
} from "./stage8Specs";

const t = ((key: string, options?: Record<string, unknown>) =>
  i18next.t(key, options)) as unknown as TFunction;
const rows = 40;
const numbers = (of: (i: number) => number) => Float64Array.from({ length: rows }, (_, i) => of(i));
const table = {
  numRows: rows,
  columns: [
    { name: "fold", kind: "number" as const, values: numbers((i) => i % 4) },
    { name: "protein", kind: "number" as const, values: numbers((i) => 10 + (i % 7) / 4) },
    {
      name: "batch",
      kind: "string" as const,
      values: Array.from({ length: rows }, (_, i) => (i % 2 === 0 ? "south" : "north")),
    },
  ],
};
const options: DistributionOptions = {
  kind: "box",
  value: "protein",
  group: "batch",
  x: "fold",
  style: {},
};
const biplot = {
  xLabel: "PC 1",
  yLabel: "PC 2",
  points: [
    { x: 1, y: 2, label: "s1", group: "A" },
    { x: -1, y: 1, label: "s2", group: "B" },
    { x: Number.NaN, y: 1, label: "s3", group: "C" },
  ],
  loadings: [
    { label: "1100 nm", x: 0.5, y: 0.1 },
    { label: "1200 nm", x: 0.01, y: 0.01 },
  ],
};

beforeEach(installCanvas);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("plot models", () => {
  it.each(DISTRIBUTION_KINDS)("%s keeps groups in one order and has finite axes", (kind) => {
    const spec = distributionSpec(table, { ...options, kind }, () => "%", t);
    expect([...spec.xRange, ...spec.yRange].every(Number.isFinite)).toBe(true);
    expect(spec.summary).toContain(spec.title);
    if (kind === "histogram") return;
    expect(spec.categories ?? spec.legend).toEqual(["north", "south"]);
  });

  it("draws folds on the x axis as whole numbers without a line (F-15)", () => {
    const spec = distributionSpec(table, { ...options, kind: "line" }, () => "", t);
    expect(spec.integerX).toBe(true);
    expect(spec.markers).toBe("only");
    expect(spec.lineReadout?.(spec.lines?.[0] as never, 0)).toMatchObject({
      name: "north",
      values: [["fold", "1"], expect.anything()],
    });
  });

  it("scales the longest loadings to the scores and leaves out missing points", () => {
    const spec = biplotSpec(biplot, { arrows: 1, colourGroups: true }, t);
    expect(spec.vectors?.map((v) => v.label)).toEqual(["1100 nm"]);
    expect(spec.points).toHaveLength(2);
    expect(spec.legend).toEqual(["A", "B"]);
    expect(biplotSpec(biplot, { arrows: 1, colourGroups: false }, t).legend).toBeUndefined();
  });

  it("shows a figure panel as the export draws it", () => {
    const series = [{ x: [1, 2, 3], y: [0.1, 0.25, 0.2], label: "PC 1" }];
    const line = figurePanelSpec({ kind: "line", series, x_label: "cm⁻¹", invert_x: true }, t);
    expect(line).toMatchObject({ xLabel: "cm⁻¹", xDirection: -1, legend: ["PC 1"] });
    const scatter = figurePanelSpec({ kind: "scatter", series, invert_x: false }, t);
    expect(scatter.markers).toBe("only");
    // The values of a series share their decimals (U08).
    expect(scatter.lineReadout?.(scatter.lines?.[0] as never, 2).values[1]?.[1]).toBe("0.2000");
  });
});

describe("Stage8PlotRenderer", () => {
  it("puts the data options first and folds the style away; the parent gets every change", async () => {
    const onOptionsChange = vi.fn();
    const { container } = render(
      <Stage8PlotRenderer plot="distribution" table={table} onOptionsChange={onOptionsChange} />,
    );
    const data = screen.getByRole("group", { name: "Data" });
    expect(data.querySelectorAll("select")).toHaveLength(3);
    expect(container.querySelector("details")?.hasAttribute("open")).toBe(false);
    fireEvent.change(screen.getByLabelText("Group"), { target: { value: "batch" } });
    fireEvent.change(screen.getByLabelText("Plot type"), { target: { value: "bar" } });
    expect(onOptionsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "bar", group: "batch" }),
    );
    fireEvent.click(screen.getByLabelText("Colour by group"));
    expect(onOptionsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ style: { colourGroups: true } }),
    );
    expect(screen.getByRole("img", { name: "Bar chart (mean)" })).toBeDefined();
    await waitFor(() => expect(container.querySelector("canvas")).not.toBeNull());
  });

  it("follows the options of a parent that owns them, without its own controls", () => {
    const { rerender } = render(
      <Stage8PlotRenderer
        plot="distribution"
        table={table}
        options={options}
        showOptions={false}
      />,
    );
    expect(screen.queryByRole("group", { name: "Data" })).toBeNull();
    expect(screen.getByRole("img", { name: "Box plot" })).toBeDefined();
    rerender(
      <Stage8PlotRenderer
        plot="distribution"
        table={table}
        options={{ ...options, kind: "violin" }}
        showOptions={false}
      />,
    );
    expect(screen.getByRole("img", { name: "Violin plot" })).toBeDefined();
  });

  it("locks the view: the buttons and the slider stop", async () => {
    const { container } = render(
      <Stage8PlotRenderer plot="distribution" table={table} options={{ kind: "histogram" }} />,
    );
    await waitFor(() => expect(container.querySelector("canvas")).not.toBeNull());
    const lock = screen.getByRole("button", { name: "Lock view" });
    expect(lock.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(lock);
    expect(lock.getAttribute("aria-pressed")).toBe("true");
    for (const name of ["Fit height", "Reset zoom"]) {
      expect(screen.getByRole("button", { name }).hasAttribute("disabled")).toBe(true);
    }
    for (const slider of screen.getAllByRole("slider")) {
      expect(slider.getAttribute("aria-disabled")).toBe("true");
    }
  });

  it("draws a biplot and the panels of a figure, and paints again on a theme change", async () => {
    const figure = {
      panels: [
        { kind: "line" as const, series: [{ x: [1, 2], y: [1, 2] }], title: "P1", invert_x: false },
        { kind: "scatter" as const, series: [{ x: [1], y: [1] }], title: "P2", invert_x: false },
      ],
    };
    const { container } = render(
      <>
        <Stage8PlotRenderer plot="biplot" data={biplot} />
        <Stage8PlotRenderer plot="figure" figure={figure} />
      </>,
    );
    expect(screen.getByRole("img", { name: "P1" })).toBeDefined();
    expect(screen.getByRole("img", { name: "P2" })).toBeDefined();
    await waitFor(() => expect(container.querySelectorAll(".uplot")).toHaveLength(3));
    drawn.clear();
    act(flushThemeRedraws);
    expect(drawn.texts).toContain("1100 nm");
    expect(container.querySelectorAll(".uplot")).toHaveLength(3);
  });

  it("says so when there is nothing to plot", () => {
    render(<Stage8PlotRenderer plot="distribution" table={{ numRows: 0, columns: [] }} />);
    expect(screen.getByText("There are no numbers to draw here.")).toBeDefined();
  });
});

describe("ScatterPlot selection", () => {
  it("selects samples from the keyboard and reports their positions", async () => {
    const values = Float64Array.from([3, 1, 2]);
    const column = { name: "y", measured: values, predicted: values, residual: values };
    const ids = ["a", "b", "c"];
    const onSelectionChange = vi.fn();
    const { container } = render(
      <ScatterPlot
        kind="pred_vs_meas"
        sampleIds={ids}
        repeats={[0, 0, 0]}
        column={column}
        selectedIndices={[2]}
        onSelectionChange={onSelectionChange}
      />,
    );
    await waitFor(() => expect(container.querySelector("canvas")).not.toBeNull());
    expect(screen.getByText("1 selected")).toBeDefined();
    const plot = screen.getByRole("img");
    fireEvent.keyDown(plot, { key: "ArrowRight" });
    // The lowest measured value is sample b, at position 1.
    expect(container.querySelector("[data-readout] p")?.textContent).toBe("b");
    fireEvent.keyDown(plot, { key: "Enter" });
    expect(onSelectionChange).toHaveBeenLastCalledWith([1, 2]);
    fireEvent.keyDown(plot, { key: "ArrowRight" });
    fireEvent.keyDown(plot, { key: "Enter" });
    expect(onSelectionChange).toHaveBeenLastCalledWith([]);
  });
});
