// SPDX-License-Identifier: GPL-3.0-or-later
// Accessible, resizing React wrapper for the shared exploration uPlot renderer: read-out, legend, the
// view buttons and, under long axes, the range slider.
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";
import { ElementActions } from "@/viewers/ElementActions";

import { ChartReadout } from "./ChartReadout";
import type { PlotArea } from "./chartView";
import type { ExplorationChart as ChartHandle, ExplorationChartSpec } from "./explorationCharts";
import { colourCount, legendFont } from "./figureStyle";
import { paletteColour, rebuildChart, registerThemeRedraw, scaleColour } from "./palette";
import { type ColourKind, usePalette } from "./PaletteSelect";
import { SelectionBar, ViewButtons } from "./PlotButtons";
import { PlotRangeSlider } from "./PlotRangeSlider";
import type { ReadoutData } from "./readout";
import { usePlotSelection } from "./selectedRows";
import { formatValue } from "./units";
import { useLockView } from "./useLockView";

/** A shorter axis is seen at a glance: its slider would only take space. */
const LONG_AXIS_POINTS = 20;
const LONG_AXIS_GROUPS = 8;

/** The line a range slider shows in small, when the plot has a long enough axis for one. */
function sliderOverview(spec: ExplorationChartSpec) {
  if (spec.points !== undefined && spec.kind !== "line") return undefined;
  if (spec.kind === "roc_curve") return undefined; // read as a whole, from 0 to 1
  const line = spec.lines?.[0] ?? spec;
  if (spec.categories !== undefined) {
    return spec.categories.length > LONG_AXIS_GROUPS ? line : undefined;
  }
  return spec.histogram !== undefined || line.x.length > LONG_AXIS_POINTS ? line : undefined;
}

/** Two specs with the same axes: a new chart for the second one keeps the zoom of the first. */
const axesOf = (spec: ExplorationChartSpec): string =>
  [spec.kind, spec.xLabel, spec.yLabel, ...spec.xRange, ...spec.yRange].join("|");

/** What the colours of a chart stand for; `undefined` when it has only one. */
function colourKind({
  colour,
  lines = [],
  boxes = [],
  bars = [],
  style,
}: ExplorationChartSpec): ColourKind | undefined {
  if (colour !== undefined) return colour.kind === "category" ? "categorical" : "continuous";
  const groups = style?.colourGroups === true ? Math.max(boxes.length, bars.length) : 0;
  return groups > 1 || new Set(lines.map((line) => line.colour)).size > 1
    ? "categorical"
    : undefined;
}

/** The scale of a variable that is a number, from its lowest to its highest value. */
function ScaleLegend({ spec }: { spec: ExplorationChartSpec }) {
  const { min = 0, max = 1, name = "" } = spec.colour ?? {};
  const palette = spec.style?.palette ?? "viridis";
  const ramp = Array.from({ length: 10 }, (_, i) => scaleColour(palette, i / 9, 0, 1)).join(", ");
  const text = (value: number) => formatValue(value).replaceAll("-", "−");
  return (
    <div
      data-colour-scale
      className="text-muted-foreground flex min-w-0 items-center gap-2 text-xs"
    >
      {name !== "" && <span className="truncate">{name}</span>}
      <span className="tabular-nums">{text(min)}</span>
      <span
        aria-hidden
        className="h-2 max-w-48 min-w-12 flex-1 rounded-sm"
        style={{ background: `linear-gradient(to right, ${ramp})` }}
      />
      <span className="tabular-nums">{text(max)}</span>
    </div>
  );
}

