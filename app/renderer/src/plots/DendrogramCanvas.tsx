// SPDX-License-Identifier: GPL-3.0-or-later
// Hierarchical clustering dendrogram on Canvas 2D with cluster colours and merge hover readout.
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ElementActions } from "@/viewers/ElementActions";

import { ChartReadout } from "./ChartReadout";
import type { dendrogramGeometry } from "./explorationData";
import { categoricalColour, type PaletteName, registerThemeRedraw } from "./palette";
import { usePalette } from "./PaletteSelect";
import type { ReadoutData } from "./readout";
import { formatValue } from "./units";

export interface DendrogramModel {
  kind: "dendrogram";
  title: string;
  summary: string;
  xLabel: string;
  yLabel: string;
  geometry: ReturnType<typeof dendrogramGeometry>;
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

function clusterColour(
  cluster: string,
  muted: string,
  palette: PaletteName,
  count: number,
): string {
  if (cluster === "") return muted;
  const numeric = Number(cluster);
  if (Number.isFinite(numeric)) return categoricalColour(numeric - 1, palette, count);
  let hash = 0;
  for (let i = 0; i < cluster.length; i++) hash = (hash * 31 + cluster.charCodeAt(i)) | 0;
  return categoricalColour(hash, palette, count);
}

export function DendrogramCanvas({
  model,
  viewKey,
}: {
  model: DendrogramModel;
  viewKey?: string | undefined;
}) {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layout = useRef<Layout>({ left: 0, top: 0, width: 0, height: 0 });
  const [readout, setReadout] = useState<ReadoutData | null>(null);
  const summaryId = useId();
  const { geometry } = model;
  const { palette, select } = usePalette(viewKey, "categorical");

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
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const surface = token("--surface");
      const text = token("--text");
      const muted = token("--text-muted");
      const border = token("--border");
      ctx.fillStyle = surface;
      ctx.fillRect(0, 0, width, height);
      const current = {
        left: rem * 4.5,
        top: rem,
        width: Math.max(1, width - rem * 6),
        height: Math.max(1, height - rem * 4.5),
      };
      layout.current = current;
      const xPos = (x: number) =>
        current.left +
        (geometry.leaves.length <= 1
          ? current.width / 2
          : (x / Math.max(1, geometry.leaves.length - 1)) * current.width);
      const yScale = geometry.maxDistance > 0 ? geometry.maxDistance : 1;
      const yPos = (y: number) => current.top + current.height - (y / yScale) * current.height;
      ctx.lineWidth = 1.25;
      const clusters = new Set(geometry.leaves.map((leaf) => leaf.cluster)).size;
      const colourOf = (cluster: string) => clusterColour(cluster, muted, palette, clusters);
      for (const segment of geometry.segments) {
        ctx.strokeStyle = segment.cluster === null ? muted : colourOf(segment.cluster);
        ctx.beginPath();
        ctx.moveTo(xPos(segment.x1), yPos(segment.y1));
        ctx.lineTo(xPos(segment.x2), yPos(segment.y2));
        ctx.stroke();
      }
      for (const leaf of geometry.leaves) {
        ctx.fillStyle = colourOf(leaf.cluster);
        ctx.beginPath();
        ctx.arc(xPos(leaf.x), yPos(0), 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(current.left, current.top);
      ctx.lineTo(current.left, current.top + current.height);
      ctx.lineTo(current.left + current.width, current.top + current.height);
      ctx.stroke();
      ctx.font = `${String(rem * 0.75)}px ${token("--font-ui")}`;
      ctx.fillStyle = muted;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (let tick = 0; tick <= 4; tick++) {
        const value = (geometry.maxDistance * tick) / 4;
        const y = yPos(value);
        ctx.fillText(formatValue(value), current.left - rem * 0.35, y);
      }
      const labelTicks = Math.min(8, geometry.leaves.length);
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      for (let tick = 0; tick < labelTicks; tick++) {
        const index = Math.min(
          geometry.leaves.length - 1,
          Math.floor(((tick + 0.5) * geometry.leaves.length) / labelTicks),
        );
        const leaf = geometry.leaves[index];
        if (leaf !== undefined) {
          const label =
            leaf.sampleId.length > 12 ? `${leaf.sampleId.slice(0, 11)}…` : leaf.sampleId;
          ctx.fillText(label, xPos(leaf.x), current.top + current.height + rem * 0.35);
        }
      }
      ctx.fillStyle = text;
      ctx.textBaseline = "bottom";
      ctx.fillText(model.xLabel, current.left + current.width / 2, height - rem * 0.2);
      ctx.save();
      ctx.translate(rem * 0.2, current.top + current.height / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textBaseline = "top";
      ctx.fillText(model.yLabel, 0, 0);
      ctx.restore();
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    const unregister = registerThemeRedraw(draw);
    return () => {
      unregister();
      observer.disconnect();
    };
  }, [geometry, model.xLabel, model.yLabel, palette]);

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
        data-point-count={geometry.leaves.length}
        className="bg-surface h-[clamp(16rem,32vh,26rem)] w-full min-w-0 overflow-hidden rounded-md border"
        onMouseLeave={() => setReadout(null)}
        onMouseMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          const pointerX = event.clientX - bounds.left;
          const pointerY = event.clientY - bounds.top;
          const current = layout.current;
          const xPos = (x: number) =>
            current.left +
            (geometry.leaves.length <= 1
              ? current.width / 2
              : (x / Math.max(1, geometry.leaves.length - 1)) * current.width);
          const yScale = geometry.maxDistance > 0 ? geometry.maxDistance : 1;
          const yPos = (y: number) => current.top + current.height - (y / yScale) * current.height;
          let bestDistance = 12;
          let bestMerge: number | null = null;
          for (const segment of geometry.segments) {
            const x1 = xPos(segment.x1);
            const y1 = yPos(segment.y1);
            const x2 = xPos(segment.x2);
            const y2 = yPos(segment.y2);
            const dx = x2 - x1;
            const dy = y2 - y1;
            const lengthSq = dx * dx + dy * dy;
            const fraction =
              lengthSq === 0
                ? 0
                : Math.min(
                    1,
                    Math.max(0, ((pointerX - x1) * dx + (pointerY - y1) * dy) / lengthSq),
                  );
            const distance = Math.hypot(
              pointerX - (x1 + fraction * dx),
              pointerY - (y1 + fraction * dy),
            );
            if (distance < bestDistance) {
              bestDistance = distance;
              bestMerge = segment.mergeId;
            }
          }
          const node = bestMerge === null ? undefined : geometry.nodes.get(bestMerge);
          if (node === undefined) {
            setReadout(null);
            return;
          }
          setReadout({
            name:
              node.cluster === undefined || node.cluster === null
                ? t("plots.readout.cluster_mixed")
                : t("plots.readout.cluster", { name: node.cluster }),
            values: [
              [t("plots.readout.samples"), String(node.size)],
              [model.yLabel, formatValue(node.distance)],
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
