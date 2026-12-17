// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/explorationCharts.ts — shared uPlot/Canvas 2D renderer for the Cartesian
// exploration views. All marks are drawn in one canvas hook; there are no per-row DOM elements.
import "uplot/dist/uPlot.min.css";

import uPlot from "uplot";

import type {
  BiplotVector,
  BoxGroup,
  GroupBar,
  HistogramKde,
  PlotKind,
  XYPoint,
  XYSeries,
} from "./explorationData";
import { nearestPointIndex } from "./scatterData";
import { categoricalColour, continuousColour, viridis } from "./palette";
import { formatValue } from "./units";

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

export interface ExplorationChartSpec {
  kind: CartesianPlotKind;
  title: string;
  xLabel: string;
  yLabel: string;
  summary: string;
  x: Float64Array;
  y: Float64Array;
  readouts: readonly string[];
  xRange: [number, number];
  yRange: [number, number];
  points?: XYPoint[];
  colour?: XYSeries["colour"];
  boxes?: BoxGroup[];
  histogram?: HistogramKde;
  bars?: GroupBar[];
  vectors?: BiplotVector[];
  extraLines?: ExtraLine[];
  categories?: readonly string[];
  zero?: "x" | "y" | "both";
  xDirection?: 1 | -1;
}

export interface ExplorationChart {
  plot: uPlot;
  destroy: () => void;
}

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function drawLine(
  u: uPlot,
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  colour: string,
  dashed: boolean,
): void {
  const dpr = window.devicePixelRatio || 1;
  u.ctx.strokeStyle = colour;
  u.ctx.lineWidth = 1.6 * dpr;
  u.ctx.setLineDash(dashed ? [5 * dpr, 4 * dpr] : []);
  u.ctx.beginPath();
  let pen = false;
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const xv = x[i] ?? Number.NaN;
    const yv = y[i] ?? Number.NaN;
    if (!Number.isFinite(xv) || !Number.isFinite(yv)) {
      pen = false;
      continue;
    }
    const px = u.valToPos(xv, "x", true);
    const py = u.valToPos(yv, "y", true);
    if (pen) u.ctx.lineTo(px, py);
    else u.ctx.moveTo(px, py);
    pen = true;
  }
  u.ctx.stroke();
  u.ctx.setLineDash([]);
}

function pointColour(spec: ExplorationChartSpec, point: XYPoint, primary: string): string {
  if (point.colour === undefined || spec.colour === undefined) return primary;
  if (spec.colour.kind === "category") return categoricalColour(point.colour);
  return continuousColour(point.colour, spec.colour.min ?? 0, spec.colour.max ?? 1);
}