function Legend({ spec }: { spec: ExplorationChartSpec }) {
  const { legend = [], style = {} } = spec;
  const { palette = "okabe_ito", legendPosition: position = "top" } = style;
  if (position === "none") return null;
  if (spec.colour?.kind === "continuous") return <ScaleLegend spec={spec} />;
  if (legend.length < 2) return null;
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

export function ExplorationChart({
  spec: given,
  viewKey,
  options,
}: {
  spec: ExplorationChartSpec;
  viewKey?: string | undefined;
  /** What the plot shows; the palette comes after it. */
  options?: ReactNode;
}) {
  const { t } = useTranslation();
  const figure = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const kind = colourKind(given);
  const { palette, select } = usePalette(viewKey, kind, given.style?.palette);
  const spec = useMemo(
    () =>
      kind === undefined || palette === given.style?.palette
        ? given
        : { ...given, style: { ...given.style, palette } },
    [given, kind, palette],
  );
  const chart = useRef<ChartHandle | null>(null);
  const [readout, setReadout] = useState<ReadoutData | null>(null);
  const [area, setArea] = useState<PlotArea | null>(null);
  const [failed, setFailed] = useState(false);
  const { locked, toggle, isLocked, saved, record, restore } = useLockView(chart, viewKey);
  const summaryId = useId();
  const down = useRef<{ x: number; y: number } | null>(null);

  const selection = usePlotSelection();
  const selectable =
    selection !== null && spec.points?.some((point) => Number.isInteger(point.row)) === true;
  // The chart gets the selection without being built again.
  const latest = useRef(selection);
  const toggleRow = (row: number) => {
    const active = latest.current;
    if (active === null) return;
    const rows = active.rows;
    active.select(
      rows.includes(row)
        ? rows.filter((other) => other !== row)
        : [...rows, row].sort((a, b) => a - b),
    );
  };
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
        const last = saved();
        const build = (): ChartHandle =>
          createExplorationChart(
            element,
            spec,
            { width: element.clientWidth, height: element.clientHeight },
            setReadout,
            {
              locked: isLocked(),
              onArea: (next) => {
                setArea(next);
                record(axesOf(spec), next);
              },
              selected: latest.current?.rows ?? [],
              onBrush: selectable
                ? (rows) => {
                    const current = latest.current?.rows ?? [];
                    latest.current?.select(
                      [...new Set([...current, ...rows])].sort((a, b) => a - b),
                    );
                  }
                : undefined,
            },
          );
        let current = build();
        built = chart.current = current;
        restore(last, current.plot, axesOf(spec), spec.xRange[0], spec.xRange[1]);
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
      built?.destroy();
    };
  }, [spec, selectable, isLocked, saved, record, restore]);

  const overview = sliderOverview(spec);
  const legendPosition = spec.style?.legendPosition ?? "top";
  const points =
    spec.lines?.reduce((sum, line) => sum + line.x.length, 0) ??
    spec.points?.length ??
    spec.x.length;

  return (
    <div ref={figure} data-element-key={viewKey} className="flex min-w-0 flex-col gap-1">
      {(options !== undefined || select !== null) && (
        <div data-copy-skip className="mb-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          {options}
          {select}
        </div>
      )}
      <div data-copy-skip className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <ChartReadout
            readout={readout}
            values={spec.readouts[0]?.values.length}
            hint={t("plots.viewer.hover_hint")}
          />
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <ViewButtons
            locked={locked}
            onLock={toggle}
            onFitHeight={() => chart.current?.fitHeight()}
            onReset={() => chart.current?.reset()}
          />
          <ElementActions targetRef={figure} elementKey={viewKey} title={spec.title} />
        </div>
      </div>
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
              tabIndex={0}
              aria-label={spec.title}
              aria-describedby={summaryId}
              data-plot-kind={spec.kind}
              data-x-label={spec.xLabel}
              data-y-label={spec.yLabel}
              data-point-count={points}
              className="bg-surface focus-visible:outline-focus h-[clamp(16rem,32vh,26rem)] w-full min-w-0 overflow-hidden rounded-md border focus-visible:outline-2 focus-visible:outline-offset-2"
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                down.current = { x: event.clientX, y: event.clientY };
              }}
              onClick={(event) => {
                if (!selectable || event.button !== 0) return;
                const start = down.current;
                down.current = null;
                if (
                  start !== null &&
                  Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4
                ) {
                  return;
                }
                const rect = event.currentTarget.getBoundingClientRect();
                const row = chart.current?.rowAt({
                  x: event.clientX - rect.left,
                  y: event.clientY - rect.top,
                });
                if (row !== null && row !== undefined) toggleRow(row);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && selection !== null) {
                  event.stopPropagation();
                  selection.select([]);
                }
              }}
            />
            {overview !== undefined && (
              <div data-copy-skip>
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
              </div>
            )}
          </div>
          {(legendPosition === "right" || legendPosition === "inside") && <Legend spec={spec} />}
        </div>
      )}
      {legendPosition === "bottom" && <Legend spec={spec} />}
      {selectable && (
        <div data-copy-skip>
          <SelectionBar
            count={selection.rows.length}
            onClear={() => {
              selection.select([]);
            }}
            hint={t("plots.view.brush_hint", { defaultValue: "Shift+drag on the plot to select." })}
          />
        </div>
      )}
      <p id={summaryId} className="sr-only">
        {spec.summary}
      </p>
    </div>
  );
}
