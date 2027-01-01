// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/scatterChart.ts — predicted-vs-measured and residual scatter plots on uPlot
// (UI_GUIDE.md §0 C15, §2.4; T6.00b). Reuses the T4.08a token/hook pattern without React.
import "uplot/dist/uPlot.min.css";

import uPlot from "uplot";

import { applyView, type PlotArea, pointerControls, reportArea } from "./chartView";
import {
  nearestPointIndex,
  type ScatterKind,
  type ScatterPoint,
  type ScatterSeries,
} from "./scatterData";
import { tickLabels } from "./units";

/** Opacity of the points beside the one under the pointer. */
const DIMMED = 0.3;

export interface ScatterChartInput {
  kind: ScatterKind;
  series: ScatterSeries;
  xLabel: string;
  yLabel: string;
  width: number;
  height: number;
  onReadout: (point: ScatterPoint | null) => void;
  /** The visible ranges, whenever they change. */
  onArea?: ((area: PlotArea) => void) | undefined;
  /** Start with a frozen view. */
  locked?: boolean | undefined;
  /** Selected `ScatterPoint.index` values. */
  selected?: readonly number[] | undefined;
  /** The points of a click (one) or of a Shift+drag box; without it nothing can be selected. */
  onPick?: ((indices: number[], how: "toggle" | "add") => void) | undefined;
}

