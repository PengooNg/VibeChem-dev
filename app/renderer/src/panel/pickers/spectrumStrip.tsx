// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pickers/spectrumStrip.tsx — the small average spectrum on which regions and
// single positions are picked.
import type { ComponentProps, ReactNode, Ref } from "react";

import { linePath, type SpectrumGuide } from "@/panel/spectraPath";
import { cn } from "@/ui/utils";

import type { AxisView } from "./axisView";

const BOX = { width: 400, height: 64 };

/** The spectrum with its two ends below; `bands` are drawn behind it, `children` on top. */
export function SpectrumStrip({
  view,
  spectrum,
  bands,
  children,
  stripRef,
  className,
  ...rest
}: ComponentProps<"div"> & {
  view: AxisView;
  spectrum: SpectrumGuide;
  bands?: ReactNode;
  stripRef: Ref<HTMLDivElement>;
}) {
  return (
    <div className="bg-surface-2 rounded-md border px-6 pt-1">
      <div
        {...rest}
        ref={stripRef}
        data-testid="range-strip"
        className={cn("relative h-16 touch-none", className)}
      >
        <svg
          aria-hidden
          viewBox={`0 0 ${String(BOX.width)} ${String(BOX.height)}`}
          preserveAspectRatio="none"
          className="absolute inset-0 size-full"
        >
          {bands}
          <path
            d={linePath(spectrum.axis, [spectrum.signal], BOX, view.inverted)}
            fill="none"
            stroke="var(--text-muted)"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {children}
      </div>
      <div
        aria-hidden
        className={cn(
          "text-muted-foreground flex justify-between py-1 text-xs tabular-nums",
          view.inverted && "flex-row-reverse",
        )}
      >
        <span>{view.text(view.from)}</span>
        <span>{view.text(view.to)}</span>
      </div>
    </div>
  );
}
