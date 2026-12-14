// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/spectraChart.ts — the spectra chart on uPlot, without React (UI_GUIDE.md §2.4):
// lines or density (raster + mean ± SD), drag and wheel zoom, hover read-out. The e2e test times it.
import "uplot/dist/uPlot.min.css";

import uPlot from "uplot";

import type { Spectra, SpectraPreview } from "@/api/client";

/** One colour for every spectrum: viridis at 0.5, semi-transparent so overlaps read as density. */
const LINE = "rgba(33, 145, 140, 0.55)";
const DENSITY_RGB = "33, 145, 140";
/** Selected spectra drawn over the density raster. */
const SELECTED = "rgba(184, 50, 42, 0.9)";

/** What the pointer is over; the viewer formats it with the axis units. */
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

export interface ChartInput {
  preview: SpectraPreview;
  /** Selected rows as lines over a density preview (a second `rows=` request). */
  overlay?: Spectra | undefined;
  xLabel: string;
  yLabel: string;
  width: number;
  height: number;
  onReadout: (readout: Readout | null) => void;
  inverted?: boolean;
  showPeaks?: boolean;
  peakLabel?: string;
}

export interface SpectraChart {
  plot: uPlot;
  /** Back to the full x and y range. */
  reset: (inverted?: boolean) => void;
  zoom: (factor: number) => void;
  moveReadout: (delta: number) => void;
  destroy: () => void;
}

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Wheel zooms x around the pointer; `uPlot` resets on a double click by itself. */
function wheelZoom(u: uPlot): void {
  u.over.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const { min, max } = u.scales["x"] ?? {};
      if (min === undefined || max === undefined || min === null || max === null) return;
      const at = u.posToVal(event.offsetX, "x");
      const factor = event.deltaY < 0 ? 0.8 : 1.25;
      u.setScale("x", { min: at - (at - min) * factor, max: at + (max - at) * factor });
    },
    { passive: false },
  );
}

/** Density raster as an offscreen image (columns × bins, top row = highest y), alpha = log count. */
function rasterImage(preview: Extract<SpectraPreview, { mode: "density" }>): HTMLCanvasElement {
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
      image.data[at] = 33;
      image.data[at + 1] = 145;
      image.data[at + 2] = 140;
      image.data[at + 3] = Math.round(255 * Math.log1p(count) * scale);
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = columns;
  canvas.height = bins;
  canvas.getContext("2d")?.putImageData(image, 0, 0);
  return canvas;
}

