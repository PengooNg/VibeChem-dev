// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/PlotFrame.tsx — the frame the SVG viewers share: a drawing area that
// stretches with its container, and axis labels as HTML around it so text never stretches.
//
// A container with little height sets `--plot-max-h` for the plots in it.
//
// Shapes are drawn in a WIDTH × HEIGHT box scaled to the container; strokes keep their width
// (`vector-effect`) and a point is a zero-length line with a round or square cap.
import type { ReactNode } from "react";

import { ChartReadout } from "@/plots/ChartReadout";
import type { ReadoutData } from "@/plots/readout";
import { useAppPrefs } from "@/settings/appSettings";

import { withComma } from "./format";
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
  /** What the pointer is on; left out for a chart that has nothing to read. */
  readout?: ReadoutData | null;
  /** The most values a read-out has. */
  values?: number | undefined;
  children: ReactNode;
}

export function PlotFrame({
  summary,
  yLabel,
  yMin,
  yMax,
  xAxis,
  onPointer,
  readout,
  values,
  children,
}: PlotFrameProps) {
  const comma = useAppPrefs((s) => s.decimal_sign === "comma");
  return (
    <div className="text-muted-foreground min-w-0 text-xs">
      {readout !== undefined && (
        <div data-copy-skip>
          <ChartReadout readout={readout} values={values} />
        </div>
      )}
      <p className="mb-1 break-words">{yLabel}</p>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-1.5 gap-y-1">
        <div className="flex min-w-[5ch] flex-col justify-between text-right font-mono tabular-nums">
          <span>{comma ? withComma(yMax) : yMax}</span>
          <span>{comma ? withComma(yMin) : yMin}</span>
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
  const comma = useAppPrefs((s) => s.decimal_sign === "comma");
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="font-mono tabular-nums">{comma ? withComma(from) : from}</span>
      <span className="min-w-0 text-center break-words">{label}</span>
      <span className="font-mono tabular-nums">{comma ? withComma(to) : to}</span>
    </div>
  );
}
