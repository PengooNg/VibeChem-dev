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
  rows?: string;
  onRowsChange?: (rows: string) => void;
  colorBy?: string;
  onColorByChange?: (column: string) => void;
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
  rows = "",
  onRowsChange,
  colorBy = "",
  onColorByChange,
}: SpectraViewerProps) {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<SpectraChart | null>(null);
  const [readout, setReadout] = useState<Readout | null>(null);
  const [inverted, setInverted] = useState(xUnit === "cm-1");
  const [showPeaks, setShowPeaks] = useState(false);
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
      inverted,
      showPeaks,
      peakLabel: t("plots.viewer.peak"),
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
  }, [preview, overlay, xLabel, yLabel, theme, inverted, showPeaks, t]);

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
        <div className="flex items-center gap-2">
          {onModeChange === undefined ? (
            <span />
          ) : (
            <div
              role="group"
              aria-label={t("plots.viewer.mode")}
              className="flex rounded-md border"
            >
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
          {xUnit === "cm-1" && (
            <button
              type="button"
              aria-pressed={inverted}
              onClick={() => setInverted((value) => !value)}
              className="border-border bg-surface hover:bg-surface-2 focus-visible:outline-focus h-8 rounded-md border px-2 text-xs focus-visible:outline-2"
            >
              {t("plots.viewer.invert_x")}
            </button>
          )}
          <button
            type="button"
            aria-label={t("plots.viewer.reset_zoom")}
            title={t("plots.viewer.reset_zoom")}
            onClick={() => {
              chart.current?.reset(inverted);
            }}
            className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 cursor-default items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <RotateCcw aria-hidden size={14} />
          </button>
        </div>
        {onRowsChange !== undefined && (
          <label className="flex items-center gap-2 text-xs">
            <span>{t("plots.viewer.rows")}</span>
            <input
              value={rows}
              onChange={(event) => onRowsChange(event.target.value)}
              placeholder={t("plots.viewer.rows_hint")}
              className="border-border bg-surface h-8 w-32 rounded-md border px-2"
            />
          </label>
        )}
      </div>
      {onColorByChange !== undefined && (
        <label className="flex items-center gap-2 text-xs">
          <span>{t("plots.viewer.color_by")}</span>
          <input
            value={colorBy}
            onChange={(event) => onColorByChange(event.target.value)}
            className="border-border bg-surface h-8 w-32 rounded-md border px-2"
          />
        </label>
      )}
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={showPeaks}
          onChange={(event) => setShowPeaks(event.target.checked)}
        />
        <span>{t("plots.viewer.show_peaks")}</span>
      </label>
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
        tabIndex={0}
        aria-label={t("plots.viewer.label", { x: xLabel, y: yLabel })}
        aria-describedby={summaryId}
        className="w-full"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "+" || event.key === "=") {
            event.preventDefault();
            chart.current?.zoom(0.8);
          } else if (event.key === "-" || event.key === "_") {
            event.preventDefault();
            chart.current?.zoom(1.25);
          } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            chart.current?.moveReadout(event.key === "ArrowLeft" ? -20 : 20);
          } else if (event.key === "Home" || event.key === "0") {
            event.preventDefault();
            chart.current?.reset(inverted);
          }
        }}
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
