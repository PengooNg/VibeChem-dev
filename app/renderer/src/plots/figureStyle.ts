// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/figureStyle.ts — the parts of a plot block's `FigureSpec` (`plot/_common.py`)
// that lie over its charts: the Style section, point sizes, notches and row numbers. Pure, but for the
// serif face, which loads when the first figure asks for it.
import type { FigureChart, FigureData, FigureSeriesData, Limits } from "@/viewers/figure";

import type { ChartStyle, ExplorationChartSpec } from "./explorationCharts";
import { PALETTES } from "./palette";
import { reading } from "./readout";
import { columnFormatter } from "./units";

/** The app's own plot text in rem, and the block defaults in points that stand for the app's look. */
const TEXT_REM = 0.75;
const DEFAULT_TEXT_PT = 8;
const DEFAULT_TITLE_PT = 6;
const PX_PER_PT = 4 / 3;

const FONTS = ["sans-serif", "serif", "monospace"] as const;
const FONT_TOKENS = {
  "sans-serif": "--font-ui",
  serif: "--font-read",
  monospace: "--font-mono",
} as const;
let serif: Promise<unknown> | undefined;
/** The face of `--font-read`. Its file is fetched too: a canvas draws only with a face it has. */
function loadSerif(): void {
  serif ??= import("@fontsource-variable/source-serif-4")
    .then(() => document.fonts.load('12px "Source Serif 4 Variable"'))
    .catch((error: unknown) => {
      serif = undefined; // the next figure tries again
      console.error("[figure] serif font not loaded", error);
    });
}
const LEGEND_POSITIONS = ["right", "bottom", "top", "inside", "none"] as const;

const oneOf = <T extends string>(choices: readonly T[], value: unknown): T | undefined =>
  choices.find((choice) => choice === value);
const between = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : undefined;

/**
 * The Style section of a figure. It comes from a project file, so only known names and sizes within
 * the limits of `StyleParams` pass; no text of the file ever reaches a font or a CSS value.
 */
export function chartStyleOf(style: unknown): ChartStyle {
  const given = (typeof style === "object" && style !== null ? style : {}) as Record<
    string,
    unknown
  >;
  const known = {
    font: oneOf(FONTS, given["font"]),
    fontSize: between(given["font_size"], 4, 24),
    palette: oneOf(PALETTES, given["palette"]),
    legendPosition: oneOf(LEGEND_POSITIONS, given["legend_position"]),
    legendSize: between(given["legend_size"], 4, 24),
    titleDistance: between(given["title_distance"], 0, 50),
  };
  if (known.font === "serif") loadSerif();
  return Object.fromEntries(Object.entries(known).filter(([, value]) => value !== undefined));
}

/** The canvas font of a chart, and the em its axes are laid out with: 1 rem for the app's own size. */
export function chartFont(
  { font = "sans-serif", fontSize = DEFAULT_TEXT_PT }: ChartStyle,
  token: (name: string) => string,
): { font: string; em: number } {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const em = (rem * fontSize) / DEFAULT_TEXT_PT;
  return { font: `${String(em * TEXT_REM)}px ${token(FONT_TOKENS[font]) || font}`, em };
}

/** CSS font of the legend; it grows with the zoom of the page like all text. */
export function legendFont({ font, legendSize }: ChartStyle): {
  fontFamily?: string;
  fontSize?: string;
} {
  return {
    ...(font === undefined ? {} : { fontFamily: `var(${FONT_TOKENS[font]})` }),
    ...(legendSize === undefined
      ? {}
      : { fontSize: `${String((legendSize / DEFAULT_TEXT_PT) * TEXT_REM)}rem` }),
  };
}

/** Extra px between an axis and its title; negative brings the title closer. */
export const titleGap = ({ titleDistance = DEFAULT_TITLE_PT }: ChartStyle): number =>
  (titleDistance - DEFAULT_TITLE_PT) * PX_PER_PT;

