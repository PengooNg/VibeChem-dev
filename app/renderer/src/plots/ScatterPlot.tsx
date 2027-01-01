// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/ScatterPlot.tsx — accessible uPlot scatter plot wrapper (UI_GUIDE §0 C15, §2.4):
// predicted vs measured (with 1:1 line) or residuals vs predicted (with y = 0 line), hover readout
// with sample ID and values, zoom reset, "Lock view", sample selection (click, Shift+drag, keyboard)
// and a screen-reader text summary.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Predictions } from "@/api/client";
import { ElementActions } from "@/viewers/ElementActions";
import { ChartReadout } from "./ChartReadout";
import { rebuildChart, registerThemeRedraw } from "./palette";
import { SelectionBar, ViewButtons } from "./PlotButtons";
import type { ReadoutData } from "./readout";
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
  viewKey?: string | undefined;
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
  viewKey,
  selectedIndices = NONE,
  onSelectionChange,
}: ScatterPlotProps) {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<ScatterChart | null>(null);
  const [point, setPoint] = useState<ScatterPoint | null>(null);
  const { locked, toggle, isLocked, saved, record, restore } = useLockView(chart, viewKey);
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
    setPoint(null);
    setLoadFailed(false);
    let cancelled = false;
    let built: ScatterChart | null = null;
    let observer: ResizeObserver | null = null;
    let unregister: (() => void) | null = null;
    void import("./scatterChart")
      .then(({ createScatterChart }) => {
        if (cancelled) return;
        const axes = [kind, xLabel, yLabel, ...series.xRange, ...series.yRange].join("|");
        const last = saved();
        const build = (): ScatterChart =>
          createScatterChart(element, {
            kind,
            series,
            xLabel,
            yLabel,
            width: element.clientWidth,
            height: HEIGHT,
            onReadout: setPoint,
            onArea: (area) => {
              record(axes, area);
            },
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
        restore(last, current.plot, axes, series.xRange[0], series.xRange[1]);
        unregister = registerThemeRedraw(() => {
          current = rebuildChart(current, build);
          built = chart.current = current;
          setPoint(null);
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
  }, [kind, series, xLabel, yLabel, selectable, isLocked, saved, record, restore]);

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

  const pair = (key: "measured" | "predicted") =>
    [t(`plots.validation.${key}_short`), text.level(point?.[key] ?? Number.NaN)] as const;
  const repeat = t("plots.validation.repeat", { repeat: point?.repeat });
  const readout: ReadoutData | null =
    point === null
      ? null
      : {
          name: series.hasRepeats ? `${point.sampleId} (${repeat})` : point.sampleId,
          values:
            kind === "pred_vs_meas"
              ? [pair("measured"), pair("predicted")]
              : [
                  pair("predicted"),
                  [t("plots.validation.residual_short"), text.residual(point.residual)],
                ],
        };

  return (
    <div data-element-key={viewKey} className="flex min-w-0 flex-col gap-1" data-scatter={kind}>
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <ChartReadout readout={readout} hint={t("plots.viewer.hover_hint")} />
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <ViewButtons locked={locked} onLock={toggle} onReset={() => chart.current?.reset()} />
          <ElementActions targetRef={container} elementKey={viewKey} title={title} />
        </div>
      </div>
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
        <SelectionBar
          count={selectedIndices.length}
          onClear={() => {
            onSelectionChange([]);
          }}
          hint={t("plots.view.click_hint")}
        />
      )}
      <p id={summaryId} className="sr-only">
        {summary}
      </p>
    </div>
  );
}
