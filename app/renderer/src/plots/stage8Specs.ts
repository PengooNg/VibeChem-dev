// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/stage8Specs.ts — plot models of the Stage 8 plots: box, violin, histogram,
// distribution, bar and line from a table, a biplot from scores and loadings, and the panels of a figure.
// `ExplorationChart` draws all of them.
import type { TFunction } from "i18next";

import type { DecodedTable } from "@/api/client";

import type { ChartLine, ChartStyle, ExplorationChartSpec } from "./explorationCharts";
import {
  buildXYSeries,
  byLabel,
  column,
  gaussianKde,
  paddedRange,
  scaleBiplot,
  type XYPoint,
} from "./explorationData";
import { generalChartSpec } from "./explorationSpec";
import type { FigurePanel } from "./figureComposer";
import { valueRange } from "./lineTrace";
import { columnFormatter } from "./units";

export const DISTRIBUTION_KINDS = [
  "box",
  "violin",
  "histogram",
  "distribution",
  "bar",
  "line",
] as const;
export type DistributionKind = (typeof DISTRIBUTION_KINDS)[number];

/** Which data a plot shows, and how. */
export interface DistributionOptions {
  kind: DistributionKind;
  /** Numeric column on the value axis. */
  value: string;
  /** Column that splits the rows into groups. */
  group: string | null;
  /** Line plots: numeric column on the x axis. */
  x: string;
  style: ChartStyle;
}

export function distributionKindLabel(kind: DistributionKind, t: TFunction): string {
  switch (kind) {
    case "box":
      return t("plots.distribution.box", { defaultValue: "Box plot" });
    case "violin":
      return t("plots.distribution.violin", { defaultValue: "Violin plot" });
    case "histogram":
      return t("plots.distribution.histogram", { defaultValue: "Histogram" });
    case "distribution":
      return t("plots.distribution.distribution", { defaultValue: "Distribution curve" });
    case "bar":
      return t("plots.distribution.bar", { defaultValue: "Bar chart (mean)" });
    case "line":
      return t("plots.distribution.line", { defaultValue: "Line chart" });
  }
}

const signed = (text: string): string => text.replaceAll("-", "−");

/** A chart of named lines: one colour and one legend entry each. */
function linesSpec(
  lines: readonly ChartLine[],
  labels: { title: string; xLabel: string; yLabel: string },
  t: TFunction,
  options: { zeroBased?: boolean } = {},
): ExplorationChartSpec {
  const { title, xLabel, yLabel } = labels;
  const x = valueRange(lines.map((line) => line.x)) ?? [0, 1];
  const y = valueRange(lines.map((line) => line.y)) ?? [0, 1];
  const whole = (axis: "x" | "y"): boolean =>
    lines.every((line) => Array.prototype.every.call(line[axis], Number.isInteger));
  const xText = columnFormatter(x, 5, whole("x"));
  const yText = columnFormatter(y, 4, whole("y"));
  const [low, high] = paddedRange(y, 0.06, options.zeroBased === true);
  return {
    kind: "line",
    title,
    xLabel,
    yLabel,
    summary: t("plots.exploration.summary_groups", {
      title,
      count: lines.reduce((sum, line) => sum + line.x.length, 0),
      groups: lines.length,
      yLabel,
      yMin: signed(yText(y[0])),
      yMax: signed(yText(y[1])),
    }),
    x: Float64Array.from(lines[0]?.x ?? []),
    y: Float64Array.from(lines[0]?.y ?? []),
    readouts: [],
    lines,
    lineReadout: (line, index) => {
      const at = t("plots.exploration.readout_values", {
        xLabel,
        x: signed(xText(line.x[index])),
        yLabel,
        y: signed(yText(line.y[index])),
      });
      return line.label === "" ? at : `${line.label} · ${at}`;
    },
    legend: lines.map((line) => line.label),
    // One point, or points on one x, still need an axis with a width.
    xRange: x[0] < x[1] ? x : paddedRange(x),
    yRange: [options.zeroBased === true ? 0 : low, high],
  };
}

