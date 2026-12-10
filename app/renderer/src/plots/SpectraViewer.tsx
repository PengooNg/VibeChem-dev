// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/SpectraViewer.tsx — spectra viewer (UI_GUIDE.md §2.4): zoom, hover read-out
// with the axis unit, and the lines / density mode switch over `spectraChart.ts`.
import { RotateCcw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Spectra, SpectraPreview } from "@/api/client";
import { useTheme } from "@/settings/theme";

import { createSpectraChart, type Readout, type SpectraChart } from "./spectraChart";
import { axisLabel, formatValue, previewRange, unitSymbol } from "./units";

const HEIGHT = 240;
/** The engine draws lines up to this many spectra (DATA_MODEL.md §2.8 `max_lines` cap). */
export const MAX_LINES = 2000;

export type ViewerMode = "lines" | "density";

interface SpectraViewerProps {
  preview: SpectraPreview;
  /** Selected rows as lines over a density preview. */
  overlay?: Spectra | undefined;
  /** Axis unit of the data: `nm`, `cm-1`, `um` or `index`. */
  xUnit: string;
  yLabel: string;
  yUnit?: string;
  /** Without it the mode switch is not shown. */
  onModeChange?: (mode: ViewerMode) => void;
}

function Value({ children }: { children: string }) {
  return <span className="text-foreground font-mono tabular-nums">{children}</span>;
}

export function SpectraViewer({
  preview,
  overlay,
  xUnit,
  yLabel,
  yUnit = "",
  onModeChange,
}: SpectraViewerProps) {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<SpectraChart | null>(null);
  const [readout, setReadout] = useState<Readout | null>(null);
  // uPlot paints on a canvas: redraw with the new token colours when the theme changes (§2.4).
  const theme = useTheme((s) => s.theme);
  const xLabel = axisLabel(xUnit, t);

  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    setReadout(null);
    const built = createSpectraChart(element, {
      preview,
      overlay,
      xLabel,
      yLabel,
      width: element.clientWidth,
      height: HEIGHT,
      onReadout: setReadout,
    });
    chart.current = built;
    // Follow the panel width.
    const observer = new ResizeObserver(() => {
      built.plot.setSize({ width: element.clientWidth, height: HEIGHT });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      chart.current = null;
      built.destroy();
    };
  }, [preview, overlay, xLabel, yLabel, theme]);

  const summaryId = useId();
  const range = previewRange(preview);
  const x = unitSymbol(xUnit);
  const y = yUnit === "" ? "" : ` ${yUnit}`;
  const modes: ViewerMode[] = ["lines", "density"];
  // Lines cannot show more than the engine's cap: the switch stays on density then.
  const linesPossible = preview.mode === "lines" || preview.nSpectra <= MAX_LINES;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        {onModeChange === undefined ? (
          <span />
        ) : (
          <div role="group" aria-label={t("plots.viewer.mode")} className="flex rounded-md border">
            {modes.map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={preview.mode === mode}
                disabled={mode === "lines" && !linesPossible}
                onClick={() => {
                  onModeChange(mode);
                }}
                className={`focus-visible:outline-focus h-8 cursor-default px-2.5 text-xs font-medium first:rounded-l-md last:rounded-r-md focus-visible:outline-2 disabled:opacity-40 ${
                  preview.mode === mode
                    ? "bg-surface-2 text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t(`plots.viewer.${mode}`)}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          aria-label={t("plots.viewer.reset_zoom")}
          title={t("plots.viewer.reset_zoom")}
          onClick={() => {
            chart.current?.reset();
          }}
          className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 cursor-default items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <RotateCcw aria-hidden size={14} />
        </button>
      </div>
      <p aria-live="off" className="text-muted-foreground h-4 truncate text-xs">
        {readout === null ? (
          t("plots.viewer.hover_hint")
        ) : (
          <>
            <Value>{`${formatValue(readout.x, 5)}${x === "" ? "" : ` ${x}`}`}</Value>
            {" · "}
            <Value>{`${formatValue(readout.y)}${y}`}</Value>
            {readout.row !== undefined && ` · ${t("plots.viewer.row", { row: readout.row })}`}
            {readout.sd !== undefined && ` ± ${formatValue(readout.sd)}`}
            {readout.count !== undefined &&
              ` · ${t("plots.viewer.count", { count: readout.count })}`}
          </>
        )}
      </p>
      <div
        ref={container}
        role="img"
        aria-label={t("plots.viewer.label", { x: xLabel, y: yLabel })}
        aria-describedby={summaryId}
        className="w-full"
      />
      <p id={summaryId} className="sr-only">
        {t("plots.viewer.summary", {
          count: range.count,
          x: xLabel,
          from: formatValue(range.xFrom, 5),
          to: formatValue(range.xTo, 5),
          y: yLabel,
          min: formatValue(range.yMin),
          max: formatValue(range.yMax),
        })}
      </p>
    </div>
  );
}