export function createSpectraChart(element: HTMLElement, input: ChartInput): SpectraChart {
  const { preview, overlay } = input;
  // Step 1: axes in the UI chrome colours (plots inherit --surface and --border, no chart junk).
  const axis = {
    stroke: token("--text-muted"),
    grid: { stroke: token("--border"), width: 1 },
    ticks: { stroke: token("--border"), width: 1 },
    font: `12px ${token("--font-ui")}`,
    labelFont: `12px ${token("--font-ui")}`,
  };
  const hooks: uPlot.Hooks.Arrays = { setCursor: [], drawClear: [], draw: [] };

  // Step 2: data and series by mode. Lines: one series per spectrum, no markers.
  // Density: mean and ± SD as series, the raster and the selected rows drawn in hooks.
  let data: uPlot.AlignedData;
  let series: uPlot.Series[];
  let bands: uPlot.Band[] | undefined;
  let full: { yMin: number; yMax: number };
  if (preview.mode === "lines") {
    data = [preview.x, ...preview.y];
    const palette = [
      "#0479B2",
      "#7D5EAF",
      "#008874",
      "#9B6500",
      "#A64F7C",
      "#556CBA",
      "#AD5434",
      "#508130",
    ];
    const category = new Map<string, number>();
    series = [
      {},
      ...preview.y.map((_row, index) => {
        const value = preview.colors?.[index];
        let stroke = LINE;
        if (typeof value === "string") {
          let slot = category.get(value);
          if (slot === undefined) {
            slot = category.size % palette.length;
            category.set(value, slot);
          }
          stroke = palette[slot] ?? LINE;
        }
        return { stroke, width: 1, points: { show: false } };
      }),
    ];
    full = { yMin: NaN, yMax: NaN };
    hooks.setCursor?.push((u) => {
      const { idx, top } = u.cursor;
      if (idx === null || idx === undefined || top === undefined || top < 0) {
        input.onReadout(null);
        return;
      }
      // The spectrum whose value at idx is closest to the pointer's height.
      const target = u.posToVal(top, "y");
      let best = -1;
      let bestGap = Infinity;
      for (let i = 0; i < preview.y.length; i++) {
        const value = preview.y[i]?.[idx];
        if (value === undefined || Number.isNaN(value)) continue;
        const gap = Math.abs(value - target);
        if (gap < bestGap) {
          bestGap = gap;
          best = i;
        }
      }
      const x = preview.x[idx];
      const y = preview.y[best]?.[idx];
      if (x === undefined || y === undefined) {
        input.onReadout(null);
        return;
      }
      input.onReadout({ x, y, row: preview.rows?.[best] ?? best });
    });
  } else {
    data = [preview.x, preview.mean, preview.sdLo, preview.sdHi];
    series = [
      {},
      { stroke: token("--text"), width: 1.5, points: { show: false } },
      { stroke: `rgba(${DENSITY_RGB}, 0.6)`, width: 1, dash: [4, 3], points: { show: false } },
      { stroke: `rgba(${DENSITY_RGB}, 0.6)`, width: 1, dash: [4, 3], points: { show: false } },
    ];
    bands = [{ series: [3, 2], fill: `rgba(${DENSITY_RGB}, 0.15)` }];
    // No finite value at all (`nan`): a unit range keeps the axes drawable.
    full =
      Number.isFinite(preview.yMin) && Number.isFinite(preview.yMax)
        ? {
            yMin: preview.yMin,
            yMax: preview.yMax > preview.yMin ? preview.yMax : preview.yMin + 1,
          }
        : { yMin: 0, yMax: 1 };
    const raster = rasterImage(preview);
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
      ctx.drawImage(raster, left, top, Math.max(right - left, 1), Math.max(bottom - top, 1));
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
  // Step 3: the selected rows, drawn as lines over the density raster.
  if (overlay !== undefined && preview.mode === "density") {
    hooks.draw?.push((u) => {
      const { ctx, bbox } = u;
      ctx.save();
      ctx.beginPath();
      ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
      ctx.clip();
      ctx.strokeStyle = SELECTED;
      ctx.lineWidth = 1.5 * devicePixelRatio;
      for (const line of overlay.y) {
        ctx.beginPath();
        let pen = false;
        for (let i = 0; i < line.length; i++) {
          const value = line[i];
          const x = overlay.x[i];
          if (value === undefined || x === undefined || Number.isNaN(value)) {
            pen = false;
            continue;
          }
          const px = u.valToPos(x, "x", true);
          const py = u.valToPos(value, "y", true);
          if (pen) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
          pen = true;
        }
        ctx.stroke();
      }
      ctx.restore();
    });
  }
  if (input.showPeaks === true) {
    hooks.draw?.push((u) => {
      const { ctx, bbox } = u;
      const x = preview.x;
      const source = preview.mode === "lines" ? (preview.y[0] ?? new Float32Array()) : preview.mean;
      if (source.length !== x.length) return;
      const scale = u.scales["x"];
      if (scale?.min === undefined || scale.max === undefined) return;
      const visible: Array<[number, number]> = [];
      for (let i = 1; i < source.length - 1; i++) {
        const xa = x[i];
        const value = source[i];
        if (
          xa === undefined ||
          value === undefined ||
          xa < Math.min(scale.min, scale.max) ||
          xa > Math.max(scale.min, scale.max)
        )
          continue;
        const left = source[i - 1];
        const right = source[i + 1];
        if (left !== undefined && right !== undefined && value > left && value >= right) {
          visible.push([xa, value]);
        }
      }
      visible.sort((a, b) => b[1] - a[1]);
      ctx.save();
      ctx.fillStyle = token("--text");
      ctx.font = `11px ${token("--font-ui")}`;
      ctx.textAlign = "center";
      for (const [xa, value] of visible.slice(0, 5)) {
        const px = u.valToPos(xa, "x", true);
        const py = u.valToPos(value, "y", true);
        if (py < bbox.top || py > bbox.top + bbox.height) continue;
        ctx.beginPath();
        ctx.moveTo(px, py - 12);
        ctx.lineTo(px, py - 4);
        ctx.strokeStyle = token("--text-muted");
        ctx.stroke();
        ctx.fillText(input.peakLabel ?? "Peak", px, py - 15);
      }
      ctx.restore();
    });
  }
  hooks.ready = [wheelZoom];

  // Step 4: build; the y range of a density preview is the raster's, so the raster fills the plot.
  const plot = new uPlot(
    {
      width: input.width,
      height: input.height,
      legend: { show: false },
      cursor: { points: { show: false }, drag: { x: true, y: true, uni: 30 } },
      scales: {
        x: {
          time: false,
          range: input.inverted
            ? (_u: uPlot, dataMin: number, dataMax: number) => [dataMax, dataMin]
            : undefined,
        },
        y: preview.mode === "density" ? { auto: false, range: [full.yMin, full.yMax] } : {},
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
    reset: (inverted = input.inverted ?? false) => {
      plot.batch(() => {
        const first = preview.x[0] ?? 0;
        const last = preview.x[preview.x.length - 1] ?? 0;
        plot.setScale("x", inverted ? { min: last, max: first } : { min: first, max: last });
        plot.setData(data, true);
        if (preview.mode === "density") plot.setScale("y", { min: full.yMin, max: full.yMax });
      });
    },
    zoom: (factor) => {
      const { min, max } = plot.scales["x"] ?? {};
      if (min === undefined || max === undefined || min === null || max === null) return;
      const low = Math.min(min, max);
      const high = Math.max(min, max);
      const mid = (low + high) / 2;
      const half = ((high - low) * factor) / 2;
      if (min > max) plot.setScale("x", { min: mid + half, max: mid - half });
      else plot.setScale("x", { min: mid - half, max: mid + half });
    },
    moveReadout: (delta) => {
      const bbox = plot.bbox;
      const left = plot.cursor.left ?? bbox.left;
      const top = plot.cursor.top ?? bbox.top + bbox.height / 2;
      const next = Math.max(bbox.left, Math.min(bbox.left + bbox.width, left + delta));
      plot.setCursor({ left: next - bbox.left, top });
    },
    destroy: () => {
      plot.destroy();
    },
  };
}