/** Groups in the order all plots share. */
const inOrder = <T>(groups: Map<string, T>): [string, T][] =>
  Array.from(groups).sort(([a], [b]) => byLabel(a, b));

/** The finite values of a column per group. */
function groupedValues(
  table: DecodedTable,
  value: string,
  group: string | null,
): Map<string, number[]> {
  const values = column(table, value);
  const labels = group === null ? undefined : column(table, group);
  const groups = new Map<string, number[]>();
  if (values?.kind !== "number") return groups;
  values.values.forEach((number, row) => {
    if (!Number.isFinite(number)) return;
    const label = labels === undefined ? "" : String(labels.values[row] ?? "");
    const known = groups.get(label);
    if (known === undefined) groups.set(label, [number]);
    else known.push(number);
  });
  return groups;
}

export function distributionSpec(
  table: DecodedTable,
  options: DistributionOptions,
  unitFor: (name: string) => string,
  t: TFunction,
): ExplorationChartSpec {
  const { kind, value, group, x, style } = options;
  const title = distributionKindLabel(kind, t);
  const general = (chart: "box_violin" | "histogram_kde" | "bar" | "line") =>
    generalChartSpec(chart, table, { x, y: value, group, colour: null }, unitFor, t);
  // The shared model names itself in its summary; this plot goes by its own name.
  const named = (spec: ExplorationChartSpec): ExplorationChartSpec => ({
    ...spec,
    title,
    summary: spec.summary.replace(spec.title, title),
  });

  switch (kind) {
    case "box":
      return { ...named(general("box_violin")), style: { ...style, box: true, violin: false } };
    case "violin": {
      const spec = named(general("box_violin"));
      // The density of a group reaches beyond its lowest and highest value.
      const ends = (spec.boxes ?? []).flatMap(({ violin }) => [
        violin.x[0] ?? Number.NaN,
        violin.x[violin.x.length - 1] ?? Number.NaN,
      ]);
      return {
        ...spec,
        yRange: paddedRange(ends, 0.03),
        style: { ...style, box: false, violin: true },
      };
    }
    case "histogram":
      return { ...named(general("histogram_kde")), style };
    case "bar":
      return { ...named(general("bar")), style };
    case "distribution": {
      const spec = general("histogram_kde");
      const lines = inOrder(groupedValues(table, value, group)).map(([label, values], colour) => {
        const curve = gaussianKde(values, 160);
        return { label, x: curve.x, y: curve.y, colour };
      });
      return linesSpec(lines, { title, xLabel: spec.xLabel, yLabel: spec.yLabel }, t, {
        zeroBased: true,
      });
    }
    case "line": {
      const spec = general("line");
      const series = buildXYSeries(table, x, value);
      const labels = group === null ? undefined : column(table, group);
      const byGroup = new Map<string, XYPoint[]>();
      for (const point of series.points) {
        const label = labels === undefined ? "" : String(labels.values[point.row] ?? "");
        const known = byGroup.get(label);
        if (known === undefined) byGroup.set(label, [point]);
        else known.push(point);
      }
      const lines = inOrder(byGroup).map(([label, points], colour) => ({
        label,
        x: Float64Array.from(points, (point) => point.x),
        y: Float64Array.from(points, (point) => point.y),
        colour,
      }));
      return {
        ...linesSpec(lines, { title, xLabel: spec.xLabel, yLabel: spec.yLabel }, t),
        ...(spec.integerX === true ? { integerX: true, xRange: paddedRange(series.x, 0.05) } : {}),
        ...(spec.markers === undefined ? {} : { markers: spec.markers }),
      };
    }
  }
}

export interface BiplotPoint {
  x: number;
  y: number;
  label: string;
  group?: string | undefined;
  /** Row of the input, as `selected_rows` names it; without it the point cannot be selected. */
  row?: number | undefined;
}

