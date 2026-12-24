// SPDX-License-Identifier: GPL-3.0-or-later
// Accessible, resizing React wrapper for the shared exploration uPlot renderer: read-out, legend, the
// view buttons and, under long axes, the range slider.
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import { applyView, type ChartView, type PlotArea, readView } from "./chartView";
import type { ExplorationChart as ChartHandle, ExplorationChartSpec } from "./explorationCharts";
import { colourCount, legendFont } from "./figureStyle";
import { paletteColour, rebuildChart, registerThemeRedraw } from "./palette";
import { FitHeightButton, LockViewButton, ResetZoomButton } from "./PlotButtons";
import { PlotRangeSlider } from "./PlotRangeSlider";
import { usePlotSelection } from "./selectedRows";
import { formatValue } from "./units";
import { useLockView } from "./useLockView";

/** A shorter axis is seen at a glance: its slider would only take space. */
const LONG_AXIS_POINTS = 20;
const LONG_AXIS_GROUPS = 8;

/** The line a range slider shows in small, when the plot has a long enough axis for one. */
function sliderOverview(spec: ExplorationChartSpec) {
  if (spec.points !== undefined && spec.kind !== "line") return undefined;
  const line = spec.lines?.[0] ?? spec;
  if (spec.categories !== undefined) {
    return spec.categories.length > LONG_AXIS_GROUPS ? line : undefined;
  }
  return spec.histogram !== undefined || line.x.length > LONG_AXIS_POINTS ? line : undefined;
}

/** Two specs with the same axes: a new chart for the second one keeps the zoom of the first. */
const axesOf = (spec: ExplorationChartSpec): string =>
  [spec.kind, spec.xLabel, spec.yLabel, ...spec.xRange, ...spec.yRange].join("|");

function Legend({ spec }: { spec: ExplorationChartSpec }) {
  const { legend = [], style = {} } = spec;
  const { palette = "okabe_ito", legendPosition: position = "top" } = style;
  if (legend.length < 2 || position === "none") return null;
  const count = colourCount(spec);
  return (
    <ul
      data-legend={position}
      style={legendFont(style)}
      className={cn(
        "flex min-w-0 gap-x-3 gap-y-1 text-xs",
        position === "right" &&
          "max-h-[clamp(16rem,32vh,26rem)] max-w-[35%] flex-col overflow-auto",
        // The plot under it keeps the pointer.
        position === "inside" &&
          "bg-surface/80 pointer-events-none absolute top-2 right-2 max-h-[60%] max-w-[40%] flex-col overflow-hidden rounded-md border p-1.5",
        (position === "top" || position === "bottom") && "flex-wrap items-center",
      )}
    >
      {legend.map((label, index) => (
        <li key={index} className="flex min-w-0 items-center gap-1">
          <span
            aria-hidden
            className="size-3 shrink-0 rounded-sm border"
            style={{ backgroundColor: paletteColour(palette, index, count) }}
          />
          <span className="text-muted-foreground truncate">{label}</span>
        </li>
      ))}
    </ul>
  );
}

