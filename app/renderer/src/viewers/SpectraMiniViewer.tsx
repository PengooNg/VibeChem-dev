// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/SpectraMiniViewer.tsx — a small SVG spectra plot: one set of spectra, or
// Before (thin, dashed, muted) under After (accent). Its colours are CSS tokens, so a theme change
// needs no redraw. The full viewer with zoom and density is plots/SpectraOutput.tsx (`full` in
// ResultViewer.tsx).
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { reading } from "@/plots/readout";
import { axisLabel, defaultInvertX } from "@/plots/units";

import { ElementActions } from "./ElementActions";
import { formatNumber } from "./format";
import { extent, HEIGHT, linePath, nearest, type Range, toX, toY } from "./geometry";
import { PlotFrame, RangeAxis } from "./PlotFrame";
import type { SpectraPreviewData } from "./types";

/** Before and After get a scale each when a shared one would squash either by more than this. */
const MAX_SQUASH = 5;
/** Above this many lines each one is drawn fainter. */
const MANY_LINES = 10;

const span = ([min, max]: Range) => max - min;

/** The y ranges of After and Before: one shared range, unless that would flatten one of them. */
function yRanges(after: Range, before: Range | null): { after: Range; before: Range } {
  if (before === null) return { after, before: after };
  const shared: Range = [Math.min(after[0], before[0]), Math.max(after[1], before[1])];
  const smaller = Math.min(span(after), span(before));
  return smaller > 0 && span(shared) > MAX_SQUASH * smaller
    ? { after, before }
    : { after: shared, before: shared };
}

interface SpectraMiniViewerProps {
  data: SpectraPreviewData;
  /** A slow recalculation is under way: the old lines stay, pale (plan_phase7.md §8). */
  dimmed?: boolean;
  viewKey?: string | undefined;
}