/** Scores as points and loadings as arrows from the origin. */
export interface BiplotData {
  title?: string;
  xLabel: string;
  yLabel: string;
  points: readonly BiplotPoint[];
  /** Loadings in their own units; one common factor scales them to the scores. */
  loadings: readonly { label: string; x: number; y: number }[];
  style?: ChartStyle | undefined;
}

export function biplotSpec(
  data: BiplotData,
  options: { arrows: number; colourGroups: boolean },
  t: TFunction,
): ExplorationChartSpec {
  const title = data.title ?? t("plots.exploration.kind.pca_biplot");
  const { xLabel, yLabel } = data;
  const kept = data.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const groups = [...new Set(kept.flatMap((p) => (p.group === undefined ? [] : [p.group])))];
  const coloured = options.colourGroups && groups.length > 0;
  const points = kept.map<XYPoint>((p) => ({
    row: p.row ?? Number.NaN,
    sampleId: p.label,
    x: p.x,
    y: p.y,
    ...(coloured && p.group !== undefined ? { colour: groups.indexOf(p.group) } : {}),
  }));
  const x = Float64Array.from(points, (p) => p.x);
  const y = Float64Array.from(points, (p) => p.y);
  const { vectors } = scaleBiplot(
    x,
    y,
    data.loadings.map((v) => v.x),
    data.loadings.map((v) => v.y),
    data.loadings.map((v) => v.label),
    options.arrows,
  );
  const xText = columnFormatter(x, 4);
  const yText = columnFormatter(y, 4);
  const xRange = paddedRange([...x, ...vectors.map((v) => v.x)], 0.08, true);
  const yRange = paddedRange([...y, ...vectors.map((v) => v.y)], 0.08, true);
  const summary = t("plots.exploration.summary_xy", {
    title,
    count: points.length,
    xLabel,
    xMin: signed(xText(xRange[0])),
    xMax: signed(xText(xRange[1])),
    yLabel,
    yMin: signed(yText(yRange[0])),
    yMax: signed(yText(yRange[1])),
  });
  return {
    kind: "pca_biplot",
    title,
    xLabel,
    yLabel,
    summary: `${summary} ${t("plots.exploration.summary_biplot_vectors", { count: vectors.length })}`,
    x,
    y,
    points,
    vectors,
    readouts: kept.map((p) => {
      const at = t("plots.exploration.readout_xy", {
        id: p.label,
        xLabel,
        x: signed(xText(p.x)),
        yLabel,
        y: signed(yText(p.y)),
      });
      return p.group === undefined ? at : `${at} · ${p.group}`;
    }),
    ...(coloured
      ? { colour: { kind: "category", name: "", categories: groups }, legend: groups }
      : {}),
    xRange,
    yRange,
    zero: "both",
    ...(data.style === undefined ? {} : { style: data.style }),
  };
}

/** The part of a `FigureSpec` (`figures.py`, DATA_MODEL.md §2.9) that the screen shows. */
export interface FigureView {
  panels: readonly Omit<FigurePanel, "id">[];
}

export function figurePanelSpec(panel: FigureView["panels"][number], t: TFunction) {
  const lines = panel.series.map((series, colour) => ({
    label: series.label ?? "",
    x: series.x,
    y: series.y,
    colour,
  }));
  const kind =
    panel.kind === "line" ? t("plots.exploration.kind.line") : t("plots.exploration.kind.scatter");
  const spec = linesSpec(
    lines,
    { title: panel.title ?? kind, xLabel: panel.x_label ?? "", yLabel: panel.y_label ?? "" },
    t,
  );
  const named = lines.some((line) => line.label !== "");
  return {
    ...spec,
    xDirection: panel.invert_x ? (-1 as const) : (1 as const),
    legend: named ? lines.map((line) => line.label) : [],
    ...(panel.kind === "scatter"
      ? { markers: "only" as const, xRange: paddedRange(spec.xRange, 0.05) }
      : {}),
  } satisfies ExplorationChartSpec;
}
