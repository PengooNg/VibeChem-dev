// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/spectraChart.ts — the spectra chart on uPlot, without React (UI_GUIDE.md §2.4):
// lines or density (raster + mean ± SD), drag, wheel and keyboard zoom, hover and keyboard read-out,
// group mean ± SD bands, peak labels, line selection and an inverted x axis. The e2e test times it.
// The spectra are not uPlot series: one hook draws them all, which keeps 2,000 of them under 100 ms.
import "uplot/dist/uPlot.min.css";

import uPlot from "uplot";

import type { Spectra, SpectraPreview } from "@/api/client";

import { type PlotArea, pointerControls, reportArea, type ViewHandle } from "./chartView";
import {
  closestIndex,
  indexRange,
  type Linear,
  linear,
  traceLine,
  type TracePlan,
  tracePlan,
  valueRange,
} from "./lineTrace";
import { findPeaks, linesInBox, meanSd } from "./spectraStats";
import { formatValue, tickLabels } from "./units";

/** Selected spectra drawn over everything else. */
const SELECTED = "rgba(184, 50, 42, 0.9)";
const VEIL_ALPHA = 0.7;
/** Points drawn per redraw over all spectra; above it, columns get wider than a pixel. */
const MAX_POINTS = 600_000;
/** Alpha of a mean ± SD band. */
const BAND_ALPHA = 0.18;

/** What the pointer or the keyboard cursor is over; the viewer formats it with the axis units. */
export interface Readout {
  x: number;
  /** Lines: y of the spectrum nearest the pointer; density: the mean at x. */
  y: number;
  /** Lines: that spectrum's 0-based row. */
  row?: number;
  /** Density: ± 1 SD at x and how many spectra pass through the pointer's cell. */
  sd?: number;
  count?: number;
}

/** One mean ± SD band over the lines (T6.11b). */
export interface GroupBand {
  mean: ArrayLike<number>;
  sd: ArrayLike<number>;
  /** Stroke of the mean line; the band is the same colour, semi-transparent. */
  colour?: string;
}

/** What is drawn over the spectra; changed without rebuilding the chart. */
export interface ChartDisplay {
  /** Colour of each spectrum (`undefined` = the default line colour). */
  lineColours?: readonly (string | undefined)[] | undefined;
  /** Selected 0-based result rows, drawn on top in the selection colour. */
  selectedRows?: readonly number[] | undefined;
  /** Mean ± SD bands, one per group. */
  groups?: readonly GroupBand[] | undefined;
  /** Label the peaks of the mean (or the one selected) spectrum. */
  peakLabels?: boolean | undefined;
}

export interface ChartInput {
  preview: SpectraPreview;
  /** Selected rows as lines over a density preview (a second `rows=` request). */
  overlay?: Spectra | undefined;
  xLabel: string;
  yLabel: string;
  width: number;
  height: number;
  /** Draw x right-to-left (UI_GUIDE §0 C15: cm⁻¹ by convention). */
  invertX?: boolean | undefined;
  onReadout: (readout: Readout | null) => void;
  /** A click on a spectrum toggles its row (R101 b). */
  onSelectRow?: ((row: number) => void) | undefined;
  /** The rows of the spectra that pass through a Shift+drag box. */
  onBrushRows?: ((rows: number[]) => void) | undefined;
  /** The visible x range and the place of the plot area, whenever they change. */
  onArea?: ((area: PlotArea) => void) | undefined;
  /** Start with a frozen view. */
  locked?: boolean | undefined;
  /** Text of a peak label; the default is the x value alone. */
  formatPeak?: ((x: number) => string) | undefined;
}

export interface SpectraChart extends ViewHandle {
  plot: uPlot;
  /** Change what is drawn over the spectra and redraw; the paths of the spectra are kept. */
  setDisplay: (display: ChartDisplay) => void;
  /** Zoom x by `factor` (< 1 zooms in) around the keyboard cursor, else the middle of the view. */
  zoomBy: (factor: number) => void;
  /** Step the keyboard cursor `stepsX` points to the right (+) or left (−) and `stepsY` spectra down (+) or up (−). */
  moveCursor: (stepsX: number, stepsY?: number) => void;
  /** The result row under the keyboard cursor (lines mode), when there is one. */
  cursorRow: () => number | undefined;
  /** Hide the keyboard cursor. */
  clearCursor: () => void;
  destroy: () => void;
}

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** The red/green/blue of the theme's primary colour, for the spectra and their density. */
function primaryRgb(): [number, number, number] {
  const value = token("--primary") || "#0f6e7a";
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex !== undefined) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
    ];
  }
  const parts =
    value
      .match(/[\d.]+/g)
      ?.slice(0, 3)
      .map(Number) ?? [];
  return parts.length === 3 && parts.every(Number.isFinite)
    ? [parts[0] ?? 15, parts[1] ?? 110, parts[2] ?? 122]
    : [15, 110, 122];
}

