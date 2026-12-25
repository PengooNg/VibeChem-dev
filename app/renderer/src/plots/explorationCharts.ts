// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/explorationCharts.ts — shared uPlot/Canvas 2D renderer for the Cartesian
// exploration views. All marks are drawn in one canvas hook; there are no per-row DOM elements.
import "uplot/dist/uPlot.min.css";

import uPlot from "uplot";

import {
  applyView,
  type ChartView,
  type PlotArea,
  pointerControls,
  reportArea,
  type ViewHandle,
} from "./chartView";
import {
  type BiplotVector,
  type BoxGroup,
  type GroupBar,
  type HistogramKde,
  paddedRange,
  type PlotKind,
  type XYPoint,
  type XYSeries,
} from "./explorationData";
import { type Linear, linear, traceLine, tracePlan } from "./lineTrace";
import type { ReadoutData } from "./readout";
import { nearestPointIndex } from "./scatterData";
import { chartFont, colourCount, titleGap } from "./figureStyle";
import { type PaletteName, paletteColour, scaleColour, viridis } from "./palette";
import { INTEGER_STEPS, tickLabels } from "./units";

export type CartesianPlotKind = Exclude<
  PlotKind,
  "heatmap" | "correlation_matrix" | "confusion_matrix" | "dendrogram"
>;

export interface ExtraLine {
  x: Float64Array;
  y: Float64Array;
  /** Named token, or a categorical colour index (colour-blind-safe palette). */
  colour?: "primary" | "muted" | "viridis" | number;
  dashed?: boolean;
}

/** One of several named lines: hovering it makes the others pale. */
export interface ChartLine {
  label: string;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  /** Index of the categorical colour. */
  colour: number;
}

/** What is drawn of each group; everything is on unless it says `false`. */
export interface ChartStyle {
  box?: boolean;
  violin?: boolean;
  outliers?: boolean;
  /** The density curve over a histogram. */
  density?: boolean;
  /** ± SD on bars. */
  errorBars?: boolean;
  /** Each box or bar in its own colour; off unless it says `true`. */
  colourGroups?: boolean;
  // The Style section of the plot blocks; without a value the app's own look.
  font?: "sans-serif" | "serif" | "monospace";
  /** Points; 8 is the size of the app's own plot text. */
  fontSize?: number;
  palette?: PaletteName;
  legendPosition?: "right" | "bottom" | "top" | "inside" | "none";
  legendSize?: number;
  /** Points between an axis and its title; 6 is the app's own distance. */
  titleDistance?: number;
}

export interface ExplorationChartSpec {
  kind: CartesianPlotKind;
  title: string;
  xLabel: string;
  yLabel: string;
  summary: string;
  x: Float64Array;
  y: Float64Array;
  readouts: readonly ReadoutData[];
  xRange: [number, number];
  yRange: [number, number];
  points?: XYPoint[];
  colour?: XYSeries["colour"];
  /** What the point sizes stand for; one range for all panels, so they can be compared. */
  size?: { name: string; min: number; max: number };
  boxes?: BoxGroup[];
  histogram?: HistogramKde;
  bars?: GroupBar[];
  vectors?: BiplotVector[];
  extraLines?: ExtraLine[];
  categories?: readonly string[];
  zero?: "x" | "y" | "both";
  xDirection?: 1 | -1;
  /** Named lines, drawn instead of the single line of `x` and `y`. */
  lines?: readonly ChartLine[];
  lineReadout?: (line: ChartLine, index: number) => ReadoutData;
  /** x counts something (folds, latent variables): its ticks are whole numbers only (F-15). */
  integerX?: boolean;
  /** Draw every (x, y) as a point of its own, alone or on the line. */
  markers?: "only" | "with_line";
  style?: ChartStyle;
  /** Names of the categorical colours, in their order. */
  legend?: readonly string[];
}

export interface ExplorationChart extends ViewHandle {
  plot: uPlot;
  /** Mark the points of these rows. */
  setSelected: (rows: readonly number[]) => void;
  /** The row of the nearest scatter point to a position in chart CSS pixels, or `null`. */
  rowAt: (pos: { x: number; y: number }, radius?: number) => number | null;
  destroy: () => void;
}

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