export function ExplorationChart({ spec }: { spec: ExplorationChartSpec }) {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<ChartHandle | null>(null);
  const before = useRef<{ axes: string; view: ChartView } | null>(null);
  const [readout, setReadout] = useState<string | null>(null);
  const [area, setArea] = useState<PlotArea | null>(null);
  const [failed, setFailed] = useState(false);
  const { locked, toggle, isLocked } = useLockView(chart);
  const summaryId = useId();

  const selection = usePlotSelection();
  const selectable =
    selection !== null && spec.points?.some((point) => Number.isInteger(point.row)) === true;
  // The chart gets the selection without being built again.
  const latest = useRef(selection);
  useEffect(() => {
    latest.current = selection;
    chart.current?.setSelected(selection?.rows ?? []);
  }, [selection]);

  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    let cancelled = false;
    let observer: ResizeObserver | null = null;
    let built: ChartHandle | null = null;
    let unregister: (() => void) | null = null;
    setReadout(null);
    setFailed(false);
    void import("./explorationCharts")
      .then(({ createExplorationChart }) => {
        if (cancelled) return;
        const build = (): ChartHandle =>
          createExplorationChart(
            element,
            spec,
            { width: element.clientWidth, height: element.clientHeight },
            setReadout,
            {
              locked: isLocked(),
              onArea: setArea,
              selected: latest.current?.rows ?? [],
              onBrush: selectable
                ? (rows) => {
                    latest.current?.select(rows);
                  }
                : undefined,
            },
          );
        let current = build();
        built = chart.current = current;
        const last = before.current;
        const reaches =
          last !== null && last.view.x[0] < spec.xRange[1] && last.view.x[1] > spec.xRange[0];
        if (last !== null && (last.axes === axesOf(spec) || (isLocked() && reaches))) {
          applyView(current.plot, last.view);
        }
        unregister = registerThemeRedraw(() => {
          current = rebuildChart(current, build);
          built = chart.current = current;
          setReadout(null);
        });
        observer = new ResizeObserver(() => {
          if (element.clientWidth > 0 && element.clientHeight > 0) {
            built?.plot.setSize({ width: element.clientWidth, height: element.clientHeight });
          }
        });
        observer.observe(element);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      unregister?.();
      observer?.disconnect();
      chart.current = null;
      const view = built === null ? null : readView(built.plot);
      if (view !== null) before.current = { axes: axesOf(spec), view };
      built?.destroy();
    };
  }, [spec, selectable, isLocked]);

  const overview = sliderOverview(spec);
  const legendPosition = spec.style?.legendPosition ?? "top";
  const points =
    spec.lines?.reduce((sum, line) => sum + line.x.length, 0) ??
    spec.points?.length ??
    spec.x.length;

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <LockViewButton locked={locked} onToggle={toggle} />
        <FitHeightButton locked={locked} onClick={() => chart.current?.fitHeight()} />
        <ResetZoomButton locked={locked} onClick={() => chart.current?.reset()} />
      </div>
      {/* Two lines are always kept, and the text never widens the panel: the plot must not move. */}
      <p
        aria-live="polite"
        className="text-muted-foreground line-clamp-2 min-h-[2lh] w-0 min-w-full font-mono text-xs break-words tabular-nums"
      >
        {readout ?? t("plots.exploration.hover_hint")}
      </p>
      {legendPosition === "top" && <Legend spec={spec} />}
      {failed ? (
        <p role="alert" className="text-state-error text-xs">
          {t("plots.exploration.failed")}
        </p>
      ) : (
        <div className="relative flex min-w-0 gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div
              ref={container}
              role="img"
              aria-label={spec.title}
              aria-describedby={summaryId}
              data-plot-kind={spec.kind}
              data-x-label={spec.xLabel}
              data-y-label={spec.yLabel}
              data-point-count={points}
              className="bg-surface h-[clamp(16rem,32vh,26rem)] w-full min-w-0 overflow-hidden rounded-md border"
            />
            {overview !== undefined && (
              <PlotRangeSlider
                min={spec.xRange[0]}
                max={spec.xRange[1]}
                value={area === null ? spec.xRange : [area.min, area.max]}
                onChange={([from, to]) => chart.current?.setRange(from, to)}
                label={spec.xLabel}
                valueText={(value) =>
                  spec.categories === undefined
                    ? formatValue(value).replaceAll("-", "−")
                    : (spec.categories[
                        Math.min(Math.max(Math.round(value), 0), spec.categories.length - 1)
                      ] ?? "")
                }
                inverted={spec.xDirection === -1}
                disabled={locked}
                overview={overview}
                {...(area === null ? {} : { area })}
              />
            )}
          </div>
          {(legendPosition === "right" || legendPosition === "inside") && <Legend spec={spec} />}
        </div>
      )}
      {legendPosition === "bottom" && <Legend spec={spec} />}
      {selectable && (
        <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
          <span className="font-mono tabular-nums">
            {t("plots.viewer.selected_count", { count: selection.rows.length })}
          </span>
          <Button
            className="px-2 text-xs"
            disabled={selection.rows.length === 0}
            onClick={() => {
              selection.select([]);
            }}
          >
            {t("plots.viewer.clear_selection")}
          </Button>
          {t("plots.view.brush_hint", { defaultValue: "Shift+drag on the plot to select." })}
        </div>
      )}
      <p id={summaryId} className="sr-only">
        {spec.summary}
      </p>
    </div>
  );
}