function pixelRatio(): number {
  return window.devicePixelRatio || 1;
}

/** Density raster as an offscreen image (columns × bins, top row = highest y), alpha = log count. */
function rasterImage(
  preview: Extract<SpectraPreview, { mode: "density" }>,
  [red, green, blue]: readonly [number, number, number],
): HTMLCanvasElement {
  const { bins, counts } = preview;
  const columns = preview.x.length;
  let peak = 0;
  for (const count of counts) if (count > peak) peak = count;
  const image = new ImageData(columns, bins);
  const scale = peak > 0 ? 0.9 / Math.log1p(peak) : 0;
  for (let column = 0; column < columns; column++) {
    for (let bin = 0; bin < bins; bin++) {
      const count = counts[column * bins + bin] ?? 0;
      if (count === 0) continue;
      const at = ((bins - 1 - bin) * columns + column) * 4;
      image.data[at] = red;
      image.data[at + 1] = green;
      image.data[at + 2] = blue;
      image.data[at + 3] = Math.round(255 * Math.log1p(count) * scale);
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = columns;
  canvas.height = bins;
  canvas.getContext("2d")?.putImageData(image, 0, 0);
  return canvas;
}

/** What `x` looks like in the current view: its points on screen, plus one beyond each edge. */
function viewPlan(u: uPlot, x: ArrayLike<number>, columnWidth: number): TracePlan {
  const { min, max } = u.scales["x"] ?? {};
  const from = min ?? 0;
  const to = max ?? 1;
  const [first, last] = indexRange(x, from, to);
  const toX = linear(from, to, u.valToPos(from, "x", true), u.valToPos(to, "x", true));
  return tracePlan(x, Math.max(0, first - 1), Math.min(x.length - 1, last + 1), toX, columnWidth);
}

function viewHeight(u: uPlot): Linear {
  const { min, max } = u.scales["y"] ?? {};
  const from = min ?? 0;
  const to = max ?? 1;
  return linear(from, to, u.valToPos(from, "y", true), u.valToPos(to, "y", true));
}

/** Run `paint` with the drawing limited to the plot area. */
function insidePlot(u: uPlot, paint: (ctx: CanvasRenderingContext2D) => void): void {
  const { ctx, bbox } = u;
  ctx.save();
  ctx.beginPath();
  ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
  ctx.clip();
  paint(ctx);
  ctx.restore();
}

/** Stroke `lines` over the plot area, breaking at a missing value. */
function strokeLines(
  u: uPlot,
  x: ArrayLike<number>,
  lines: readonly ArrayLike<number>[],
  colour: string,
  width: number,
): void {
  const plan = viewPlan(u, x, pixelRatio());
  const toY = viewHeight(u);
  insidePlot(u, (ctx) => {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width * pixelRatio();
    for (const line of lines) {
      ctx.beginPath();
      traceLine(ctx, line, plan, toY);
      ctx.stroke();
    }
  });
}

/** A y range with some air around the data, on round numbers. */
function padded(range: [number, number] | null): { yMin: number; yMax: number } {
  if (range === null) return { yMin: 0, yMax: 1 };
  const [min, max] = uPlot.rangeNum(range[0], range[1], 0.1, true);
  return { yMin: min ?? range[0], yMax: max ?? range[1] };
}

export function createSpectraChart(element: HTMLElement, input: ChartInput): SpectraChart {
  const { preview, overlay } = input;
  const invertX = input.invertX === true;
  const formatPeak = input.formatPeak ?? ((x: number) => formatValue(x, 5));
  // A new chart starts without a cursor, so a read-out of the chart it replaces must not stay.
  input.onReadout(null);
  // Step 1: axes in the UI chrome colours (plots inherit --surface and --border, no chart junk).
  const text = token("--text");
  const border = token("--border");
  const surface = token("--surface");
  const fontFamily = token("--font-ui");
  const [red, green, blue] = primaryRgb();
  const lineColour = `rgba(${String(red)}, ${String(green)}, ${String(blue)}, 0.55)`;
  const activeColour = `rgb(${String(red)}, ${String(green)}, ${String(blue)})`;
  const densityRgb = `${String(red)}, ${String(green)}, ${String(blue)}`;
  const axis: uPlot.Axis = {
    values: (_u, ticks, _axis, _space, step) => tickLabels(ticks, step),
    stroke: token("--text-muted"),
    grid: { stroke: border, width: 1 },
    ticks: { stroke: border, width: 1 },
    font: `12px ${fontFamily}`,
    labelFont: `12px ${fontFamily}`,
  };
  const hooks: uPlot.Hooks.Arrays = { setCursor: [], drawClear: [], draw: [] };

  let display: ChartDisplay = {};
  /** The lines (indices into `preview.y`) of the selected rows. */
  let selectedLines: number[] = [];
  /** Keyboard cursor: the x index and the spectrum it reads; the pointer takes over on a move. */
  let keyIdx = -1;
  let keyLine = -1;
  let keyboard = false;
  /** Mean spectrum of the lines, computed when the first peak label needs it. */
  let meanSpectrum: Float64Array | undefined;

  /** The spectrum drawn on top of the pale others, and the x index it is read at. */
  let active = -1;
  let activeAt = -1;
  const activeLayer = document.createElement("canvas");
  activeLayer.setAttribute("aria-hidden", "true");
  activeLayer.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  /** Draw the active spectrum on its own layer: the other spectra are not drawn again. */
  const paintActive = (u: uPlot): void => {
    const ctx = activeLayer.getContext("2d");
    if (preview.mode !== "lines" || ctx === null) return;
    const { left, top, width, height } = u.bbox;
    if (activeLayer.width !== width) activeLayer.width = width;
    if (activeLayer.height !== height) activeLayer.height = height;
    ctx.clearRect(0, 0, width, height);
    const line = preview.y[active];
    if (line === undefined || preview.y.length < 2) return;
    ctx.globalAlpha = VEIL_ALPHA;
    ctx.fillStyle = surface;
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.translate(-left, -top);
    const colour = selectedLines.includes(active)
      ? SELECTED
      : (display.lineColours?.[active] ?? activeColour);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2 * pixelRatio();
    ctx.beginPath();
    traceLine(ctx, line, viewPlan(u, preview.x, pixelRatio()), viewHeight(u));
    ctx.stroke();
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(
      u.valToPos(preview.x[activeAt] ?? 0, "x", true),
      u.valToPos(line[activeAt] ?? 0, "y", true),
      3.5 * pixelRatio(),
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.restore();
  };
  const setActive = (u: uPlot, line: number, at: number): void => {
    if (line === active && at === activeAt) return;
    active = line;
    activeAt = at;
    paintActive(u);
  };

  // Step 2: data and series by mode. Lines: drawn in one hook, so uPlot only gets the x values.
  // Density: mean and ± SD as series, the raster and the selected rows drawn in hooks.
  let data: uPlot.AlignedData;
  let series: uPlot.Series[];
  let bands: uPlot.Band[] | undefined;
  let full: { yMin: number; yMax: number };
  if (preview.mode === "lines") {
    data = [preview.x, new Float32Array(preview.x.length)];
    series = [{}, { paths: () => null, points: { show: false } }];
    full = padded(valueRange(preview.y));
    /** One path per spectrum, kept until the view or the size changes. */
    let paths: Path2D[] = [];
    let pathsFor = "";
    hooks.draw?.push((u) => {
      const { left, top, width, height } = u.bbox;
      const x = u.scales["x"];
      const y = u.scales["y"];
      const view = [left, top, width, height, x?.min, x?.max, y?.min, y?.max].join();
      if (view !== pathsFor) {
        pathsFor = view;
        // Two points per column: the budget sets how narrow the columns can be.
        const widest = (2 * width * preview.y.length) / MAX_POINTS;
        const plan = viewPlan(u, preview.x, Math.max(pixelRatio(), widest));
        const toY = viewHeight(u);
        paths = preview.y.map((line) => {
          const path = new Path2D();
          traceLine(path, line, plan, toY);
          return path;
        });
      }
      insidePlot(u, (ctx) => {
        ctx.lineWidth = pixelRatio();
        // Each spectrum has its own stroke: overlaps must add up.
        paths.forEach((path, i) => {
          ctx.strokeStyle = display.lineColours?.[i] ?? lineColour;
          ctx.stroke(path);
        });
      });
      paintActive(u);
    });
    hooks.setCursor?.push((u) => {
      const { idx, top } = u.cursor;
      const at = keyboard && keyIdx >= 0 ? keyIdx : idx;
      if (at === null || at === undefined || top === undefined || top < 0) {
        setActive(u, -1, -1);
        input.onReadout(null);
        return;
      }
      let best = keyboard && keyLine >= 0 ? keyLine : -1;
      if (best < 0) {
        // The spectrum whose value at idx is closest to the pointer's height.
        const target = u.posToVal(top, "y");
        let bestGap = Infinity;
        for (let i = 0; i < preview.y.length; i++) {
          const value = preview.y[i]?.[at];
          if (value === undefined || Number.isNaN(value)) continue;
          const gap = Math.abs(value - target);
          if (gap < bestGap) {
            bestGap = gap;
            best = i;
          }
        }
      }
      const x = preview.x[at];
      const y = preview.y[best]?.[at];
      if (x === undefined || y === undefined) {
        setActive(u, -1, -1);
        input.onReadout(null);
        return;
      }
      setActive(u, best, at);
      input.onReadout({ x, y, row: preview.rows?.[best] ?? best });
    });
  } else {
    data = [preview.x, preview.mean, preview.sdLo, preview.sdHi];
    series = [
      {},
      { stroke: text, width: 1.5, points: { show: false } },
      { stroke: `rgba(${densityRgb}, 0.6)`, width: 1, dash: [4, 3], points: { show: false } },
      { stroke: `rgba(${densityRgb}, 0.6)`, width: 1, dash: [4, 3], points: { show: false } },
    ];
    bands = [{ series: [3, 2], fill: `rgba(${densityRgb}, 0.15)` }];
    // No finite value at all (`nan`): a unit range keeps the axes drawable.
    full =
      Number.isFinite(preview.yMin) && Number.isFinite(preview.yMax)
        ? {
            yMin: preview.yMin,
            yMax: preview.yMax > preview.yMin ? preview.yMax : preview.yMin + 1,
          }
        : { yMin: 0, yMax: 1 };
    const raster = rasterImage(preview, [red, green, blue]);
    hooks.drawClear?.push((u) => {
      const { ctx, bbox } = u;
      const left = u.valToPos(preview.x[0] ?? 0, "x", true);
      const right = u.valToPos(preview.x[preview.x.length - 1] ?? 0, "x", true);
      const top = u.valToPos(full.yMax, "y", true);
      const bottom = u.valToPos(full.yMin, "y", true);
      ctx.save();
      ctx.beginPath();
      ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
      ctx.clip();
      ctx.imageSmoothingEnabled = false;
      if (invertX) {
        // x[0] sits on the right: flip the raster so its columns follow the reversed axis 1:1.
        ctx.translate(left, top);
        ctx.scale(-1, 1);
        ctx.drawImage(raster, 0, 0, Math.max(left - right, 1), Math.max(bottom - top, 1));
      } else {
        ctx.drawImage(raster, left, top, Math.max(right - left, 1), Math.max(bottom - top, 1));
      }
      ctx.restore();
    });
    hooks.setCursor?.push((u) => {
      const { idx, top } = u.cursor;
      const x = idx === null || idx === undefined ? undefined : preview.x[idx];
      const mean = idx === null || idx === undefined ? undefined : preview.mean[idx];
      const lo = idx === null || idx === undefined ? undefined : preview.sdLo[idx];
      if (idx === null || idx === undefined || x === undefined || mean === undefined) {
        input.onReadout(null);
        return;
      }
      const y = top === undefined || top < 0 ? mean : u.posToVal(top, "y");
      const bin = Math.floor(((y - full.yMin) / (full.yMax - full.yMin)) * preview.bins);
      const count =
        bin >= 0 && bin < preview.bins ? (preview.counts[idx * preview.bins + bin] ?? 0) : 0;
      input.onReadout({ x, y: mean, sd: lo === undefined ? NaN : mean - lo, count });
    });
  }

  // Step 3: what is drawn over the spectra: group mean ± SD, the selected lines, the peak labels.
  hooks.draw?.push((u) => {
    const groups = display.groups;
    if (preview.mode !== "lines" || groups === undefined || groups.length === 0) return;
    const { ctx, bbox } = u;
    const ratio = pixelRatio();
    ctx.save();
    ctx.beginPath();
    ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
    ctx.clip();
    for (const group of groups) {
      const colour = group.colour ?? text;
      // The band: one closed polygon per contiguous finite run so NaN gaps are never bridged.
      ctx.globalAlpha = BAND_ALPHA;
      ctx.fillStyle = colour;
      const n = group.mean.length;
      for (let i = 0; i < n;) {
        const start = i;
        while (
          i < n &&
          preview.x[i] !== undefined &&
          Number.isFinite(group.mean[i]) &&
          Number.isFinite(group.sd[i])
        ) {
          i += 1;
        }
        if (i - start >= 2) {
          ctx.beginPath();
          for (let j = start; j < i; j++) {
            const px = u.valToPos(preview.x[j] ?? 0, "x", true);
            const py = u.valToPos((group.mean[j] ?? 0) + (group.sd[j] ?? 0), "y", true);
            if (j === start) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          for (let j = i - 1; j >= start; j--) {
            ctx.lineTo(
              u.valToPos(preview.x[j] ?? 0, "x", true),
              u.valToPos((group.mean[j] ?? 0) - (group.sd[j] ?? 0), "y", true),
            );
          }
          ctx.closePath();
          ctx.fill();
        }
        while (
          i < n &&
          (preview.x[i] === undefined ||
            !Number.isFinite(group.mean[i]) ||
            !Number.isFinite(group.sd[i]))
        ) {
          i += 1;
        }
      }
      ctx.globalAlpha = 1;
      // The mean itself.
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i < group.mean.length; i++) {
        const x = preview.x[i];
        const value = group.mean[i];
        if (x === undefined || value === undefined || !Number.isFinite(value)) {
          pen = false;
          continue;
        }
        const px = u.valToPos(x, "x", true);
        const py = u.valToPos(value, "y", true);
        if (pen) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
        pen = true;
      }
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1.5 * ratio;
      ctx.stroke();
    }
    ctx.restore();
  });
  hooks.draw?.push((u) => {
    if (preview.mode !== "lines" || selectedLines.length === 0) return;
    strokeLines(
      u,
      preview.x,
      selectedLines.map((i) => preview.y[i] ?? new Float64Array(0)),
      SELECTED,
      1.5,
    );
  });
  hooks.draw?.push((u) => {
    if (display.peakLabels !== true) return;
    // The mean spectrum, the one selected spectrum, or the mean of a density preview.
    let source: ArrayLike<number>;
    if (preview.mode === "density") {
      source = preview.mean;
    } else if (selectedLines.length === 1) {
      const line = preview.y[selectedLines[0] ?? 0];
      if (line === undefined) return;
      source = line;
    } else {
      meanSpectrum ??= meanSd(preview.y).mean;
      source = meanSpectrum;
    }
    const { min, max } = u.scales["x"] ?? {};
    if (min === undefined || max === undefined || min === null || max === null || !(max > min)) {
      return;
    }
    const { ctx, bbox } = u;
    const ratio = pixelRatio();
    ctx.save();
    ctx.font = `${String(12 * ratio)}px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    // Two passes: the widest label of the visible peaks sets the spacing that keeps them apart.
    const all = findPeaks(preview.x, source, { min, max });
    let widest = 0;
    for (const peak of all) widest = Math.max(widest, ctx.measureText(formatPeak(peak.x)).width);
    const spacing = ((widest + 8 * ratio) / Math.max(bbox.width, 1)) * (max - min);
    const boxHeight = 14 * ratio;
    for (const peak of findPeaks(preview.x, source, { min, max, minSpacing: spacing })) {
      const at = u.valToPos(peak.x, "x", true);
      const top = u.valToPos(peak.y, "y", true);
      const label = formatPeak(peak.x);
      const width = ctx.measureText(label).width + 6 * ratio;
      const left = Math.min(Math.max(at - width / 2, bbox.left), bbox.left + bbox.width - width);
      const boxTop = Math.max(bbox.top, top - boxHeight - 5 * ratio);
      ctx.fillStyle = surface;
      ctx.fillRect(left, boxTop, width, boxHeight);
      ctx.strokeStyle = border;
      ctx.lineWidth = ratio;
      ctx.strokeRect(left, boxTop, width, boxHeight);
      ctx.fillStyle = text;
      ctx.fillText(label, left + width / 2, boxTop + boxHeight - 4 * ratio);
      ctx.beginPath();
      ctx.arc(at, top, 2 * ratio, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  });
  // Step 4: the selected rows of a density preview, drawn as lines over the raster.
  if (overlay !== undefined && preview.mode === "density") {
    hooks.draw?.push((u) => {
      strokeLines(u, overlay.x, overlay.y, SELECTED, 1.5);
    });
  }

  /** A click (not a drag-zoom) on a spectrum toggles its row. */
  const selectOnClick = (u: uPlot): void => {
    if (input.onSelectRow === undefined || preview.mode !== "lines") return;
    let downX = 0;
    let downY = 0;
    // Pointer events, not `click`: uPlot stops a `click` after a drag, and that is its own rule
    // about zooming; a press released where it started is a click here.
    u.over.addEventListener("pointerdown", (event) => {
      downX = event.offsetX;
      downY = event.offsetY;
    });
    u.over.addEventListener("pointerup", (event) => {
      if (Math.abs(event.offsetX - downX) > 4 || Math.abs(event.offsetY - downY) > 4) return;
      const at = closestIndex(preview.x, u.posToVal(event.offsetX, "x"));
      if (at < 0) return;
      const target = u.posToVal(event.offsetY, "y");
      let best = -1;
      let bestGap = Infinity;
      for (let i = 0; i < preview.y.length; i++) {
        const value = preview.y[i]?.[at];
        if (value === undefined || Number.isNaN(value)) continue;
        const gap = Math.abs(value - target);
        if (gap < bestGap) {
          bestGap = gap;
          best = i;
        }
      }
      if (best >= 0) input.onSelectRow?.(preview.rows?.[best] ?? best);
    });
  };
  /** The pointer takes the read-out back from the keyboard cursor. */
  const pointerTakesOver = (u: uPlot): void => {
    u.over.addEventListener("pointermove", () => {
      keyboard = false;
    });
    u.over.addEventListener("pointerleave", () => {
      keyboard = false;
    });
  };
  const xFirst = preview.x[0] ?? 0;
  const xLast = preview.x[preview.x.length - 1] ?? 0;
  const showAll = (): void => {
    plot.batch(() => {
      plot.setScale("x", { min: xFirst, max: xLast });
      plot.setScale("y", { min: full.yMin, max: full.yMax });
    });
  };
  const { onBrushRows } = input;
  const controls = pointerControls({
    wheel: "x",
    locked: input.locked,
    onReset: showAll,
    onBrush:
      onBrushRows === undefined || preview.mode !== "lines"
        ? undefined
        : (box) => {
            onBrushRows(linesInBox(preview.x, preview.y, box).map((i) => preview.rows?.[i] ?? i));
          },
  });
  hooks.ready = [
    controls.ready,
    selectOnClick,
    pointerTakesOver,
    (u) => {
      u.over.prepend(activeLayer);
    },
  ];
  hooks.setSelect = [controls.setSelect];
  hooks.draw?.push(reportArea(input.onArea));

  // Step 5: build; the y range is fixed (the raster's, or that of all lines), so moving along x keeps
  // the vertical scale. "Fit height" changes it.
  const plot = new uPlot(
    {
      width: input.width,
      height: input.height,
      legend: { show: false },
      cursor: controls.cursor,
      scales: {
        x: { time: false, dir: invertX ? -1 : 1 },
        y: { auto: false, range: () => [full.yMin, full.yMax] },
      },
      axes: [
        { ...axis, label: input.xLabel },
        { ...axis, label: input.yLabel, size: 56 },
      ],
      series,
      ...(bands === undefined ? {} : { bands }),
      hooks,
    },
    data,
    element,
  );

  return {
    plot,
    setLocked: controls.setLocked,
    setRange: (min, max): void => {
      if (!controls.isLocked()) plot.setScale("x", { min, max });
    },
    fitHeight: (): void => {
      const { min, max } = plot.scales["x"] ?? {};
      if (controls.isLocked() || typeof min !== "number" || typeof max !== "number") return;
      const [first, last] = indexRange(preview.x, min, max);
      let range: [number, number] | null;
      if (preview.mode === "lines") {
        range = valueRange(preview.y, first, last);
      } else {
        // The lowest and highest cell of the raster that holds a spectrum.
        const { bins, counts } = preview;
        let low = bins;
        let high = -1;
        for (let at = first * bins; at < (last + 1) * bins; at++) {
          if ((counts[at] ?? 0) === 0) continue;
          low = Math.min(low, at % bins);
          high = Math.max(high, at % bins);
        }
        const cell = (full.yMax - full.yMin) / bins;
        range = high < 0 ? null : [full.yMin + low * cell, full.yMin + (high + 1) * cell];
      }
      if (range === null) return;
      const { yMin, yMax } = padded(range);
      plot.setScale("y", { min: yMin, max: yMax });
    },
    setDisplay: (next: ChartDisplay): void => {
      display = next;
      selectedLines = [];
      if (preview.mode === "lines" && next.selectedRows !== undefined) {
        const rows = new Set(next.selectedRows);
        preview.y.forEach((_, i) => {
          if (rows.has(preview.rows?.[i] ?? i)) selectedLines.push(i);
        });
      }
      // Cached paths, fresh colours and overlays.
      plot.redraw(false);
    },
    reset: () => {
      if (!controls.isLocked()) showAll();
    },
    zoomBy: (factor: number): void => {
      const count = preview.x.length;
      const { min, max } = plot.scales["x"] ?? {};
      if (controls.isLocked()) return;
      if (count < 2 || min === undefined || max === undefined || min === null || max === null) {
        return;
      }
      const span = xLast - xFirst;
      if (!(span > 0)) return;
      // Never narrower than two x points, never wider than the data.
      const width = Math.min(Math.max((max - min) * factor, (span / (count - 1)) * 2), span);
      const anchor =
        keyboard && keyIdx >= 0 ? (preview.x[keyIdx] ?? (min + max) / 2) : (min + max) / 2;
      let low = anchor - ((anchor - min) / Math.max(max - min, Number.EPSILON)) * width;
      let high = low + width;
      if (low < xFirst) {
        low = xFirst;
        high = xFirst + width;
      }
      if (high > xLast) {
        high = xLast;
        low = Math.max(xFirst, xLast - width);
      }
      plot.setScale("x", { min: low, max: high });
    },
    moveCursor: (stepsX: number, stepsY = 0): void => {
      const count = preview.x.length;
      if (count === 0) return;
      // The indices inside the visible x range.
      const { min, max } = plot.scales["x"] ?? {};
      let first = count;
      let last = -1;
      if (min !== undefined && max !== undefined && min !== null && max !== null) {
        for (let i = 0; i < count; i++) {
          const x = preview.x[i];
          if (x === undefined || x < min || x > max) continue;
          if (i < first) first = i;
          if (i > last) last = i;
        }
      }
      if (last < first) {
        first = 0;
        last = count - 1;
      }
      // Visually right is the next point, or the previous one on a reversed axis.
      const start = keyIdx >= first && keyIdx <= last ? keyIdx : Math.round((first + last) / 2);
      keyIdx = Math.min(Math.max(start + (invertX ? -1 : 1) * stepsX, first), last);
      let value: number | undefined;
      if (preview.mode === "lines") {
        const lines = preview.y.length;
        if (lines > 0) {
          const from = keyLine >= 0 ? keyLine : 0;
          keyLine = Math.min(Math.max(from + stepsY, 0), lines - 1);
          value = preview.y[keyLine]?.[keyIdx];
        }
      } else {
        value = preview.mean[keyIdx];
      }
      keyboard = true;
      const x = preview.x[keyIdx] ?? 0;
      const top =
        value === undefined || !Number.isFinite(value)
          ? plot.bbox.height / pixelRatio() / 2
          : plot.valToPos(value, "y");
      plot.setCursor({ left: plot.valToPos(x, "x"), top });
    },
    cursorRow: (): number | undefined =>
      keyboard && preview.mode === "lines" && keyLine >= 0
        ? (preview.rows?.[keyLine] ?? keyLine)
        : undefined,
    clearCursor: (): void => {
      keyboard = false;
      keyIdx = -1;
      keyLine = -1;
      plot.setCursor({ left: -1, top: -1 });
    },
    destroy: () => {
      plot.destroy();
    },
  };
}
