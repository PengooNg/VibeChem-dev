// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/figure.ts — turn the `FigureSpec` of a plot block (`plot/_common.py`,
// `to_dict()`) into what the Stage 8 charts draw: cartesian charts, heat maps and biplots. Pure.
import type { TFunction } from "i18next";

import type { ChartLine, ExplorationChartSpec, ExtraLine } from "@/plots/explorationCharts";
import { downsampleMatrix, paddedRange, type XYPoint } from "@/plots/explorationData";
import { MAX_PANEL_SERIES, type FigurePanel, specToFigurePanel } from "@/plots/figureComposer";
import type { HeatmapModel } from "@/plots/HeatmapCanvas";
import { valueRange } from "@/plots/lineTrace";
import type { BiplotData } from "@/plots/stage8Specs";
import { axisLabel, columnFormatter, formatValue, signalLabel } from "@/plots/units";

type Cell = number | string | null;
type Numbers = readonly (number | null)[];

interface AxisText {
  text?: string | null;
  key?: string | null;
  unit?: string | null;
}

/** One entry of `series`; which fields it has depends on `type` (the plot blocks' `apply`). */
export interface FigureSeriesData {
  type: string;
  panel?: number | null;
  name?: string;
  column?: string;
  x?: readonly Cell[];
  y?: readonly unknown[];
  z?: readonly Numbers[];
  rows?: readonly unknown[] | null;
  labels?: readonly Cell[] | null;
  names?: readonly Cell[];
  color?: Numbers | null;
  sd?: Numbers | null;
  error?: Numbers | null;
  n?: number | readonly number[] | null;
  q1?: number;
  median?: number;
  mean?: number;
  q3?: number;
  whisker_low?: number;
  whisker_high?: number;
  outliers?: Numbers;
  points?: Numbers;
  grid?: Numbers | null;
  density?: Numbers | null;
  edges?: Numbers;
  heights?: Numbers;
  curve_x?: Numbers | null;
  curve_y?: Numbers | null;
  loadings?: readonly Numbers[];
  range?: Numbers;
  letter?: string;
  figure?: FigureData;
}

export interface FigureData {
  kind: string;
  title?: string;
  series: readonly FigureSeriesData[];
  encodings?: Readonly<Record<string, unknown>>;
  subplots?: { titles?: readonly string[] };
  axis_labels?: { x?: AxisText; y?: AxisText };
  warnings?: readonly { code: string; params?: Readonly<Record<string, unknown>> }[];
}

export function isFigure(value: unknown): value is FigureData {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as FigureData).kind === "string" &&
    Array.isArray((value as FigureData).series)
  );
}

export type FigureChart =
  | { type: "chart"; title: string; spec: ExplorationChartSpec }
  | { type: "heatmap"; title: string; model: HeatmapModel }
  | { type: "biplot"; title: string; data: BiplotData }
  | { type: "figure"; title: string; figure: FigureData; limits: Limits };

export interface Limits {
  x?: [number, number] | undefined;
  y?: [number, number] | undefined;
}

const signed = (text: string): string => text.replaceAll("-", "−");
const num = (value: unknown): number => (typeof value === "number" ? value : Number.NaN);
const floats = (values: readonly unknown[] | null | undefined): Float64Array =>
  Float64Array.from(values ?? [], num);

/** Axis names the blocks give as translation keys (`plot.axis.*`). */
const AXIS_DEFAULTS: Readonly<Record<string, string>> = {
  "plot.axis.count": "Count",
  "plot.axis.density": "Density",
  "plot.axis.row": "Row",
  "plot.axis.variable": "Variable",
  "plot.axis.sample": "Sample",
  "plot.axis.pixel_x": "Pixel x",
  "plot.axis.pixel_y": "Pixel y",
};

function axisText(label: AxisText | undefined, t: TFunction): string {
  const { text, key, unit } = label ?? {};
  if (!text && key === "plot.axis.spectral") return axisLabel(unit ?? "index", t);
  if (!text && key === "plot.axis.signal") return signalLabel(unit ?? "arbitrary", t);
  const name = text ?? (key ? t(key, { defaultValue: AXIS_DEFAULTS[key] ?? key }) : "");
  return unit ? `${name} (${unit})` : name;
}

interface Frame {
  title: string;
  xLabel: string;
  yLabel: string;
}

