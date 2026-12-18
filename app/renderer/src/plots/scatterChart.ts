// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/scatterChart.ts — predicted-vs-measured and residual scatter plots on uPlot
// (UI_GUIDE.md §0 C15, §2.4; T6.00b). Reuses the T4.08a token/hook pattern without React.
import "uplot/dist/uPlot.min.css";

import uPlot from "uplot";

import {
  nearestPointIndex,
  type ScatterKind,
  type ScatterPoint,
  type ScatterSeries,
} from "./scatterData";

export interface ScatterChartInput {
  kind: ScatterKind;
  series: ScatterSeries;
  xLabel: string;
  yLabel: string;
  width: number;
  height: number;
  onReadout: (point: ScatterPoint | null) => void;
}

export interface ScatterChart {
  plot: uPlot;
  reset: () => void;
  destroy: () => void;
}

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function wheelZoom(u: uPlot): void {
  u.over.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const sx = u.scales["x"];
      const sy = u.scales["y"];
      if (
        sx?.min === undefined ||
        sx.min === null ||
        sx.max === undefined ||
        sx.max === null ||
        sy?.min === undefined ||
        sy.min === null ||
        sy.max === undefined ||
        sy.max === null
      ) {
        return;
      }
      const atX = u.posToVal(event.offsetX, "x");
      const atY = u.posToVal(event.offsetY, "y");
      const factor = event.deltaY < 0 ? 0.8 : 1.25;
      u.batch(() => {
        u.setScale("x", {
          min: atX - (atX - (sx.min ?? 0)) * factor,
          max: atX + ((sx.max ?? 0) - atX) * factor,
        });
        u.setScale("y", {
          min: atY - (atY - (sy.min ?? 0)) * factor,
          max: atY + ((sy.max ?? 0) - atY) * factor,
        });
      });
    },
    { passive: false },
  );
}

export function createScatterChart(element: HTMLElement, input: ScatterChartInput): ScatterChart {
  const { kind, series } = input;
  const muted = token("--text-muted") || "#6E675C";
  const border = token("--border") || "#E6E0D4";
  const primary = token("--primary") || "#24427A";
  const surface = token("--surface") || "#FFFDF8";
  const font = `11px ${token("--font-ui") || "sans-serif"}`;
  const axis = {
    stroke: muted,
    grid: { stroke: border, width: 1 },
    ticks: { stroke: border, width: 1 },
    font,
    labelFont: font,
  };

  let hovered = -1;
  const data: uPlot.AlignedData = [series.x, series.y];

  const hooks: uPlot.Hooks.Arrays = {
    ready: [wheelZoom],
    draw: [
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
        ctx.fillStyle = surface;
        ctx.lineWidth = 1.5 * dpr;
        for (let i = 0; i < series.x.length; i++) {
          const xv = series.x[i];
          const yv = series.y[i];
          if (xv === undefined || yv === undefined) continue;
          const px = u.valToPos(xv, "x", true);
          const py = u.valToPos(yv, "y", true);
          ctx.beginPath();
          ctx.arc(px, py, radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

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
        if (next !== hovered) {
          hovered = next;
          input.onReadout(next >= 0 ? (series.points[next] ?? null) : null);
          u.redraw(false, false);
        }
      },
    ],
  };

  const plot = new uPlot(
    {
      width: Math.max(input.width, 160),
      height: input.height,
      legend: { show: false },
      cursor: {
        points: { show: false },
        x: false,
        y: false,
        drag: { x: true, y: true, uni: 30 },
      },
      scales: {
        x: { time: false, auto: false, range: () => series.xRange },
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

  return {
    plot,
    reset: () => {
      plot.batch(() => {
        plot.setScale("x", { min: series.xRange[0], max: series.xRange[1] });
        plot.setScale("y", { min: series.yRange[0], max: series.yRange[1] });
      });
    },
    destroy: () => {
      plot.destroy();
    },
  };
}
