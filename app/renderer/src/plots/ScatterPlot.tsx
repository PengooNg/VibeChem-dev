// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/ScatterPlot.tsx — accessible uPlot scatter plot wrapper (UI_GUIDE §0 C15, §2.4):
// predicted vs measured (with 1:1 line) or residuals vs predicted (with y = 0 line), hover readout
// with sample ID and values, zoom reset, and a screen-reader text summary.
import { RotateCcw } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Predictions } from "@/api/client";

import { rebuildChart, registerThemeRedraw } from "./palette";
import type { ScatterChart } from "./scatterChart";
import { buildScatterSeries, type ScatterKind, type ScatterPoint } from "./scatterData";
import { formatValue } from "./units";

const HEIGHT = 210;

interface ScatterPlotProps {
  kind: ScatterKind;
  sampleIds: readonly string[];
  repeats: readonly number[];
  column: Predictions["columns"][number];
  yUnit?: string | null;
}

function fmt(value: number, unit: string): string {
  const number = formatValue(value, 4).replaceAll("-", "−");
  return unit === "" ? number : `${number}\u2009${unit}`;
}

export function ScatterPlot({ kind, sampleIds, repeats, column, yUnit }: ScatterPlotProps) {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<ScatterChart | null>(null);
  const [readout, setReadout] = useState<ScatterPoint | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const summaryId = useId();
  const unit = yUnit ?? "";

  const series = useMemo(
    () => buildScatterSeries(kind, sampleIds, repeats, column),
    [kind, sampleIds, repeats, column],
  );

  const unitSuffix = unit === "" ? "" : ` (${unit})`;
  const xLabel =
    kind === "pred_vs_meas"
      ? `${t("plots.validation.measured")}${unitSuffix}`
      : `${t("plots.validation.predicted")}${unitSuffix}`;
  const yLabel =
    kind === "pred_vs_meas"
      ? `${t("plots.validation.predicted")}${unitSuffix}`
      : `${t("plots.validation.residual")}${unitSuffix}`;

  useEffect(() => {
    const element = container.current;
    if (element === null || series.points.length === 0) return;
    setReadout(null);
    setLoadFailed(false);
    let cancelled = false;
    let built: ScatterChart | null = null;
    let observer: ResizeObserver | null = null;
    let unregister: (() => void) | null = null;
    void import("./scatterChart")
      .then(({ createScatterChart }) => {
        if (cancelled) return;
        const build = (): ScatterChart =>
          createScatterChart(element, {
            kind,
            series,
            xLabel,
            yLabel,
            width: element.clientWidth,
            height: HEIGHT,
            onReadout: setReadout,
          });
        let current = build();
        built = chart.current = current;
        unregister = registerThemeRedraw(() => {
          current = rebuildChart(current, build);
          built = chart.current = current;
          setReadout(null);
        });
        observer = new ResizeObserver(() => {
          if (element.clientWidth > 0) {
            built?.plot.setSize({ width: element.clientWidth, height: HEIGHT });
          }
        });
        observer.observe(element);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
      unregister?.();
      observer?.disconnect();
      chart.current = null;
      built?.destroy();
    };
  }, [kind, series, xLabel, yLabel]);

  if (loadFailed) {
    return (
      <p role="alert" className="text-state-error text-xs">
        {t("plots.validation.failed")}
      </p>
    );
  }
  if (series.points.length === 0) {
    return <p className="text-muted-foreground text-xs">{t("plots.validation.empty")}</p>;
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of series.points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const title =
    kind === "pred_vs_meas"
      ? t("plots.validation.pred_vs_meas_label", { column: column.name })
      : t("plots.validation.residuals_label", { column: column.name });
  const summary =
    kind === "pred_vs_meas"
      ? t("plots.validation.pred_vs_meas_summary", {
          count: series.points.length,
          column: column.name,
          xMin: fmt(minX, unit),
          xMax: fmt(maxX, unit),
          yMin: fmt(minY, unit),
          yMax: fmt(maxY, unit),
        })
      : t("plots.validation.residuals_summary", {
          count: series.points.length,
          column: column.name,
          xMin: fmt(minX, unit),
          xMax: fmt(maxX, unit),
          yMin: fmt(minY, unit),
          yMax: fmt(maxY, unit),
        });

  return (
    <div className="bg-surface flex flex-col gap-1.5 rounded-lg border p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-foreground truncate text-xs font-medium">
          {kind === "pred_vs_meas"
            ? t("plots.validation.pred_vs_meas")
            : t("plots.validation.residuals")}
        </span>
        <button
          type="button"
          aria-label={t("plots.viewer.reset_zoom")}
          title={t("plots.viewer.reset_zoom")}
          onClick={() => {
            chart.current?.reset();
          }}
          className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 shrink-0 cursor-default items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <RotateCcw aria-hidden size={14} />
        </button>
      </div>
      <p
        aria-live="off"
        data-scatter-readout={kind}
        className="text-muted-foreground min-h-4 text-xs leading-snug break-words"
      >
        {readout === null ? (
          t("plots.validation.hover_hint")
        ) : (
          <>
            <span className="text-foreground font-mono font-medium tabular-nums">
              {readout.sampleId}
            </span>
            {series.hasRepeats && ` (${t("plots.validation.repeat", { repeat: readout.repeat })})`}
            {" · "}
            {kind === "pred_vs_meas" ? (
              <>
                {t("plots.validation.measured_short")}{" "}
                <span className="text-foreground font-mono tabular-nums">
                  {fmt(readout.measured, unit)}
                </span>
                {" · "}
                {t("plots.validation.predicted_short")}{" "}
                <span className="text-foreground font-mono tabular-nums">
                  {fmt(readout.predicted, unit)}
                </span>
              </>
            ) : (
              <>
                {t("plots.validation.predicted_short")}{" "}
                <span className="text-foreground font-mono tabular-nums">
                  {fmt(readout.predicted, unit)}
                </span>
                {" · "}
                {t("plots.validation.residual_short")}{" "}
                <span className="text-foreground font-mono tabular-nums">
                  {fmt(readout.residual, unit)}
                </span>
              </>
            )}
          </>
        )}
      </p>
      <div
        ref={container}
        role="img"
        aria-label={title}
        aria-describedby={summaryId}
        className="w-full"
      />
      <p id={summaryId} className="sr-only">
        {summary}
      </p>
    </div>
  );
}