function ranged(values: readonly ArrayLike<number>[]): [number, number] {
  return valueRange(values) ?? [0, 1];
}

/** The text a screen reader gets for a chart. */
function summaryOf(frame: Frame, count: number, groups: number, y: [number, number], t: TFunction) {
  const text = columnFormatter(y, 4);
  return t("plots.exploration.summary_groups", {
    title: frame.title,
    count,
    groups,
    yLabel: frame.yLabel,
    yMin: signed(text(y[0])),
    yMax: signed(text(y[1])),
  });
}

/** Spectra, means and table lines of one panel: one colour per group and y column. */
function lineSpec(
  series: readonly FigureSeriesData[],
  frame: Frame,
  breaks: readonly number[],
  t: TFunction,
): ExplorationChartSpec {
  const several = new Set(series.map((item) => item.column)).size > 1;
  const nameOf = (item: FigureSeriesData) =>
    [item.name, several ? item.column : ""].filter(Boolean).join(" · ");
  const groups = [...new Set(series.map(nameOf))];
  const lines: ChartLine[] = [];
  const bands: ExtraLine[] = [];
  /** A line must not cross the gap between two ranges of the axis. */
  const cut = (x: Float64Array, y: Float64Array) => {
    if (breaks.length === 0) return { x, y };
    const xs = Array.from(x);
    const ys = Array.from(y);
    for (const at of [...breaks].reverse()) {
      xs.splice(at, 0, ((xs[at - 1] ?? 0) + (xs[at] ?? 0)) / 2);
      ys.splice(at, 0, Number.NaN);
    }
    return { x: Float64Array.from(xs), y: Float64Array.from(ys) };
  };
  for (const item of series) {
    const label = nameOf(item);
    const colour = groups.indexOf(label);
    const x = floats(item.x);
    if (item.type === "lines") {
      ((item.y ?? []) as readonly Numbers[]).forEach((row, i) => {
        const id = String(item.labels?.[i] ?? item.rows?.[i] ?? i + 1);
        const value = item.color?.[i];
        const name = [label, id, value == null ? "" : formatValue(value)].filter(Boolean);
        lines.push({ label: name.join(" · "), colour, ...cut(x, floats(row)) });
      });
      continue;
    }
    const y = floats(item.y);
    lines.push({ label, colour, ...cut(x, y) });
    const spread = item.sd ?? item.error;
    if (spread != null) {
      for (const sign of [-1, 1]) {
        const edge = Float64Array.from(y, (value, i) => value + sign * num(spread[i]));
        bands.push({ ...cut(x, edge), colour, dashed: true });
      }
    }
  }
  const xRange = ranged(lines.map((line) => line.x));
  const yRange = ranged([...lines, ...bands].map((line) => line.y));
  const xText = columnFormatter(xRange, 5, false);
  const yText = columnFormatter(yRange, 4, false);
  const count = lines.reduce((sum, line) => sum + line.x.length, 0);
  return {
    kind: "line",
    ...frame,
    summary: summaryOf(frame, count, groups.length, yRange, t),
    x: Float64Array.from(lines[0]?.x ?? []),
    y: Float64Array.from(lines[0]?.y ?? []),
    readouts: [],
    lines,
    extraLines: bands,
    lineReadout: (line, index) => {
      const at = t("plots.exploration.readout_values", {
        xLabel: frame.xLabel,
        x: signed(xText(line.x[index])),
        yLabel: frame.yLabel,
        y: signed(yText(line.y[index])),
      });
      return line.label === "" ? at : `${line.label} · ${at}`;
    },
    legend: groups.length > 1 ? groups : [],
    xRange: xRange[0] < xRange[1] ? xRange : paddedRange(xRange),
    yRange: paddedRange(yRange, 0.06),
  };
}

