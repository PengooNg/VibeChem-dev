// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/PlotFrame.tsx — the frame the SVG viewers share: a drawing area that
// stretches with its container, and axis labels as HTML around it so text never stretches.
//
// A container with little height sets `--plot-max-h` for the plots in it.
//
// Shapes are drawn in a WIDTH × HEIGHT box scaled to the container; strokes keep their width
// (`vector-effect`) and a point is a zero-length line with a round or square cap.
import type { ReactNode } from "react";

import { HEIGHT, WIDTH } from "./geometry";

interface PlotFrameProps {
  /** What the plot shows, in words (WCAG 1.1.1). */
  summary: string;
  yLabel: string;
  yMin: string;
  yMax: string;
  /** Under the plot: the ends of the x axis and its title, or the categories. */
  xAxis: ReactNode;
  /** The pointer in WIDTH × HEIGHT units; `null` when it leaves. */
  onPointer?: (at: { x: number; y: number } | null) => void;
  children: ReactNode;
}

export function PlotFrame({
  summary,
  yLabel,
  yMin,
  yMax,
  xAxis,
  onPointer,
  children,
}: PlotFrameProps) {
  return (
    <div className="text-muted-foreground min-w-0 text-xs">
      <p className="mb-1 break-words">{yLabel}</p>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-1.5 gap-y-1">
        <div className="flex min-w-[5ch] flex-col justify-between text-right font-mono tabular-nums">
          <span>{yMax}</span>
          <span>{yMin}</span>
        </div>
        <svg
          role="img"
          aria-label={summary}
          viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
          preserveAspectRatio="none"
          className="block aspect-2/1 max-h-(--plot-max-h,45vh) w-full border-b border-l [&_*]:[vector-effect:non-scaling-stroke]"
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            if (box.width === 0 || box.height === 0) return;
            onPointer?.({
              x: ((event.clientX - box.left) / box.width) * WIDTH,
              y: ((event.clientY - box.top) / box.height) * HEIGHT,
            });
          }}
          onPointerLeave={() => onPointer?.(null)}
        >
          {children}
        </svg>
        <div className="col-start-2 min-w-0">{xAxis}</div>
      </div>
    </div>
  );
}

/** The x axis of a continuous plot: its two ends around the title. */
export function RangeAxis({ from, to, label }: { from: string; to: string; label: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="font-mono tabular-nums">{from}</span>
      <span className="min-w-0 text-center break-words">{label}</span>
      <span className="font-mono tabular-nums">{to}</span>
    </div>
  );
}