export function createExplorationChart(
  element: HTMLElement,
  spec: ExplorationChartSpec,
  size: { width: number; height: number },
  onReadout: (text: string | null) => void,
): ExplorationChart {
  const muted = token("--text-muted") || "#6E675C";
  const border = token("--border") || "#E6E0D4";
  const primary = token("--primary") || "#24427A";
  const surface = token("--surface") || "#FFFDF8";
  const text = token("--text") || "#1F1D1A";
  const fontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const font = `${String(fontSize * 0.75)}px ${token("--font-ui") || "sans-serif"}`;
  const dpr = window.devicePixelRatio || 1;
  let hovered = -1;

  const axis: uPlot.Axis = {
    stroke: muted,
    grid: { stroke: border, width: 1 },
    ticks: { stroke: border, width: 1 },
    font,
    labelFont: font,
  };
  const xAxis: uPlot.Axis = {
    ...axis,
    label: spec.xLabel,
    labelSize: fontSize * 1.5,
    size: fontSize * 2.5,
    ...(spec.categories === undefined
      ? {}
      : {
          values: (_self, ticks: number[]) =>
            ticks.map((tick) => spec.categories?.[Math.round(tick)] ?? formatValue(tick)),
        }),
  };
  const yAxis: uPlot.Axis = {
    ...axis,
    label: spec.yLabel,
    labelSize: fontSize * 1.5,
    size: fontSize * 4.5,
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

        if (isLine) drawLine(u, spec.x, spec.y, primary, false);

        if (isScatter && spec.points !== undefined) {
          const radius = 3.25 * dpr;
          ctx.lineWidth = 1.1 * dpr;
          for (let i = 0; i < spec.points.length; i++) {
            const point = spec.points[i];
            if (point === undefined) continue;
            const colour = pointColour(spec, point, primary);
            ctx.fillStyle = colour;
            ctx.strokeStyle = colour;
            ctx.globalAlpha = hovered === i ? 1 : 0.78;
            ctx.beginPath();
            ctx.arc(
              u.valToPos(point.x, "x", true),
              u.valToPos(point.y, "y", true),
              hovered === i ? radius * 1.65 : radius,
              0,
              Math.PI * 2,
            );
            ctx.fill();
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
            ctx.fillStyle = spec.kind === "pca_variance" ? viridis(0.55, 0.82) : primary;
            ctx.globalAlpha = spec.kind === "pca_variance" ? 1 : 0.78;
            ctx.fillRect(
              Math.min(left, right),
              Math.min(base, top),
              Math.abs(right - left),
              Math.abs(base - top),
            );
            ctx.globalAlpha = 1;
            if (bar.sd > 0) {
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
        }

        if (spec.kind === "histogram_kde" && spec.histogram !== undefined) {
          const histogram = spec.histogram;
          const base = u.valToPos(0, "y", true);
          for (let i = 0; i < histogram.counts.length; i++) {
            const left = u.valToPos(histogram.edges[i] ?? 0, "x", true);
            const right = u.valToPos(histogram.edges[i + 1] ?? 0, "x", true);
            const top = u.valToPos(histogram.density[i] ?? 0, "y", true);
            ctx.fillStyle = viridis(0.5, 0.48);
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
          drawLine(u, histogram.kde.x, histogram.kde.y, primary, false);
        }

        if (spec.kind === "box_violin" && spec.boxes !== undefined) {
          for (let i = 0; i < spec.boxes.length; i++) {
            const box = spec.boxes[i];
            if (box === undefined) continue;
            const centre = u.valToPos(i, "x", true);
            const left = u.valToPos(i - 0.24, "x", true);
            const right = u.valToPos(i + 0.24, "x", true);
            let maxDensity = 0;
            for (const density of box.violin.y) maxDensity = Math.max(maxDensity, density);
            if (maxDensity > 0) {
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
              ctx.fillStyle = viridis(0.55, 0.25);
              ctx.fill();
              ctx.strokeStyle = viridis(0.45);
              ctx.lineWidth = dpr;
              ctx.stroke();
            }

            const q1 = u.valToPos(box.q1, "y", true);
            const q3 = u.valToPos(box.q3, "y", true);
            const median = u.valToPos(box.median, "y", true);
            const lower = u.valToPos(box.lower, "y", true);
            const upper = u.valToPos(box.upper, "y", true);
            ctx.strokeStyle = text;
            ctx.fillStyle = surface;
            ctx.lineWidth = 1.25 * dpr;
            ctx.beginPath();
            ctx.moveTo(centre, lower);
            ctx.lineTo(centre, upper);
            ctx.moveTo(centre - 5 * dpr, lower);
            ctx.lineTo(centre + 5 * dpr, lower);
            ctx.moveTo(centre - 5 * dpr, upper);
            ctx.lineTo(centre + 5 * dpr, upper);
            ctx.stroke();
            ctx.fillRect(left, Math.min(q1, q3), right - left, Math.abs(q3 - q1));
            ctx.strokeRect(left, Math.min(q1, q3), right - left, Math.abs(q3 - q1));
            ctx.beginPath();
            ctx.moveTo(left, median);
            ctx.lineTo(right, median);
            ctx.stroke();
            ctx.fillStyle = primary;
            for (const outlier of box.outliers) {
              ctx.beginPath();
              ctx.arc(centre, u.valToPos(outlier, "y", true), 2.5 * dpr, 0, Math.PI * 2);
              ctx.fill();
            }
          }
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
    ],
    setCursor: [
      (u) => {
        const { left, top, idx } = u.cursor;
        let next = -1;
        if (isScatter && spec.points !== undefined) {
          next =
            left === undefined || top === undefined || left < 0 || top < 0
              ? -1
              : nearestPointIndex(
                  spec.x,
                  spec.y,
                  (value) => u.valToPos(value, "x"),
                  (value) => u.valToPos(value, "y"),
                  left,
                  top,
                );
        } else if (idx !== null && idx !== undefined && idx >= 0 && idx < spec.readouts.length) {
          next = idx;
        }
        if (next !== hovered) {
          hovered = next;
          onReadout(next >= 0 ? (spec.readouts[next] ?? null) : null);
          if (isScatter) u.redraw(false, false);
        }
      },
    ],
  };

  const data: uPlot.AlignedData = [spec.x, spec.y];
  const plot = new uPlot(
    {
      width: Math.max(160, size.width),
      height: Math.max(180, size.height),
      legend: { show: false },
      cursor: { points: { show: false }, x: false, y: false, drag: { x: false, y: false } },
      scales: {
        x: {
          time: false,
          auto: false,
          range: () => spec.xRange,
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
  return { plot, destroy: () => plot.destroy() };
}