/** Points of one panel, coloured by group or by a scale. */
function scatterSpec(
  series: readonly FigureSeriesData[],
  frame: Frame,
  groups: readonly string[],
  encodings: Readonly<Record<string, unknown>>,
  t: TFunction,
): ExplorationChartSpec {
  const scale = encodings["color_scale"] === true;
  const points: XYPoint[] = series.flatMap((item) =>
    (item.x ?? []).map((x, i) => {
      const colour = scale ? item.color?.[i] : groups.indexOf(item.name ?? "");
      return {
        row: num(item.rows?.[i]),
        sampleId: String(item.labels?.[i] ?? item.rows?.[i] ?? i),
        x: num(x),
        y: num(item.y?.[i]),
        ...(colour == null || (!scale && groups.length === 0) ? {} : { colour }),
      };
    }),
  );
  const x = Float64Array.from(points, (p) => p.x);
  const y = Float64Array.from(points, (p) => p.y);
  const xRange = paddedRange(x);
  const yRange = paddedRange(y);
  const xText = columnFormatter(x, 4);
  const yText = columnFormatter(y, 4);
  const by = String(encodings["color_by"] ?? "");
  const colours = points.flatMap((p) => (p.colour === undefined ? [] : [p.colour]));
  const identity = ranged([x, y]);
  return {
    kind: "scatter",
    ...frame,
    summary: t("plots.exploration.summary_xy", {
      title: frame.title,
      count: points.length,
      xLabel: frame.xLabel,
      xMin: signed(xText(xRange[0])),
      xMax: signed(xText(xRange[1])),
      yLabel: frame.yLabel,
      yMin: signed(yText(yRange[0])),
      yMax: signed(yText(yRange[1])),
    }),
    x,
    y,
    points,
    readouts: points.map((p) =>
      t("plots.exploration.readout_xy", {
        id: p.sampleId,
        xLabel: frame.xLabel,
        x: signed(xText(p.x)),
        yLabel: frame.yLabel,
        y: signed(yText(p.y)),
      }),
    ),
    ...(scale
      ? {
          colour: {
            kind: "continuous" as const,
            name: by,
            // Not `Math.min(...colours)`: one argument per point overflows the stack.
            min: colours.reduce((a, b) => Math.min(a, b), Infinity),
            max: colours.reduce((a, b) => Math.max(a, b), -Infinity),
          },
        }
      : groups.length > 0
        ? {
            colour: { kind: "category" as const, name: by, categories: [...groups] },
            legend: groups,
          }
        : {}),
    ...(encodings["identity_line"] === true
      ? {
          extraLines: [
            {
              x: Float64Array.from(identity),
              y: Float64Array.from(identity),
              colour: "muted" as const,
              dashed: true,
            },
          ],
        }
      : {}),
    xRange,
    yRange,
  };
}

/** Box or violin per group; the statistics are the block's, nothing is recomputed. */
function boxSpec(
  series: readonly FigureSeriesData[],
  frame: Frame,
  encodings: Readonly<Record<string, unknown>>,
  t: TFunction,
): ExplorationChartSpec {
  const violin = series.some((item) => item.type === "violin");
  const boxes = series.map((item) => ({
    label: item.name ?? "",
    count: num(item.n),
    q1: num(item.q1),
    median: num(item.median),
    q3: num(item.q3),
    lower: num(item.whisker_low),
    upper: num(item.whisker_high),
    // `points` is every value when they are asked for, else (box) only the outliers.
    outliers: floats(encodings["show_points"] === true ? item.points : item.outliers),
    violin: { x: floats(item.grid), y: floats(item.density), bandwidth: 0 },
  }));
  const values = boxes.flatMap((box) => [box.lower, box.upper, ...box.outliers, ...box.violin.x]);
  const yRange = paddedRange(values);
  const yText = columnFormatter(yRange, 4);
  return {
    kind: "box_violin",
    ...frame,
    summary: summaryOf(
      frame,
      boxes.reduce((sum, box) => sum + box.count, 0),
      boxes.length,
      yRange,
      t,
    ),
    x: Float64Array.from(boxes, (_, i) => i),
    y: Float64Array.from(boxes, (box) => box.median),
    readouts: boxes.map((box, i) => {
      const values = {
        group: box.label,
        count: box.count,
        lower: signed(yText(box.lower)),
        upper: signed(yText(box.upper)),
        q1: signed(yText(box.q1)),
        median: signed(yText(box.median)),
        q3: signed(yText(box.q3)),
      };
      // A violin does not list its outliers, so none are counted for it.
      return violin
        ? t("viewers.figure.readout_violin", {
            ...values,
            defaultValue:
              "{{group}} · n={{count}} · whiskers {{lower}} to {{upper}} · Q1={{q1}} · median={{median}} · Q3={{q3}}",
          })
        : t("plots.exploration.readout_box", {
            ...values,
            outliers: series[i]?.outliers?.length ?? 0,
          });
    }),
    boxes,
    ...(encodings["show_mean"] === true
      ? {
          extraLines: series.map((item, i) => ({
            x: Float64Array.from([i - 0.24, i + 0.24]),
            y: Float64Array.from([num(item.mean), num(item.mean)]),
            colour: "muted" as const,
            dashed: true,
          })),
        }
      : {}),
    categories: boxes.map((box) => box.label),
    // A violin's points are drawn with its box, so asking for points shows both.
    style: { box: !violin || encodings["show_points"] === true, violin },
    xRange: [-0.5, boxes.length - 0.5],
    yRange,
  };
}