const POINT_RADIUS = 3.25;
const SIZE_RADII = [2.5, 10] as const;

/**
 * Radius of each point in CSS px: its area grows in a straight line with the value. One value for all
 * points gives the usual radius, and `NaN` says that a point has none.
 */
export function pointRadii(
  points: readonly XYPoint[],
  { min, max }: { min: number; max: number },
): Float64Array {
  const [small, large] = SIZE_RADII;
  return Float64Array.from(points, ({ size = Number.NaN }) => {
    if (!Number.isFinite(size)) return Number.NaN;
    if (!(max > min)) return POINT_RADIUS;
    // Halves: the span of two very large numbers of opposite sign is not finite.
    const share = Math.min(1, Math.max(0, (size / 2 - min / 2) / (max / 2 - min / 2)));
    return Math.sqrt(small ** 2 + share * (large ** 2 - small ** 2));
  });
}

/** Opacity of everything beside the point, line or group under the pointer. */
const DIMMED = 0.25;

function drawLine(
  u: uPlot,
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  colour: string,
  dashed: boolean,
  width = 1.6,
): void {
  const dpr = window.devicePixelRatio || 1;
  // Any two values fix the linear map of an axis.
  const map = (key: "x" | "y"): Linear =>
    linear(0, 1, u.valToPos(0, key, true), u.valToPos(1, key, true));
  u.ctx.strokeStyle = colour;
  u.ctx.lineWidth = width * dpr;
  u.ctx.setLineDash(dashed ? [5 * dpr, 4 * dpr] : []);
  u.ctx.beginPath();
  traceLine(u.ctx, y, tracePlan(x, 0, Math.min(x.length, y.length) - 1, map("x"), dpr), map("y"));
  u.ctx.stroke();
  u.ctx.setLineDash([]);
}

/** The point of `lines` closest to the pointer, in pixels. */
function nearestOnLines(
  lines: readonly ChartLine[],
  toX: (value: number) => number,
  toY: (value: number) => number,
  left: number,
  top: number,
): { line: number; index: number } {
  let best = { line: -1, index: -1 };
  let bestGap = Infinity;
  lines.forEach((line, at) => {
    for (let i = 0; i < line.x.length; i++) {
      const x = line.x[i] ?? Number.NaN;
      const y = line.y[i] ?? Number.NaN;
      const gap = Math.hypot(toX(x) - left, toY(y) - top);
      if (gap < bestGap) {
        bestGap = gap;
        best = { line: at, index: i };
      }
    }
  });
  return best;
}

/** Every (x, y) the vertical scale must reach, to fit it to a part of the x axis. */
function* extents(spec: ExplorationChartSpec): Generator<readonly [number, number]> {
  const pairs = function* (x: ArrayLike<number>, y: ArrayLike<number>) {
    for (let i = 0; i < x.length; i++) yield [x[i] ?? Number.NaN, y[i] ?? Number.NaN] as const;
  };
  for (const line of spec.lines ?? []) yield* pairs(line.x, line.y);
  if (spec.lines === undefined) yield* pairs(spec.x, spec.y);
  for (const line of spec.extraLines ?? []) yield* pairs(line.x, line.y);
  for (const [i, box] of (spec.boxes ?? []).entries()) {
    for (const y of [box.lower, box.upper, ...(box.notch ?? []), ...box.outliers]) yield [i, y];
  }
  for (const [i, bar] of (spec.bars ?? []).entries()) {
    for (const y of [0, bar.mean - bar.sd, bar.mean + bar.sd]) yield [i, y];
  }
  if (spec.histogram !== undefined) {
    for (const x of spec.x) yield [x, 0];
  }
}