export interface ScatterChart {
  plot: uPlot;
  reset: () => void;
  setLocked: (locked: boolean) => void;
  setSelected: (indices: readonly number[]) => void;
  /** Move the read-out `step` points along x; the pointer takes over when it moves. */
  moveCursor: (step: number) => void;
  /** `ScatterPoint.index` of the point the read-out names. */
  cursorIndex: () => number | undefined;
  clearCursor: () => void;
  destroy: () => void;
}

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function createScatterChart(element: HTMLElement, input: ScatterChartInput): ScatterChart {
  const { kind, series } = input;
  const muted = token("--text-muted") || "#6E675C";
  const border = token("--border") || "#E6E0D4";
  const primary = token("--primary") || "#24427A";
  const surface = token("--surface") || "#FFFDF8";
  const font = `12px ${token("--font-ui") || "sans-serif"}`;
  const axis: uPlot.Axis = {
    values: (_u, ticks, _axis, _space, step) => tickLabels(ticks, step),
    stroke: muted,
    grid: { stroke: border, width: 1 },
    ticks: { stroke: border, width: 1 },
    font,
    labelFont: font,
  };

  let hovered = -1;
  let selected = new Set(input.selected);
  const data: uPlot.AlignedData = [series.x, series.y];
  const { onPick } = input;
  const showAll = (): void => {
    applyView(plot, { x: series.xRange, y: series.yRange });
  };
  const controls = pointerControls({
    wheel: "xy",
    locked: input.locked,
    onReset: showAll,
    onBrush:
      onPick === undefined
        ? undefined
        : ({ x, y }) => {
            const inside = series.points.filter(
              (p) => p.x >= x[0] && p.x <= x[1] && p.y >= y[0] && p.y <= y[1],
            );
            onPick(
              inside.map((p) => p.index),
              "add",
            );
          },
  });
  const setHovered = (u: uPlot, next: number): void => {
    if (next === hovered) return;
    hovered = next;
    input.onReadout(next >= 0 ? (series.points[next] ?? null) : null);
    u.redraw(false, false);
  };
  /** A press released where it started, on a point, selects it. */
  const pickOnClick = (u: uPlot): void => {
    let down = { x: 0, y: 0 };
    u.over.addEventListener("pointerdown", (event) => {
      down = { x: event.offsetX, y: event.offsetY };
    });
    u.over.addEventListener("pointerup", (event) => {
      if (Math.abs(event.offsetX - down.x) > 4 || Math.abs(event.offsetY - down.y) > 4) return;
      const point = series.points[hovered];
      if (point !== undefined) onPick?.([point.index], "toggle");
    });
  };

  const hooks: uPlot.Hooks.Arrays = {
    ready: [controls.ready, pickOnClick],
    setSelect: [controls.setSelect],
    draw: [
      reportArea(input.onArea),
      (u) => {
        const { ctx, bbox } = u;
        const dpr = window.devicePixelRatio || 1;
        ctx.save();
        ctx.beginPath();
        ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
        ctx.clip();

        // Step 1: Reference line (1:1 for predicted vs measured; y = 0 for residuals).
        const sx = u.scales["x"];
        const xMin = sx?.min ?? series.xRange[0];
        const xMax = sx?.max ?? series.xRange[1];
        ctx.strokeStyle = muted;
        ctx.lineWidth = 1.25 * dpr;
        ctx.setLineDash([5 * dpr, 4 * dpr]);
        ctx.beginPath();
        if (kind === "pred_vs_meas") {
          ctx.moveTo(u.valToPos(xMin, "x", true), u.valToPos(xMin, "y", true));
          ctx.lineTo(u.valToPos(xMax, "x", true), u.valToPos(xMax, "y", true));
        } else {
          const zeroY = u.valToPos(0, "y", true);
          ctx.moveTo(bbox.left, zeroY);
          ctx.lineTo(bbox.left + bbox.width, zeroY);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // Step 2: CV scatter markers (hollow circles in --primary, UI_GUIDE §2.4).
        const radius = 3.5 * dpr;
        ctx.strokeStyle = primary;
        ctx.lineWidth = 1.5 * dpr;
        for (let i = 0; i < series.x.length; i++) {
          const xv = series.x[i];
          const yv = series.y[i];
          if (xv === undefined || yv === undefined) continue;
          const px = u.valToPos(xv, "x", true);
          const py = u.valToPos(yv, "y", true);
          // Selected points are filled and larger, not only another colour (UI_GUIDE §0 C6).
          const on = selected.has(series.points[i]?.index ?? -1);
          ctx.globalAlpha = hovered < 0 || on ? 1 : DIMMED;
          ctx.fillStyle = on ? primary : surface;
          ctx.beginPath();
          ctx.arc(px, py, on ? radius * 1.3 : radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.globalAlpha = 1;

        // Step 3: Highlight the hovered point so the user sees which sample the readout names.
        if (hovered >= 0 && hovered < series.x.length) {
          const xv = series.x[hovered];
          const yv = series.y[hovered];
          if (xv !== undefined && yv !== undefined) {
            const px = u.valToPos(xv, "x", true);
            const py = u.valToPos(yv, "y", true);
            ctx.fillStyle = primary;
            ctx.beginPath();
            ctx.arc(px, py, 5 * dpr, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      },
    ],
    setCursor: [
      (u) => {
        const { left, top } = u.cursor;
        const next =
          left === undefined || top === undefined || left < 0 || top < 0
            ? -1
            : nearestPointIndex(
                series.x,
                series.y,
                (v) => u.valToPos(v, "x"),
                (v) => u.valToPos(v, "y"),
                left,
                top,
              );
        setHovered(u, next);
      },
    ],
  };

  const plot = new uPlot(
    {
      width: Math.max(input.width, 160),
      height: input.height,
      legend: { show: false },
      cursor: {
        ...controls.cursor,
        x: false,
        y: false,
      },
      scales: {
        // The x range must follow `setScale`: a fixed one here would undo every zoom.
        x: { time: false, auto: false, range: (_u, min, max) => [min, max] },
        y: { auto: false, range: () => series.yRange },
      },
      axes: [
        { ...axis, label: input.xLabel, labelSize: 22, size: 32 },
        { ...axis, label: input.yLabel, labelSize: 22, size: 50 },
      ],
      series: [{}, { stroke: "transparent", width: 0, paths: () => null, points: { show: false } }],
      hooks,
    },
    data,
    element,
  );

  showAll();
  return {
    plot,
    setLocked: controls.setLocked,
    reset: () => {
      if (!controls.isLocked()) showAll();
    },
    setSelected: (indices) => {
      selected = new Set(indices);
      plot.redraw(false, false);
    },
    moveCursor: (step) => {
      const last = series.points.length - 1;
      const next = hovered < 0 ? 0 : hovered + step;
      setHovered(plot, Math.min(Math.max(next, 0), last));
    },
    cursorIndex: () => series.points[hovered]?.index,
    clearCursor: () => {
      setHovered(plot, -1);
    },
    destroy: () => {
      plot.destroy();
    },
  };
}