function barSpec(
  series: readonly FigureSeriesData[],
  frame: Frame,
  t: TFunction,
): ExplorationChartSpec {
  const bars = series.flatMap((item) =>
    (item.x ?? []).map((x, i) => ({
      label: String(x ?? ""),
      mean: num(item.y?.[i]),
      sd: item.error?.[i] ?? 0,
      count: typeof item.n === "object" ? (item.n?.[i] ?? 1) : 1,
    })),
  );
  const ends = bars.flatMap((bar) => [bar.mean - bar.sd, bar.mean + bar.sd]);
  const [low, high] = paddedRange(ends, 0.06, true);
  // Bars stand on zero: without a negative value there is nothing below it.
  const yRange: [number, number] = [ends.some((end) => end < 0) ? low : 0, high];
  const yText = columnFormatter(yRange, 4);
  return {
    kind: "bar",
    ...frame,
    summary: summaryOf(frame, bars.length, bars.length, yRange, t),
    x: Float64Array.from(bars, (_, i) => i),
    y: Float64Array.from(bars, (bar) => bar.mean),
    readouts: bars.map((bar) =>
      t("plots.exploration.readout_bar", {
        group: bar.label,
        mean: signed(yText(bar.mean)),
        sd: signed(yText(bar.sd)),
        count: bar.count,
      }),
    ),
    bars,
    categories: bars.map((bar) => bar.label),
    xRange: [-0.5, bars.length - 0.5],
    yRange,
  };
}

/** One group's histogram: the block's bins, and its curve on the same scale. */
function histogramSpec(
  item: FigureSeriesData,
  frame: Frame,
  density: boolean,
  t: TFunction,
): ExplorationChartSpec {
  const edges = floats(item.edges);
  const heights = floats(item.heights);
  const centres = Float64Array.from(heights, (_, i) => (num(edges[i]) + num(edges[i + 1])) / 2);
  const kde = { x: floats(item.curve_x), y: floats(item.curve_y), bandwidth: 0 };
  const yRange: [number, number] = [0, paddedRange([...heights, ...kde.y], 0.06, true)[1]];
  const xText = columnFormatter(edges, 4);
  return {
    kind: "histogram_kde",
    ...frame,
    summary: summaryOf(frame, num(item.n), 1, yRange, t),
    x: centres,
    y: heights,
    readouts: Array.from(heights, (height, i) => {
      // The height is a count or a density; a density is a count over n x bin width.
      const area = num(item.n) * (num(edges[i + 1]) - num(edges[i]));
      return t("plots.exploration.readout_histogram", {
        from: signed(xText(edges[i] ?? Number.NaN)),
        to: signed(xText(edges[i + 1] ?? Number.NaN)),
        count: Math.round(density ? height * area : height),
        density: formatValue(density ? height : height / area),
      });
    }),
    histogram: { edges, counts: heights, density: heights, centres, kde },
    xRange: [edges[0] ?? 0, edges[edges.length - 1] ?? 1],
    yRange,
  };
}