/** How many colours a chart shares out between its groups. */
export function colourCount(spec: ExplorationChartSpec): number {
  return Math.max(
    spec.legend?.length ?? 0,
    spec.categories?.length ?? 0,
    spec.colour?.categories?.length ?? 0,
    (spec.lines ?? []).reduce((most, line) => Math.max(most, line.colour + 1), 1),
  );
}

type Series = FigureSeriesData & {
  size?: readonly (number | null)[] | null;
  notch_low?: number | null;
  notch_high?: number | null;
};

/** One value for each point of these series, in the order the charts have them. */
const perPoint = (
  series: readonly Series[],
  valueOf: (item: Series, at: number) => unknown,
): number[] =>
  series.flatMap((item) =>
    (item.x ?? []).map((_, at) => {
      const value = valueOf(item, at);
      return typeof value === "number" ? value : Number.NaN;
    }),
  );

function withSizes(
  spec: ExplorationChartSpec,
  series: readonly Series[],
  size: NonNullable<ExplorationChartSpec["size"]>,
): ExplorationChartSpec {
  const values = perPoint(series, (item, at) => item.size?.[at]);
  const text = columnFormatter(values, 4);
  return {
    ...spec,
    size,
    points: spec.points?.map((point, i) => ({ ...point, size: values[i] ?? Number.NaN })) ?? [],
    readouts: spec.readouts.map((readout, i) => {
      const value = values[i] ?? Number.NaN;
      const shown = Number.isFinite(value) ? text(value).replaceAll("-", "−") : "–";
      return { ...readout, values: [...readout.values, reading(size.name, shown)] };
    }),
  };
}

function withNotches(
  spec: ExplorationChartSpec,
  series: readonly Series[],
  fixedY: boolean,
): ExplorationChartSpec {
  let [low, high] = spec.yRange;
  const boxes = (spec.boxes ?? []).map((box, i) => {
    const { notch_low: from, notch_high: to } = series[i] ?? {};
    if (typeof from !== "number" || typeof to !== "number") return box;
    if (!fixedY) [low, high] = [Math.min(low, from), Math.max(high, to)]; // it can pass the whiskers
    return { ...box, notch: [from, to] as const };
  });
  return { ...spec, boxes, yRange: [low, high] };
}

/** The charts of a figure with the figure's style, point sizes, notches and row numbers. */
export function withFigureDetails(
  charts: readonly FigureChart[],
  figure: FigureData & { style?: unknown },
  limits: Limits = {},
): FigureChart[] {
  const style = chartStyleOf(figure.style);
  const series: readonly Series[] = figure.series;
  const { size_by: sizeBy, notch } = figure.encodings ?? {};
  // `figureCharts` makes one chart per panel of points or boxes, in the order of the panels.
  const panels = [...new Set(series.map((item) => item.panel ?? -1))].sort((a, b) => a - b);
  let size: ExplorationChartSpec["size"];
  if (typeof sizeBy === "string") {
    size = { name: sizeBy, min: Infinity, max: -Infinity };
    for (const value of perPoint(series, (item, at) => item.size?.[at])) {
      if (!Number.isFinite(value)) continue;
      size.min = Math.min(size.min, value);
      size.max = Math.max(size.max, value);
    }
  }
  return charts.map((chart, i): FigureChart => {
    switch (chart.type) {
      case "figure":
        return chart; // it has a style of its own
      case "heatmap":
        return { ...chart, model: { ...chart.model, style } };
      case "biplot": {
        const rows = perPoint(
          series.filter((item) => item.type === "points"),
          (item, at) => item.rows?.[at],
        );
        const points = chart.data.points.map((point, at) => ({ ...point, row: rows[at] }));
        return { ...chart, data: { ...chart.data, points, style } };
      }
      case "chart": {
        const items = series.filter((item) => (item.panel ?? -1) === panels[i]);
        let { spec } = chart;
        if (spec.kind === "scatter" && size !== undefined) spec = withSizes(spec, items, size);
        if (spec.boxes !== undefined && notch === true) {
          spec = withNotches(spec, items, limits.y !== undefined);
        }
        return { ...chart, spec: { ...spec, style: { ...style, ...spec.style } } };
      }
    }
  });
}
