// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/ScatterPlot.tsx — accessible uPlot scatter plot wrapper (UI_GUIDE §0 C15, §2.4):
// predicted vs measured (with 1:1 line) or residuals vs predicted (with y = 0 line), hover readout
// with sample ID and values, zoom reset, "Lock view", sample selection (click, Shift+drag, keyboard)
// and a screen-reader text summary.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Predictions } from "@/api/client";
import { Button } from "@/ui/Button";

import { rebuildChart, registerThemeRedraw } from "./palette";
import { LockViewButton, ResetZoomButton } from "./PlotButtons";
import type { ScatterChart } from "./scatterChart";
import { buildScatterSeries, type ScatterKind, type ScatterPoint } from "./scatterData";
import { columnFormatter } from "./units";
import { useLockView } from "./useLockView";

const HEIGHT = 210;
const NONE: readonly number[] = [];

interface ScatterPlotProps {
  kind: ScatterKind;
  sampleIds: readonly string[];
  repeats: readonly number[];
  column: Predictions["columns"][number];
  yUnit?: string | null;
  /** Selected samples as positions in `sampleIds`. */
  selectedIndices?: readonly number[] | undefined;
  /** Without it samples cannot be selected. */
  onSelectionChange?: ((indices: number[]) => void) | undefined;
}

export function ScatterPlot({
  kind,
  sampleIds,
  repeats,
  column,
  yUnit,
  selectedIndices = NONE,
  onSelectionChange,
}: ScatterPlotProps) {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<ScatterChart | null>(null);
  const [readout, setReadout] = useState<ScatterPoint | null>(null);
  const { locked, toggle, isLocked, keep, restore } = useLockView(chart);
  const selectable = onSelectionChange !== undefined;
  const [loadFailed, setLoadFailed] = useState(false);
  const summaryId = useId();
  const unit = yUnit ?? "";

  const series = useMemo(
    () => buildScatterSeries(kind, sampleIds, repeats, column),
    [kind, sampleIds, repeats, column],
  );

  // Every value of a quantity is read with the same decimals (U08).
  const text = useMemo(() => {
    const withUnit = (values: ArrayLike<number>) => {
      const number = columnFormatter(values, 4);
      return (value: number): string =>
        `${number(value).replaceAll("-", "−")}${unit === "" ? "" : `\u2009${unit}`}`;
    };
    const level = withUnit([...column.measured, ...column.predicted]);
    return { level, residual: withUnit(column.residual) };
  }, [column, unit]);

  // The chart gets the selection without being built again.
  const latest = useRef({ selectedIndices, onSelectionChange });
  useEffect(() => {
    latest.current = { selectedIndices, onSelectionChange };
  });
  useEffect(() => {
    chart.current?.setSelected(selectedIndices);
  }, [selectedIndices]);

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
            locked: isLocked(),
            selected: latest.current.selectedIndices,
            ...(selectable
              ? {
                  onPick: (indices: number[], how: "toggle" | "add") => {
                    const next = new Set(latest.current.selectedIndices);
                    for (const index of indices) {
                      if (how === "toggle" && next.has(index)) next.delete(index);
                      else next.add(index);
                    }
                    latest.current.onSelectionChange?.([...next].sort((a, b) => a - b));
                  },
                }
              : {}),
          });
        let current = build();
        built = chart.current = current;
        restore(current.plot, series.xRange[0], series.xRange[1]);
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
      if (built !== null) keep(built.plot);
      built?.destroy();
    };
  }, [kind, series, xLabel, yLabel, selectable, isLocked, keep, restore]);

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

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp":
        chart.current?.moveCursor(event.shiftKey ? 10 : 1);
        break;
      case "ArrowLeft":
      case "ArrowDown":
        chart.current?.moveCursor(event.shiftKey ? -10 : -1);
        break;
      case "Enter":
      case " ": {
        const index = chart.current?.cursorIndex();
        if (index === undefined || !selectable) return;
        onSelectionChange(
          selectedIndices.includes(index)
            ? selectedIndices.filter((other) => other !== index)
            : [...selectedIndices, index].sort((a, b) => a - b),
        );
        break;
      }
      case "Escape":
        chart.current?.clearCursor();
        if (selectedIndices.length > 0) onSelectionChange?.([]);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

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
          xMin: text.level(minX),
          xMax: text.level(maxX),
          yMin: text.level(minY),
          yMax: text.level(maxY),
        })
      : t("plots.validation.residuals_summary", {
          count: series.points.length,
          column: column.name,
          xMin: text.level(minX),
          xMax: text.level(maxX),
          yMin: text.residual(minY),
          yMax: text.residual(maxY),
        });

  return (
    <div className="bg-surface flex flex-col gap-1.5 rounded-lg border p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-foreground truncate text-xs font-medium">
          {kind === "pred_vs_meas"
            ? t("plots.validation.pred_vs_meas")
            : t("plots.validation.residuals")}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <LockViewButton locked={locked} onToggle={toggle} />
          <ResetZoomButton locked={locked} onClick={() => chart.current?.reset()} />
        </div>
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
                  {text.level(readout.measured)}
                </span>
                {" · "}
                {t("plots.validation.predicted_short")}{" "}
                <span className="text-foreground font-mono tabular-nums">
                  {text.level(readout.predicted)}
                </span>
              </>
            ) : (
              <>
                {t("plots.validation.predicted_short")}{" "}
                <span className="text-foreground font-mono tabular-nums">
                  {text.level(readout.predicted)}
                </span>
                {" · "}
                {t("plots.validation.residual_short")}{" "}
                <span className="text-foreground font-mono tabular-nums">
                  {text.residual(readout.residual)}
                </span>
              </>
            )}
          </>
        )}
      </p>
      <div
        ref={container}
        role="img"
        tabIndex={0}
        aria-label={title}
        aria-describedby={summaryId}
        onKeyDown={onKeyDown}
        className="focus-visible:outline-focus w-full focus-visible:outline-2 focus-visible:outline-offset-2"
      />
      {selectable && (
        <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
          <span className="font-mono tabular-nums">
            {t("plots.viewer.selected_count", { count: selectedIndices.length })}
          </span>
          <Button
            className="px-2 text-xs"
            disabled={selectedIndices.length === 0}
            onClick={() => {
              onSelectionChange([]);
            }}
          >
            {t("plots.viewer.clear_selection")}
          </Button>
          {t("plots.view.brush_hint", { defaultValue: "Shift+drag on the plot to select." })}
        </div>
      )}
      <p id={summaryId} className="sr-only">
        {summary}
      </p>
    </div>
  );
}