/** A heat map or an image, averaged down to at most 200 cells a side. */
function matrixModel(
  item: FigureSeriesData,
  frame: Frame,
  correlation: boolean,
  valueLabel: string,
  t: TFunction,
): HeatmapModel {
  const z = item.z ?? [];
  const sourceRows = z.length;
  const sourceCols = z[0]?.length ?? 0;
  const raw = floats(z.flat());
  const [min, max] = ranged([raw]);
  const sampled = downsampleMatrix(raw, sourceRows, sourceCols);
  const pick = (labels: readonly unknown[] | undefined, size: number, count: number) =>
    Array.from({ length: count }, (_, i) => {
      const at = Math.floor(((i + 0.5) * size) / count);
      return String(labels?.[at] ?? at + 1);
    });
  return {
    ...sampled,
    kind: correlation ? "correlation_matrix" : "heatmap",
    ...frame,
    valueLabel,
    rowLabels: pick(item.y, sourceRows, sampled.rows),
    colLabels: pick(item.x, sourceCols, sampled.cols),
    sourceRows,
    sourceCols,
    min: correlation ? -1 : min,
    max: correlation ? 1 : max,
    summary: t("plots.exploration.summary_matrix", {
      title: frame.title,
      rows: sourceRows,
      cols: sourceCols,
      shownRows: sampled.rows,
      shownCols: sampled.cols,
      valueLabel,
      min: formatValue(min),
      max: formatValue(max),
    }),
  };
}

function biplotData(
  series: readonly FigureSeriesData[],
  frame: Frame,
  encodings: Readonly<Record<string, unknown>>,
): BiplotData {
  const ratio = (encodings["explained_variance_ratio"] ?? []) as Numbers;
  const share = (label: string, i: number) => {
    const value = ratio[i];
    return value == null ? label : `${label} (${(100 * value).toFixed(1)} %)`;
  };
  const vectors = series.find((item) => item.type === "vectors");
  return {
    title: frame.title,
    xLabel: share(frame.xLabel, 0),
    yLabel: share(frame.yLabel, 1),
    points: series
      .filter((item) => item.type === "points")
      .flatMap((item) =>
        (item.x ?? []).map((x, i) => ({
          x: num(x),
          y: num(item.y?.[i]),
          label: String(item.labels?.[i] ?? item.rows?.[i] ?? i),
          group: item.name === "" ? undefined : item.name,
        })),
      ),
    loadings: (vectors?.loadings ?? []).map((loading, i) => ({
      label: String(vectors?.names?.[i] ?? i + 1),
      x: num(loading[0]),
      y: num(loading[1]),
    })),
  };
}

const kindTitle = (kind: string, t: TFunction): string =>
  // The combined figure is the one kind not named like its block (`plot.combine`).
  t(`blocks.plot.${kind === "combined" ? "combine" : kind}.title`, {
    defaultValue: kind.replaceAll("_", " "),
  });

/** A chart's limits replaced by those a combined figure shares. */
function limited(spec: ExplorationChartSpec, limits: Limits): ExplorationChartSpec {
  return {
    ...spec,
    ...(limits.x && spec.categories === undefined ? { xRange: paddedRange(limits.x) } : {}),
    ...(limits.y ? { yRange: paddedRange(limits.y) } : {}),
  };
}