export function createExplorationChart(
  element: HTMLElement,
  spec: ExplorationChartSpec,
  size: { width: number; height: number },
  onReadout: (readout: ReadoutData | null) => void,
  options: {
    locked?: boolean;
    onArea?: (area: PlotArea) => void;
    /** Rows of the selected points. */
    selected?: readonly number[];
    /** Shift+drag: the rows of the points in the box; without it points cannot be selected. */
    onBrush?: ((rows: number[]) => void) | undefined;
  } = {},
): ExplorationChart {
  const muted = token("--text-muted") || "#6E675C";
  const border = token("--border") || "#E6E0D4";
  const { style = {} } = spec;
  const palette = style.palette ?? "okabe_ito";
  const colours = colourCount(spec);
  const categoricalColour = (index: number): string => paletteColour(palette, index, colours);
  /** Another palette than the app's own also colours what has no groups. */
  const own = palette === "okabe_ito" ? undefined : paletteColour(palette, 0, 1);
  const primary = own ?? (token("--primary") || "#24427A");
  const surface = token("--surface") || "#FFFDF8";
  const text = token("--text") || "#1F1D1A";
  const { font, em: fontSize } = chartFont(style, token);
  const dpr = window.devicePixelRatio || 1;
  /** The point, box, bar or bin under the pointer; with `lines`, a point of `hoveredLine`. */
  let hovered = -1;
  let hoveredLine = -1;
  let selected = new Set(options.selected);
  const radii = spec.points && spec.size ? pointRadii(spec.points, spec.size) : undefined;
  // Large points first, so that they never hide a small one.
  const order = Array.from(spec.points ?? [], (_, i) => i);
  if (radii !== undefined) order.sort((a, b) => (radii[b] || 0) - (radii[a] || 0));
  const alpha = (index: number, base = 1): number =>
    hovered < 0 ? base : hovered === index ? 1 : base * DIMMED;
  const groupColour = (index: number, single: string): string =>
    style.colourGroups === true ? categoricalColour(index) : single;

  const full: ChartView = { x: spec.xRange, y: spec.yRange };
  const controls = pointerControls({
    wheel: "xy",
    locked: options.locked,
    onReset: () => {
      applyView(plot, full);
    },
    onBrush:
      options.onBrush === undefined
        ? undefined
        : ({ x, y }) => {
            const inside = (spec.points ?? []).filter(
              (p) =>
                Number.isInteger(p.row) && p.x >= x[0] && p.x <= x[1] && p.y >= y[0] && p.y <= y[1],
            );
            // Several points can be the same row, e.g. in repeated cross-validation.
            options.onBrush?.([...new Set(inside.map((p) => p.row))].sort((a, b) => a - b));
          },
  });
  const pointColour = ({ colour }: XYPoint): string => {
    if (colour === undefined || spec.colour === undefined) return primary;
    const { kind, min = 0, max = 1 } = spec.colour;
    return kind === "category" ? categoricalColour(colour) : scaleColour(palette, colour, min, max);
  };

  const axis: uPlot.Axis = {
    values: (_self, ticks, _axis, _space, step) => tickLabels(ticks, step),
    stroke: muted,
    grid: { stroke: border, width: 1 },
    ticks: { stroke: border, width: 1 },
    font,
    labelFont: font,
    labelGap: titleGap(style),
    labelSize: fontSize * 1.5 + titleGap(style),
  };
  const xAxis: uPlot.Axis = {
    ...axis,
    label: spec.xLabel,
    size: fontSize * 2.5,
    ...(spec.integerX === true || spec.categories !== undefined ? { incrs: INTEGER_STEPS } : {}),
    ...(spec.categories === undefined
      ? {}
      : { values: (_self, ticks: number[]) => ticks.map((tick) => spec.categories?.[tick] ?? "") }),
  };
  const yAxis: uPlot.Axis = {
    ...axis,
    label: spec.yLabel,
    // Large text must leave the plot itself most of a narrow panel.
    size: Math.min(fontSize * 4.5, Math.max(72, size.width * 0.35)),
  };

  const isScatter =
    spec.kind === "scatter" ||
    spec.kind === "pca_scores" ||
    spec.kind === "pca_biplot" ||
    spec.kind === "influence" ||
    spec.kind === "permutation";
  const isLine =
    spec.kind === "line" ||
    spec.kind === "correlation_spectrum" ||
    spec.kind === "pca_loadings" ||
    spec.kind === "cv_curve" ||
    spec.kind === "model_spectra" ||
    spec.kind === "roc_curve" ||
    spec.kind === "selection_stability";
  const isBar = spec.kind === "bar" || spec.kind === "pca_variance";

  const hooks: uPlot.Hooks.Arrays = {
    ready: [controls.ready],
    setSelect: [controls.setSelect],
    draw: [
      (u) => {
        const { ctx, bbox } = u;
        ctx.save();
        ctx.beginPath();
        ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
        ctx.clip();

        if (spec.zero !== undefined) {
          ctx.strokeStyle = muted;
          ctx.lineWidth = dpr;
          ctx.setLineDash([5 * dpr, 4 * dpr]);
          ctx.beginPath();
          if (spec.zero === "y" || spec.zero === "both") {
            const at = u.valToPos(0, "y", true);
            ctx.moveTo(bbox.left, at);
            ctx.lineTo(bbox.left + bbox.width, at);
          }
          if (spec.zero === "x" || spec.zero === "both") {
            const at = u.valToPos(0, "x", true);
            ctx.moveTo(at, bbox.top);
            ctx.lineTo(at, bbox.top + bbox.height);
          }
          ctx.stroke();
          ctx.setLineDash([]);
        }

        /** A filled point on a line; the one under the pointer is larger. */
        const dot = (x: number, y: number, colour: string, large: boolean): void => {
          ctx.fillStyle = colour;
          ctx.beginPath();
          ctx.arc(
            u.valToPos(x, "x", true),
            u.valToPos(y, "y", true),
            (large ? 5 : 3.25) * dpr,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        };
        if (spec.lines !== undefined) {
          spec.lines.forEach((line, i) => {
            const colour = categoricalColour(line.colour);
            const on = i === hoveredLine;
            ctx.globalAlpha = hoveredLine < 0 || on ? 1 : DIMMED;
            if (spec.markers !== "only") {
              drawLine(u, line.x, line.y, colour, false, on ? 2.6 : 1.6);
            }
            for (let j = 0; j < line.x.length; j++) {
              const large = on && j === hovered;
              if (spec.markers === undefined && !large) continue;
              dot(line.x[j] ?? 0, line.y[j] ?? 0, colour, large);
            }
          });
          ctx.globalAlpha = 1;
        } else if (isLine) {
          if (spec.markers !== "only") drawLine(u, spec.x, spec.y, primary, false);
          for (let i = 0; i < spec.x.length; i++) {
            if (spec.markers === undefined && i !== hovered) continue;
            ctx.globalAlpha = alpha(i);
            dot(spec.x[i] ?? 0, spec.y[i] ?? 0, primary, i === hovered);
          }
          ctx.globalAlpha = 1;
        }

        if (isScatter && spec.points !== undefined) {
          for (const i of order) {
            const point = spec.points[i];
            if (point === undefined) continue;
            const colour = pointColour(point);
            const value = radii?.[i] ?? POINT_RADIUS;
            const known = Number.isFinite(value);
            const radius = (known ? value : POINT_RADIUS) * dpr;
            // Selected points have an outline, not only another opacity (UI_GUIDE §0 C6).
            const on = selected.has(point.row);
            ctx.lineWidth = (on ? 2 : 1.1) * dpr;
            ctx.fillStyle = colour;
            ctx.strokeStyle = on ? text : colour;
            // The class of the point under the pointer stays; the other points turn pale.
            const sameClass =
              spec.colour?.kind === "category" &&
              point.colour !== undefined &&
              point.colour === spec.points[hovered]?.colour;
            ctx.globalAlpha = sameClass && i !== hovered ? 0.78 : alpha(i, 0.78);
            if (on) ctx.globalAlpha = 1;
            else if (selected.size > 0 && hovered < 0) ctx.globalAlpha = DIMMED;
            ctx.beginPath();
            ctx.arc(
              u.valToPos(point.x, "x", true),
              u.valToPos(point.y, "y", true),
              hovered === i ? Math.max(radius * 1.2, POINT_RADIUS * 1.65 * dpr) : radius,
              0,
              Math.PI * 2,
            );
            if (known) ctx.fill(); // a ring: the size of this point is not known
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }

        if (isBar && spec.bars !== undefined) {
          for (let i = 0; i < spec.bars.length; i++) {
            const bar = spec.bars[i];
            if (bar === undefined) continue;
            const x = u.valToPos(i, "x", true);
            const left = u.valToPos(i - 0.34, "x", true);
            const right = u.valToPos(i + 0.34, "x", true);
            const base = u.valToPos(0, "y", true);
            const top = u.valToPos(bar.mean, "y", true);
            const variance = spec.kind === "pca_variance";
            ctx.fillStyle = variance ? viridis(0.55, 0.82) : groupColour(i, primary);
            ctx.globalAlpha = alpha(i, variance ? 1 : 0.78);
            ctx.fillRect(
              Math.min(left, right),
              Math.min(base, top),
              Math.abs(right - left),
              Math.abs(base - top),
            );
            ctx.globalAlpha = alpha(i);
            if (bar.sd > 0 && style.errorBars !== false) {
              const lo = u.valToPos(bar.mean - bar.sd, "y", true);
              const hi = u.valToPos(bar.mean + bar.sd, "y", true);
              ctx.strokeStyle = text;
              ctx.lineWidth = dpr;
              ctx.beginPath();
              ctx.moveTo(x, lo);
              ctx.lineTo(x, hi);
              ctx.moveTo(x - 4 * dpr, lo);
              ctx.lineTo(x + 4 * dpr, lo);
              ctx.moveTo(x - 4 * dpr, hi);
              ctx.lineTo(x + 4 * dpr, hi);
              ctx.stroke();
            }
          }
          ctx.globalAlpha = 1;
        }

        if (spec.kind === "histogram_kde" && spec.histogram !== undefined) {
          const histogram = spec.histogram;
          const base = u.valToPos(0, "y", true);
          for (let i = 0; i < histogram.counts.length; i++) {
            const left = u.valToPos(histogram.edges[i] ?? 0, "x", true);
            const right = u.valToPos(histogram.edges[i + 1] ?? 0, "x", true);
            const top = u.valToPos(histogram.density[i] ?? 0, "y", true);
            ctx.globalAlpha = alpha(i) * (own === undefined ? 1 : hovered === i ? 0.85 : 0.48);
            ctx.fillStyle = own ?? viridis(0.5, hovered === i ? 0.85 : 0.48);
            ctx.fillRect(
              left,
              Math.min(base, top),
              Math.max(1, right - left),
              Math.abs(base - top),
            );
            ctx.strokeStyle = border;
            ctx.lineWidth = dpr;
            ctx.strokeRect(
              left,
              Math.min(base, top),
              Math.max(1, right - left),
              Math.abs(base - top),
            );
          }
          ctx.globalAlpha = 1;
          if (style.density !== false) {
            drawLine(u, histogram.kde.x, histogram.kde.y, primary, false);
          }
        }

        if (spec.kind === "box_violin" && spec.boxes !== undefined) {
          for (let i = 0; i < spec.boxes.length; i++) {
            const box = spec.boxes[i];
            if (box === undefined || box.count === 0) continue;
            const base = alpha(i);
            ctx.globalAlpha = base;
            const centre = u.valToPos(i, "x", true);
            const left = u.valToPos(i - 0.24, "x", true);
            const right = u.valToPos(i + 0.24, "x", true);
            let maxDensity = 0;
            for (const density of box.violin.y) maxDensity = Math.max(maxDensity, density);
            if (maxDensity > 0 && style.violin !== false) {
              ctx.beginPath();
              for (let j = 0; j < box.violin.x.length; j++) {
                const y = u.valToPos(box.violin.x[j] ?? 0, "y", true);
                const width = ((box.violin.y[j] ?? 0) / maxDensity) * Math.abs(right - left) * 0.75;
                const x = centre + width;
                if (j === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              for (let j = box.violin.x.length - 1; j >= 0; j--) {
                const y = u.valToPos(box.violin.x[j] ?? 0, "y", true);
                const width = ((box.violin.y[j] ?? 0) / maxDensity) * Math.abs(right - left) * 0.75;
                ctx.lineTo(centre - width, y);
              }
              ctx.closePath();
              ctx.fillStyle = groupColour(i, own ?? viridis(0.55));
              ctx.globalAlpha = base * 0.25;
              ctx.fill();
              ctx.globalAlpha = base;
              ctx.strokeStyle = groupColour(i, own ?? viridis(0.45));
              ctx.lineWidth = dpr;
              ctx.stroke();
            }

            const q1 = u.valToPos(box.q1, "y", true);
            const q3 = u.valToPos(box.q3, "y", true);
            const median = u.valToPos(box.median, "y", true);
            const lower = u.valToPos(box.lower, "y", true);
            const upper = u.valToPos(box.upper, "y", true);
            ctx.strokeStyle = text;
            ctx.lineWidth = 1.25 * dpr;
            const [low, high] = box.notch ?? [Number.NaN, Number.NaN];
            const notched = style.box !== false && Number.isFinite(low) && Number.isFinite(high);
            /** How far the waist of a notched box cuts in from each side. */
            const waist = notched ? (right - left) / 4 : 0;
            const drawMedian = () => {
              ctx.beginPath();
              ctx.moveTo(left + waist, median);
              ctx.lineTo(right - waist, median);
              ctx.stroke();
            };
            if (style.box === false) {
              drawMedian();
              continue;
            }
            ctx.beginPath();
            ctx.moveTo(centre, lower);
            ctx.lineTo(centre, upper);
            ctx.moveTo(centre - 5 * dpr, lower);
            ctx.lineTo(centre + 5 * dpr, lower);
            ctx.moveTo(centre - 5 * dpr, upper);
            ctx.lineTo(centre + 5 * dpr, upper);
            ctx.stroke();
            ctx.beginPath();
            if (notched) {
              // An interval wider than the box folds back over its end: its true width stays visible.
              const from = u.valToPos(low, "y", true);
              const to = u.valToPos(high, "y", true);
              ctx.moveTo(left, q1);
              ctx.lineTo(left, from);
              ctx.lineTo(left + waist, median);
              ctx.lineTo(left, to);
              ctx.lineTo(left, q3);
              ctx.lineTo(right, q3);
              ctx.lineTo(right, to);
              ctx.lineTo(right - waist, median);
              ctx.lineTo(right, from);
              ctx.lineTo(right, q1);
              ctx.closePath();
            } else {
              ctx.rect(left, Math.min(q1, q3), right - left, Math.abs(q3 - q1));
            }
            ctx.fillStyle = surface;
            ctx.fill();
            if (style.colourGroups === true) {
              ctx.fillStyle = categoricalColour(i);
              ctx.globalAlpha = base * 0.3;
              ctx.fill();
              ctx.globalAlpha = base;
            }
            ctx.stroke();
            drawMedian();
            if (style.outliers === false) continue;
            ctx.fillStyle = groupColour(i, primary);
            for (const outlier of box.outliers) {
              ctx.beginPath();
              ctx.arc(centre, u.valToPos(outlier, "y", true), 2.5 * dpr, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.globalAlpha = 1;
        }

        for (const line of spec.extraLines ?? []) {
          const colour =
            typeof line.colour === "number"
              ? categoricalColour(line.colour)
              : line.colour === "muted"
                ? muted
                : line.colour === "viridis"
                  ? viridis(0.25)
                  : primary;
          drawLine(u, line.x, line.y, colour, line.dashed === true);
        }

        if (spec.kind === "pca_biplot") {
          ctx.font = font;
          ctx.fillStyle = muted;
          ctx.strokeStyle = viridis(0.2);
          ctx.lineWidth = 1.25 * dpr;
          const originX = u.valToPos(0, "x", true);
          const originY = u.valToPos(0, "y", true);
          for (const vector of spec.vectors ?? []) {
            const x = u.valToPos(vector.x, "x", true);
            const y = u.valToPos(vector.y, "y", true);
            ctx.beginPath();
            ctx.moveTo(originX, originY);
            ctx.lineTo(x, y);
            ctx.stroke();
            ctx.fillText(vector.label, x + 3 * dpr, y - 3 * dpr);
          }
        }
        ctx.restore();
      },
      reportArea(options.onArea),
    ],
    setCursor: [
      (u) => {
        const { left, top, idx } = u.cursor;
        const outside = left === undefined || top === undefined || left < 0 || top < 0;
        const toX = (value: number) => u.valToPos(value, "x");
        const toY = (value: number) => u.valToPos(value, "y");
        let next = -1;
        let nextLine = -1;
        if (spec.lines !== undefined) {
          if (!outside) {
            ({ line: nextLine, index: next } = nearestOnLines(spec.lines, toX, toY, left, top));
          }
        } else if ((isScatter && spec.points !== undefined) || spec.markers === "only") {
          next = outside ? -1 : nearestPointIndex(spec.x, spec.y, toX, toY, left, top);
        } else if (outside) {
          next = -1;
        } else if (idx !== null && idx !== undefined && idx >= 0 && idx < spec.readouts.length) {
          next = idx;
        }
        if (next === hovered && nextLine === hoveredLine) return;
        hovered = next;
        hoveredLine = nextLine;
        const line = spec.lines?.[nextLine];
        onReadout(
          line === undefined
            ? (spec.readouts[next] ?? null)
            : (spec.lineReadout?.(line, next) ?? { name: line.label, values: [] }),
        );
        u.redraw(false, false);
      },
    ],
  };

  const data: uPlot.AlignedData = [spec.x, spec.y];
  const plot = new uPlot(
    {
      width: Math.max(160, size.width),
      height: Math.max(180, size.height),
      legend: { show: false },
      cursor: { ...controls.cursor, x: false, y: false },
      scales: {
        x: {
          time: false,
          auto: false,
          // It must follow `setScale`: a fixed range here would undo every zoom.
          range: (_self, min, max) => [min, max],
          ...(spec.xDirection === undefined ? {} : { dir: spec.xDirection }),
        },
        y: { auto: false, range: () => spec.yRange },
      },
      axes: [xAxis, yAxis],
      series: [{}, { stroke: "transparent", width: 0, paths: () => null, points: { show: false } }],
      hooks,
    },
    data,
    element,
  );
  applyView(plot, full);
  return {
    plot,
    setSelected: (rows) => {
      selected = new Set(rows);
      plot.redraw(false, false);
    },
    rowAt: ({ x, y }, radius = 14) => {
      // The caller gives a position in the chart root; valToPos is relative to the plot area.
      const ratio = window.devicePixelRatio || 1;
      const [left, top] = [plot.bbox.left / ratio, plot.bbox.top / ratio];
      let best: { distance: number; row: number } | null = null;
      for (const point of spec.points ?? []) {
        if (!Number.isInteger(point.row)) continue;
        const distance = Math.hypot(
          plot.valToPos(point.x, "x") - (x - left),
          plot.valToPos(point.y, "y") - (y - top),
        );
        if (distance <= radius && (best === null || distance < best.distance)) {
          best = { distance, row: point.row };
        }
      }
      return best?.row ?? null;
    },
    setLocked: controls.setLocked,
    reset: () => {
      if (!controls.isLocked()) applyView(plot, full);
    },
    setRange: (min, max) => {
      if (!controls.isLocked()) plot.setScale("x", { min, max });
    },
    fitHeight: () => {
      const { min, max } = plot.scales["x"] ?? {};
      if (controls.isLocked() || typeof min !== "number" || typeof max !== "number") return;
      const seen: number[] = [];
      for (const [x, y] of extents(spec)) if (x >= min && x <= max) seen.push(y);
      if (seen.length === 0) return;
      const [low, high] = paddedRange(seen, 0.06);
      plot.setScale("y", { min: low, max: high });
    },
    destroy: () => plot.destroy(),
  };
}
