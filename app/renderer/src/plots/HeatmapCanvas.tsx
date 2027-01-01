// SPDX-License-Identifier: GPL-3.0-or-later
// Canvas 2D heat map with viridis colourbar, scientific axes and cell hover readout.
import { useEffect, useId, useRef, useState } from "react";

import { ElementActions } from "@/viewers/ElementActions";

import { ChartReadout } from "./ChartReadout";
import type { ChartStyle } from "./explorationCharts";
import type { TableMatrix } from "./explorationData";
import { chartFont, titleGap } from "./figureStyle";
import { registerThemeRedraw, scaleColour } from "./palette";
import { usePalette } from "./PaletteSelect";
import { type ReadoutData, reading } from "./readout";
import { formatValue, local } from "./units";

export interface HeatmapModel extends TableMatrix {
  kind: "heatmap" | "correlation_matrix" | "confusion_matrix";
  title: string;
  summary: string;
  xLabel: string;
  yLabel: string;
  valueLabel: string;
  style?: ChartStyle;
}

interface Layout {
  left: number;
  top: number;
  width: number;
  height: number;
}

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function HeatmapCanvas({
  model,
  viewKey,
}: {
  model: HeatmapModel;
  viewKey?: string | undefined;
}) {
  const container = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layout = useRef<Layout>({ left: 0, top: 0, width: 0, height: 0 });
  const [readout, setReadout] = useState<ReadoutData | null>(null);
  const summaryId = useId();
  const { palette, select } = usePalette(viewKey, "continuous", model.style?.palette);

  useEffect(() => {
    const element = container.current;
    const target = canvas.current;
    if (element === null || target === null) return;
    const draw = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (width <= 0 || height <= 0) return;
      const dpr = window.devicePixelRatio || 1;
      target.width = Math.round(width * dpr);
      target.height = Math.round(height * dpr);
      const ctx = target.getContext("2d");
      if (ctx === null) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const { style = {} } = model;
      const { font, em: rem } = chartFont(style, token);
      const gap = titleGap(style);
      const bar = style.legendPosition !== "none"; // the colour bar is the legend of a heat map
      const surface = token("--surface");
      const text = token("--text");
      const muted = token("--text-muted");
      const border = token("--border");
      ctx.fillStyle = surface;
      ctx.fillRect(0, 0, width, height);
      ctx.font = font;
      const left = rem * 5 + gap;
      const current = {
        left,
        top: rem * 1.5,
        width: Math.max(1, width - left - rem * (bar ? 5.5 : 1)),
        height: Math.max(1, height - rem * 4.5 - gap),
      };
      layout.current = current;
      const cellWidth = current.width / Math.max(1, model.cols);
      const cellHeight = current.height / Math.max(1, model.rows);
      const surface2 = token("--surface-2") || surface;
      for (let row = 0; row < model.rows; row++) {
        for (let col = 0; col < model.cols; col++) {
          const value = model.values[row * model.cols + col];
          ctx.fillStyle =
            value === undefined || !Number.isFinite(value)
              ? surface2
              : scaleColour(palette, value, model.min, model.max);
          ctx.fillRect(
            current.left + col * cellWidth,
            current.top + row * cellHeight,
            Math.ceil(cellWidth),
            Math.ceil(cellHeight),
          );
        }
      }
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.strokeRect(current.left, current.top, current.width, current.height);

      const label = (value: string) => (value.length > 18 ? `${value.slice(0, 17)}…` : value);
      ctx.fillStyle = muted;
      ctx.textBaseline = "middle";
      const yTicks = Math.min(6, model.rows);
      for (let tick = 0; tick < yTicks; tick++) {
        const row = Math.min(model.rows - 1, Math.floor(((tick + 0.5) * model.rows) / yTicks));
        const y = current.top + (row + 0.5) * cellHeight;
        ctx.textAlign = "right";
        ctx.fillText(label(model.rowLabels[row] ?? String(row + 1)), current.left - rem * 0.4, y);
      }
      const xTicks = Math.min(6, model.cols);
      for (let tick = 0; tick < xTicks; tick++) {
        const col = Math.min(model.cols - 1, Math.floor(((tick + 0.5) * model.cols) / xTicks));
        const x = current.left + (col + 0.5) * cellWidth;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText(
          label(model.colLabels[col] ?? String(col + 1)),
          x,
          current.top + current.height + rem * 0.4,
        );
      }
      ctx.fillStyle = text;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(model.xLabel, current.left + current.width / 2, height - rem * 0.2);
      ctx.save();
      ctx.translate(rem * 0.2, current.top + current.height / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textBaseline = "top";
      ctx.fillText(model.yLabel, 0, 0);
      ctx.restore();

      if (!bar) return;
      const barX = current.left + current.width + rem;
      const barWidth = rem * 0.8;
      const segments = 40;
      for (let i = 0; i < segments; i++) {
        ctx.fillStyle = scaleColour(palette, segments - 1 - i, 0, segments - 1);
        ctx.fillRect(
          barX,
          current.top + (i * current.height) / segments,
          barWidth,
          current.height / segments + 1,
        );
      }
      ctx.strokeStyle = border;
      ctx.strokeRect(barX, current.top, barWidth, current.height);
      ctx.fillStyle = muted;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(local(formatValue(model.max)), barX + barWidth + rem * 0.3, current.top);
      ctx.textBaseline = "bottom";
      ctx.fillText(
        local(formatValue(model.min)),
        barX + barWidth + rem * 0.3,
        current.top + current.height,
      );
      ctx.textBaseline = "top";
      ctx.fillText(model.valueLabel, barX, current.top - rem * 1.25);
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    const unregister = registerThemeRedraw(draw);
    return () => {
      unregister();
      observer.disconnect();
    };
  }, [model, palette]);

  return (
    <div data-element-key={viewKey} className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <ChartReadout readout={readout} />
        </div>
        {select}
        <ElementActions targetRef={container} elementKey={viewKey} title={model.title} />
      </div>
      <div
        ref={container}
        role="img"
        aria-label={model.title}
        aria-describedby={summaryId}
        data-plot-kind={model.kind}
        data-x-label={model.xLabel}
        data-y-label={model.yLabel}
        data-point-count={model.sourceRows * model.sourceCols}
        className="bg-surface h-[clamp(16rem,32vh,26rem)] w-full min-w-0 overflow-hidden rounded-md border"
        onMouseLeave={() => setReadout(null)}
        onMouseMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          const current = layout.current;
          const x = event.clientX - bounds.left;
          const y = event.clientY - bounds.top;
          if (
            x < current.left ||
            y < current.top ||
            x >= current.left + current.width ||
            y >= current.top + current.height
          ) {
            setReadout(null);
            return;
          }
          const col = Math.min(
            model.cols - 1,
            Math.floor(((x - current.left) / current.width) * model.cols),
          );
          const row = Math.min(
            model.rows - 1,
            Math.floor(((y - current.top) / current.height) * model.rows),
          );
          const value = model.values[row * model.cols + col] ?? Number.NaN;
          setReadout({
            name: `${model.valueLabel} ${formatValue(value).replaceAll("-", "−")}`,
            values: [
              reading(model.yLabel, model.rowLabels[row] ?? String(row + 1)),
              reading(model.xLabel, model.colLabels[col] ?? String(col + 1)),
            ],
          });
        }}
      >
        <canvas ref={canvas} aria-hidden className="h-full w-full" />
      </div>
      <p id={summaryId} className="sr-only">
        {model.summary}
      </p>
    </div>
  );
}