export function SpectraMiniViewer({ data, dimmed = false, viewKey }: SpectraMiniViewerProps) {
  const { t } = useTranslation();
  const plotRef = useRef<HTMLDivElement>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const inverted = defaultInvertX(data.xUnit);

  const drawn = useMemo(() => {
    const { x, after, band } = data;
    const before = data.before ?? [];
    const beforeX = data.beforeX ?? x;
    const xRange = extent(before.length > 0 ? [x, beforeX] : [x]);
    const afterRange = extent(band === undefined ? after : [...after, band.lo, band.hi]);
    if (xRange === null || afterRange === null) return null;
    const y = yRanges(afterRange, extent(before));
    const path = (xs: ArrayLike<number>, lines: readonly ArrayLike<number>[], range: Range) =>
      lines.map((line) => linePath(xs, line, xRange, range, inverted)).join("");
    return {
      xRange,
      y,
      separate: before.length > 0 && y.after !== y.before,
      afterPath: path(x, after, y.after),
      beforePath: path(beforeX, before, y.before),
      bandPath: band === undefined ? "" : path(x, [band.lo, band.hi], y.after),
    };
  }, [data, inverted]);

  if (drawn === null) {
    return (
      <p className="text-muted-foreground text-xs">
        {t("viewers.spectra.empty", { defaultValue: "There is no data to draw." })}
      </p>
    );
  }

  const { xRange, y } = drawn;
  const hasBefore = data.before !== undefined && data.before.length > 0;
  const withUnit = (value: number, symbol: string | undefined) =>
    symbol ? `${formatNumber(value, 4)}\u2009${symbol}` : formatNumber(value, 4);

  // The spectrum of After closest to the pointer, and the same spectrum in Before.
  const hover = (() => {
    if (pointer === null) return null;
    const along = (pointer.x / toX(xRange[1], xRange)) * span(xRange);
    const at = nearest(data.x, inverted ? xRange[1] - along : xRange[0] + along);
    const xValue = data.x[at];
    if (xValue === undefined) return null;
    const heights = data.after.map((line) => toY(line[at] ?? Number.NaN, y.after));
    const line = nearest(heights, pointer.y);
    const value = data.after[line]?.[at];
    if (value === undefined) return null;
    const beforeAt = data.beforeX === undefined ? at : nearest(data.beforeX, xValue);
    const was = data.unpaired === true ? undefined : data.before?.[line]?.[beforeAt];
    return {
      left: toX(xValue, xRange, inverted),
      top: heights[line] ?? 0,
      readout: {
        ...(data.after.length > 1 && data.sampleIds?.[line] !== undefined
          ? { name: data.sampleIds[line] }
          : {}),
        values: [
          reading(axisLabel(data.xUnit, t), formatNumber(xValue, 4)),
          ...(was !== undefined && Number.isFinite(was)
            ? [[t("viewers.spectra.before"), withUnit(was, data.yUnit)] as const]
            : []),
          [
            hasBefore ? t("viewers.spectra.after") : data.yLabel,
            withUnit(value, data.yUnit),
          ] as const,
        ],
      },
    };
  })();

  const xLabel = axisLabel(data.xUnit, t, inverted);
  const ends = inverted ? [xRange[1], xRange[0]] : xRange;
  const count = data.band?.count ?? data.after.length;
  const faint = data.after.length > MANY_LINES ? 0.5 : 1;
  const legend = [
    ...(hasBefore
      ? [
          {
            label: t("viewers.spectra.before", { defaultValue: "Before" }),
            stroke: "var(--muted-foreground)",
            dash: "4 3",
          },
        ]
      : []),
    {
      label: hasBefore
        ? t("viewers.spectra.after", { defaultValue: "After" })
        : data.band !== undefined
          ? t("viewers.spectra.mean_sd", { defaultValue: "Mean ± SD of {{n}} samples", n: count })
          : t("viewers.spectra.count", { defaultValue: "Samples: {{n}}", n: count }),
      stroke: "var(--primary)",
      dash: undefined,
    },
  ];

  return (
    <div
      aria-busy={dimmed}
      data-dimmed={dimmed || undefined}
      data-element-key={viewKey}
      className="flex min-w-0 flex-col gap-1.5"
    >
      <div className="text-muted-foreground flex min-h-5 flex-wrap items-center gap-x-3 text-xs">
        {legend.map(({ label, stroke, dash }) => (
          <span key={label} className="inline-flex items-center gap-1.5">
            <svg aria-hidden width="20" height="8">
              <line
                x1="0"
                x2="20"
                y1="4"
                y2="4"
                stroke={stroke}
                strokeDasharray={dash}
                strokeWidth="2"
              />
            </svg>
            {label}
          </span>
        ))}
        <span role="status" className="ml-auto">
          {dimmed && t("viewers.spectra.updating", { defaultValue: "Updating…" })}
        </span>
        <ElementActions targetRef={plotRef} elementKey={viewKey} title={data.yLabel} />
      </div>
      <div
        ref={plotRef}
        className={`transition-opacity duration-(--dur-2) ease-(--ease-out) motion-reduce:transition-none ${dimmed ? "opacity-40" : ""}`}
      >
        <PlotFrame
          summary={t("plots.viewer.summary", {
            count,
            x: xLabel,
            from: formatNumber(ends[0] ?? Number.NaN, 4),
            to: formatNumber(ends[1] ?? Number.NaN, 4),
            y: data.yLabel,
            min: formatNumber(y.after[0]),
            max: formatNumber(y.after[1]),
          })}
          yLabel={data.yLabel}
          yMin={formatNumber(y.after[0])}
          yMax={formatNumber(y.after[1])}
          xAxis={
            <RangeAxis
              from={formatNumber(ends[0] ?? Number.NaN, 4)}
              to={formatNumber(ends[1] ?? Number.NaN, 4)}
              label={xLabel}
            />
          }
          onPointer={setPointer}
          readout={hover?.readout ?? null}
          values={hasBefore && data.unpaired !== true ? 3 : 2}
        >
          {hasBefore && (
            <path
              data-series="before"
              d={drawn.beforePath}
              fill="none"
              stroke="var(--muted-foreground)"
              strokeWidth="1"
              strokeDasharray="4 3"
              opacity={0.7 * faint}
            />
          )}
          {data.band !== undefined && (
            <path
              data-series="band"
              d={drawn.bandPath}
              fill="none"
              stroke="var(--primary)"
              strokeWidth="1"
              opacity="0.45"
            />
          )}
          <path
            data-series="after"
            d={drawn.afterPath}
            fill="none"
            stroke="var(--primary)"
            strokeWidth="1.5"
            opacity={faint}
          />
          {hover !== null && (
            <g data-crosshair pointerEvents="none">
              <line
                x1={hover.left}
                x2={hover.left}
                y1="0"
                y2={HEIGHT}
                stroke="var(--muted-foreground)"
                strokeWidth="1"
              />
              <path
                d={`M${String(hover.left)} ${String(hover.top)}h0`}
                stroke="var(--primary)"
                strokeWidth="7"
                strokeLinecap="round"
              />
            </g>
          )}
        </PlotFrame>
      </div>
      {drawn.separate && (
        <p className="text-muted-foreground text-xs">
          {t("viewers.spectra.separate_scales", {
            defaultValue: "Before and After have a scale each. The axis shows After.",
          })}
        </p>
      )}
    </div>
  );
}