/** Everything to draw for a figure, one chart per panel (per group for histograms). */
export function figureCharts(figure: FigureData, t: TFunction, limits: Limits = {}): FigureChart[] {
  const { series } = figure;
  const encodings = figure.encodings ?? {};
  const titles = figure.subplots?.titles ?? [];
  const title = figure.title || kindTitle(figure.kind, t);
  const xLabel = axisText(figure.axis_labels?.x, t);
  // A line plot of several columns names none of them on its y axis.
  const yLabel = axisText(figure.axis_labels?.y, t) || t("plots.exploration.value_column");

  if (figure.kind === "combined") {
    const shared: Limits = {
      x: (encodings["x_limits"] as [number, number] | null | undefined) ?? undefined,
      y: (encodings["y_limits"] as [number, number] | null | undefined) ?? undefined,
    };
    return series.flatMap((item, i) =>
      isFigure(item.figure)
        ? [
            {
              type: "figure" as const,
              title: [item.letter, titles[i] || kindTitle(item.figure.kind, t)]
                .filter(Boolean)
                .join(" "),
              figure: item.figure,
              limits: shared,
            },
          ]
        : [],
    );
  }

  if (figure.kind === "linear_projection") {
    const data = biplotData(series, { title, xLabel, yLabel }, encodings);
    return data.points.length === 0 ? [] : [{ type: "biplot", title, data }];
  }

  const groups = [...new Set(series.map((item) => item.name ?? "").filter(Boolean))];
  const panels = [...new Set(series.map((item) => item.panel ?? -1))].sort((a, b) => a - b);
  return panels.flatMap((panel): FigureChart[] => {
    const items = series.filter((item) => (item.panel ?? -1) === panel);
    const name = titles[panel] ?? "";
    const panelTitle = panels.length > 1 && name !== "" ? `${title} · ${name}` : title;
    const frame = { title: panelTitle, xLabel, yLabel };
    const chart = (spec: ExplorationChartSpec): FigureChart => ({
      type: "chart",
      title: spec.title,
      spec: limited(spec, limits),
    });
    const [first] = items;
    if (first === undefined) return [];
    switch (first.type) {
      case "lines":
      case "line":
      case "mean": {
        const spec = lineSpec(items, frame, (encodings["breaks"] ?? []) as number[], t);
        const reversed = encodings["x_reversed"] === true ? { xDirection: -1 as const } : {};
        const lines = (encodings["reference_lines"] ?? []) as { axis: string; value: number }[];
        const references = lines.map(({ axis, value }) => ({
          x: Float64Array.from(axis === "x" ? [value, value] : spec.xRange),
          y: Float64Array.from(axis === "y" ? [value, value] : spec.yRange),
          colour: "muted" as const,
          dashed: true,
        }));
        return [
          chart({ ...spec, ...reversed, extraLines: [...(spec.extraLines ?? []), ...references] }),
        ];
      }
      case "points":
        return [chart(scatterSpec(items, frame, groups, encodings, t))];
      case "box":
      case "violin":
        return [chart(boxSpec(items, frame, encodings, t))];
      case "bars": {
        const spec = barSpec(items, frame, t);
        const lines = (encodings["reference_lines"] ?? []) as { value: number }[];
        return [
          chart({
            ...spec,
            extraLines: lines.map(({ value }) => ({
              x: Float64Array.from(spec.xRange),
              y: Float64Array.from([value, value]),
              colour: "muted" as const,
              dashed: true,
            })),
          }),
        ];
      }
      case "histogram":
        return items.map((item) =>
          chart(
            histogramSpec(
              item,
              { ...frame, title: [panelTitle, item.name].filter(Boolean).join(" · ") },
              encodings["stat"] === "density",
              t,
            ),
          ),
        );
      case "heatmap":
      case "image": {
        const correlation = encodings["content"] === "correlation";
        const value = correlation
          ? t("plots.exploration.correlation_axis")
          : t("plots.exploration.value_column");
        const heading = first.type === "image" && name !== "" ? `${title} · ${name}` : panelTitle;
        const model = matrixModel(first, { ...frame, title: heading }, correlation, value, t);
        return [{ type: "heatmap", title: heading, model }];
      }
      case "area_spectrum": {
        // The mean spectrum of the selected area of a spectral map.
        const unit = String(encodings["axis_unit"] ?? "index");
        const signal = String(encodings["signal_unit"] ?? "arbitrary");
        const heading = t("viewers.figure.selected_area", {
          defaultValue: "Mean spectrum of the selected area",
        });
        const area = {
          title: heading,
          xLabel: axisLabel(unit, t),
          yLabel: signalLabel(signal, t),
        };
        return [chart(lineSpec(items, area, [], t))];
      }
      default:
        return [];
    }
  });
}

/** The panel "Add to figure" puts into the figure composer, or null for a chart it cannot draw. */
export function composerPanel(spec: ExplorationChartSpec, id: string): FigurePanel | null {
  if (spec.kind === "scatter") return specToFigurePanel(spec, id);
  if (spec.lines === undefined) return null;
  const series = spec.lines.slice(0, MAX_PANEL_SERIES).map((line) => {
    const x = Array.from(line.x);
    const y = Array.from(line.y);
    const kept = x.flatMap((value, i) =>
      Number.isFinite(value) && Number.isFinite(y[i]) ? [i] : [],
    );
    return {
      x: kept.map((i) => x[i] as number),
      y: kept.map((i) => y[i] as number),
      ...(line.label === "" ? {} : { label: line.label }),
    };
  });
  return {
    id,
    kind: "line",
    series,
    x_label: spec.xLabel,
    y_label: spec.yLabel,
    title: spec.title,
    invert_x: spec.xDirection === -1,
  };
}
