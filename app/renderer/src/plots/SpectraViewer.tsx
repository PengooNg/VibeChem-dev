// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/SpectraViewer.tsx — spectra viewer (UI_GUIDE.md §2.4): zoom, hover and keyboard
// read-out with the axis unit, the lines / density mode switch, group mean ± SD, peak labels, inverted x,
// line selection linked to rows and colour by variable over `spectraChart.ts` (T6.11b); range slider,
// "Fit height", "Lock view" and Shift+drag selection (Stage 8.1).
import { ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Spectra, SpectraPreview } from "@/api/client";

import type { PlotArea } from "./chartView";
import { categoricalColour, rebuildChart, registerThemeRedraw, viridis } from "./palette";
import { FitHeightButton, LockViewButton, PlotIconButton, ResetZoomButton } from "./PlotButtons";
import { PlotRangeSlider } from "./PlotRangeSlider";
import {
  createSpectraChart,
  type ChartDisplay,
  type GroupBand,
  type Readout,
  type SpectraChart,
} from "./spectraChart";
import {
  colourMap,
  groupMeanSd,
  meanSd,
  overviewLine,
  rowLookup,
  type RowMeta,
} from "./spectraStats";
import {
  axisLabel,
  columnFormatter,
  defaultInvertX,
  formatColumn,
  formatValue,
  previewRange,
  unitSymbol,
} from "./units";
import { useLockView } from "./useLockView";

/** The chart is 15 rem high, so it scales with the root font size (docs/rules/WORKER.md §3). */
const HEIGHT_REM = 15;
/** The engine draws lines up to this many spectra (DATA_MODEL.md §2.8 `max_lines` cap). */
export const MAX_LINES = 2000;
/** Rows listed for selection; a click on the chart reaches every line (R101 b). */
const ROW_LIST_LIMIT = 200;
/** The viridis ramp as a CSS gradient, for the continuous legend bar. */
const RAMP = Array.from({ length: 10 }, (_, i) => viridis(i / 9)).join(", ");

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
  /** What the `view=table` preview says about the rows: sample IDs and variables. */
  meta?: RowMeta | undefined;
  /** The variable that colours the lines and groups the mean ± SD. */
  colourBy?: string | undefined;
  /**
   * Selected 0-based result rows (R101 b), chosen by a click, a Shift+drag box, the keyboard or the row
   * list. Without this prop the viewer keeps the selection itself and only reports it.
   */
  selectedIndices?: readonly number[] | undefined;
  onSelectionChange?: ((indices: number[]) => void) | undefined;
  /** The same two under the names the Spectra tab uses. */
  selectedRows?: readonly number[] | undefined;
  onSelectedRowsChange?: ((rows: number[]) => void) | undefined;
}

function Value({ children }: { children: string }) {
  return <span className="text-foreground font-mono tabular-nums">{children}</span>;
}

function chartHeight(): number {
  const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Math.round(HEIGHT_REM * (Number.isFinite(root) && root > 0 ? root : 16));
}

export function SpectraViewer({
  preview,
  overlay,
  xUnit,
  yLabel,
  yUnit = "",
  onModeChange,
  meta,
  colourBy,
  selectedIndices,
  onSelectionChange,
  selectedRows: rowsProp,
  onSelectedRowsChange,
}: SpectraViewerProps) {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const chart = useRef<SpectraChart | null>(null);
  const [readout, setReadout] = useState<Readout | null>(null);
  const [area, setArea] = useState<PlotArea | null>(null);
  const lock = useLockView(chart);
  const { locked, isLocked, keep, restore } = lock;
  const [ownRows, setOwnRows] = useState<readonly number[]>([]);
  const controlled = selectedIndices ?? rowsProp;
  const selectedRows = controlled ?? ownRows;
  const select = (rows: number[]): void => {
    if (controlled === undefined) setOwnRows(rows);
    onSelectionChange?.(rows);
    onSelectedRowsChange?.(rows);
  };
  // The default follows the axis unit; a choice is kept for the unit it was made for (UI_GUIDE §0 C15).
  const [invertChoice, setInvertChoice] = useState<{ unit: string; on: boolean } | undefined>(
    undefined,
  );
  const invertX = invertChoice?.unit === xUnit ? invertChoice.on : defaultInvertX(xUnit);
  const [showMeanSd, setShowMeanSd] = useState(false);
  const [showPeaks, setShowPeaks] = useState(false);
  const xLabel = axisLabel(xUnit, t, invertX);
  const x = unitSymbol(xUnit);

  // The result rows of the drawn spectra, and what the table preview knows about them.
  const lineRows = useMemo(
    () => (preview.mode === "lines" ? (preview.rows ?? preview.y.map((_, i) => i)) : []),
    [preview],
  );
  const lookup = useMemo(() => (meta === undefined ? undefined : rowLookup(meta)), [meta]);
  const column = useMemo(
    () => meta?.variables.find((variable) => variable.name === colourBy),
    [meta, colourBy],
  );
  const colours = useMemo(() => (column === undefined ? undefined : colourMap(column)), [column]);
  const lineColours = useMemo(() => {
    if (colours === undefined || lookup === undefined || preview.mode !== "lines") return undefined;
    return lineRows.map((row) => colours.colours[lookup.get(row) ?? -1]);
  }, [colours, lookup, lineRows, preview]);
  const groups = useMemo<GroupBand[] | undefined>(() => {
    if (!showMeanSd || preview.mode !== "lines") return undefined;
    if (column?.kind === "categorical" && lookup !== undefined) {
      const keys = lineRows.map((row) => {
        const value = column.values[lookup.get(row) ?? -1];
        return value === undefined ? undefined : String(value);
      });
      return groupMeanSd(preview.y, keys).map((group, index) => ({
        mean: group.mean,
        sd: group.sd,
        colour: categoricalColour(index),
      }));
    }
    const all = meanSd(preview.y);
    return [{ mean: all.mean, sd: all.sd }];
  }, [showMeanSd, preview, column, lookup, lineRows]);
  const display = useMemo<ChartDisplay>(
    () => ({ lineColours, selectedRows, groups, peakLabels: showPeaks }),
    [lineColours, selectedRows, groups, showPeaks],
  );

  // The chart keeps its paths while the display changes; a rebuild would drop the zoom.
  const displayRef = useRef(display);
  useEffect(() => {
    displayRef.current = display;
    chart.current?.setDisplay(display);
  }, [display]);

  // The selection changes on a chart click and on a key press, so the chart gets a stable callback.
  const latest = useRef({ selectedRows, select });
  useEffect(() => {
    latest.current = { selectedRows, select };
  });
  const toggleRow = useCallback((row: number): void => {
    const current = latest.current;
    current.select(
      current.selectedRows.includes(row)
        ? current.selectedRows.filter((other) => other !== row)
        : [...current.selectedRows, row].sort((a, b) => a - b),
    );
  }, []);
  const addRows = useCallback((rows: number[]): void => {
    const current = latest.current;
    current.select([...new Set([...current.selectedRows, ...rows])].sort((a, b) => a - b));
  }, []);

  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    const build = (): SpectraChart => {
      const next = createSpectraChart(element, {
        preview,
        overlay,
        xLabel,
        yLabel,
        width: element.clientWidth,
        height: chartHeight(),
        invertX,
        onReadout: setReadout,
        onSelectRow: toggleRow,
        onBrushRows: addRows,
        onArea: setArea,
        locked: isLocked(),
        formatPeak: (value) => `${formatValue(value, 5)}${x === "" ? "" : ` ${x}`}`,
      });
      next.setDisplay(displayRef.current);
      return next;
    };
    let built = build();
    chart.current = built;
    restore(built.plot, preview.x[0] ?? 0, preview.x[preview.x.length - 1] ?? 0);
    // uPlot paints on a canvas: redraw with the new token colours when the theme changes (§2.4).
    const unregister = registerThemeRedraw(() => {
      built = rebuildChart(built, build);
      chart.current = built;
    });
    // Follow the panel width.
    const observer = new ResizeObserver(() => {
      built.plot.setSize({ width: element.clientWidth, height: chartHeight() });
    });
    observer.observe(element);
    return () => {
      unregister();
      observer.disconnect();
      chart.current = null;
      keep(built.plot);
      built.destroy();
    };
  }, [preview, overlay, xLabel, yLabel, invertX, toggleRow, addRows, x, isLocked, keep, restore]);

  // A selected row stays in view when the chart, not the list, made the selection.
  useEffect(() => {
    list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selectedRows]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    // An IME composition (JA input) and an editable field never trigger a shortcut (UI_GUIDE §0 C12).
    if (event.nativeEvent.isComposing) return;
    const target = event.target as HTMLElement;
    if (
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable
    ) {
      return;
    }
    const step = event.shiftKey ? 10 : 1;
    switch (event.key) {
      case "ArrowLeft":
        chart.current?.moveCursor(-step);
        break;
      case "ArrowRight":
        chart.current?.moveCursor(step);
        break;
      case "ArrowUp":
        chart.current?.moveCursor(0, -1);
        break;
      case "ArrowDown":
        chart.current?.moveCursor(0, 1);
        break;
      case "+":
      case "=":
        chart.current?.zoomBy(0.7);
        break;
      case "-":
      case "_":
        chart.current?.zoomBy(1.4);
        break;
      case "0":
      case "r":
      case "f":
      case "Home":
        chart.current?.reset();
        break;
      case "Enter":
      case " ": {
        const row = chart.current?.cursorRow();
        if (row !== undefined) toggleRow(row);
        break;
      }
      case "Escape":
        chart.current?.clearCursor();
        select([]);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const summaryId = useId();
  // Both walk through every value of the preview: not again on each move of the pointer.
  const { range, xText, yText, overview } = useMemo(() => {
    const values = previewRange(preview);
    return {
      range: values,
      xText: columnFormatter(preview.x, 5),
      yText: columnFormatter([values.yMin, values.yMax], 4, false),
      overview: {
        x: preview.x,
        y: preview.mode === "density" ? preview.mean : overviewLine(preview.y),
      },
    };
  }, [preview]);
  const y = yUnit === "" ? "" : ` ${yUnit}`;
  const modes: ViewerMode[] = ["lines", "density"];
  // Lines cannot show more than the engine's cap: the switch stays on density then.
  const linesPossible = preview.mode === "lines" || preview.nSpectra <= MAX_LINES;
  // The engine answers lines for a single spectrum, so density would show the same picture (R101 e).
  const densityPossible = !(preview.mode === "lines" && preview.y.length <= 1);
  const listedRows = (preview.mode === "lines" ? lineRows : (meta?.rows ?? [])).filter(
    (row) => row >= 0,
  );
  const selectedSet = useMemo(() => new Set(selectedRows), [selectedRows]);
  const shownRows = listedRows.slice(0, ROW_LIST_LIMIT);
  const toggleClass = (on: boolean): string =>
    `focus-visible:outline-focus h-8 min-w-8 cursor-default rounded-md border px-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-40 ${
      on ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:text-foreground"
    }`;

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {onModeChange === undefined ? (
          <span />
        ) : (
          <div role="group" aria-label={t("plots.viewer.mode")} className="flex rounded-md border">
            {modes.map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={preview.mode === mode}
                disabled={mode === "lines" ? !linesPossible : !densityPossible}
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
          aria-pressed={showMeanSd}
          disabled={preview.mode === "density"}
          onClick={() => {
            setShowMeanSd((on) => !on);
          }}
          className={toggleClass(showMeanSd)}
        >
          {t("plots.viewer.mean_sd")}
        </button>
        <button
          type="button"
          aria-pressed={showPeaks}
          onClick={() => {
            setShowPeaks((on) => !on);
          }}
          className={toggleClass(showPeaks)}
        >
          {t("plots.viewer.peak_labels")}
        </button>
        <button
          type="button"
          aria-pressed={invertX}
          onClick={() => {
            setInvertChoice({ unit: xUnit, on: !invertX });
          }}
          className={toggleClass(invertX)}
        >
          {t("plots.viewer.invert_x")}
        </button>
        <LockViewButton locked={locked} onToggle={lock.toggle} />
        <FitHeightButton locked={locked} onClick={() => chart.current?.fitHeight()} />
        <PlotIconButton
          label={t("plots.viewer.zoom_in")}
          disabled={locked}
          onClick={() => chart.current?.zoomBy(0.7)}
        >
          <ZoomIn aria-hidden size={16} />
        </PlotIconButton>
        <PlotIconButton
          label={t("plots.viewer.zoom_out")}
          disabled={locked}
          onClick={() => chart.current?.zoomBy(1.4)}
        >
          <ZoomOut aria-hidden size={16} />
        </PlotIconButton>
        <ResetZoomButton locked={locked} onClick={() => chart.current?.reset()} />
      </div>
      <p aria-live="polite" className="text-muted-foreground h-4 truncate text-xs">
        {readout === null ? (
          t("plots.viewer.hover_hint")
        ) : (
          <>
            <Value>{`${xText(readout.x)}${x === "" ? "" : ` ${x}`}`}</Value>
            {" · "}
            <Value>{`${yText(readout.y)}${y}`}</Value>
            {readout.row !== undefined && ` · ${t("plots.viewer.row", { row: readout.row })}`}
            {readout.sd !== undefined && ` ± ${yText(readout.sd)}`}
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
        onKeyDown={onKeyDown}
        className="focus-visible:outline-focus w-full focus-visible:outline-2 focus-visible:outline-offset-2"
      />
      <PlotRangeSlider
        min={range.xFrom}
        max={range.xTo}
        value={area === null ? [range.xFrom, range.xTo] : [area.min, area.max]}
        onChange={([from, to]) => chart.current?.setRange(from, to)}
        label={xLabel}
        valueText={(value) => `${xText(value)}${x === "" ? "" : ` ${x}`}`}
        inverted={invertX}
        disabled={locked}
        overview={overview}
        {...(area === null ? {} : { area })}
      />
      {colours !== undefined &&
        (colours.kind === "categorical" ? (
          <ul
            tabIndex={0}
            aria-label={t("plots.viewer.colour_by")}
            className="focus-visible:outline-focus flex max-h-16 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 overflow-y-auto focus-visible:outline-2"
          >
            {colours.legend.map((entry) => (
              <li key={entry.label} className="flex items-center gap-1 text-xs">
                <span
                  aria-hidden
                  className="inline-block size-3 rounded-sm border"
                  style={{ backgroundColor: entry.colour }}
                />
                <span className="text-muted-foreground">{entry.label}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span className="text-muted-foreground font-mono tabular-nums">
              {formatColumn([colours.min, colours.max], 4)[0]}
            </span>
            <span
              aria-hidden
              className="h-2 min-w-0 flex-1 rounded-sm"
              style={{ background: `linear-gradient(to right, ${RAMP})` }}
            />
            <span className="text-muted-foreground font-mono tabular-nums">
              {formatColumn([colours.min, colours.max], 4)[1]}
            </span>
          </div>
        ))}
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
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground text-xs">{t("plots.viewer.rows")}</span>
          <span className="text-muted-foreground font-mono text-xs tabular-nums">
            {t("plots.viewer.selected_count", { count: selectedRows.length })}
          </span>
          <button
            type="button"
            disabled={selectedRows.length === 0}
            onClick={() => {
              select([]);
            }}
            className={toggleClass(false)}
          >
            {t("plots.viewer.clear_selection")}
          </button>
          {preview.mode === "lines" && (
            <span className="text-muted-foreground text-xs">
              {t("plots.view.brush_hint", { defaultValue: "Shift+drag on the plot to select." })}
            </span>
          )}
        </div>
        {shownRows.length > 0 && (
          <ul
            ref={list}
            className="flex max-h-[8rem] min-w-0 flex-wrap content-start gap-1 overflow-y-auto"
          >
            {shownRows.map((row) => {
              const at = lookup?.get(row);
              const id = at === undefined ? undefined : meta?.sampleIds?.[at];
              const value = column?.values[at ?? -1];
              return (
                <li key={row}>
                  <button
                    type="button"
                    aria-pressed={selectedSet.has(row)}
                    onClick={() => {
                      toggleRow(row);
                    }}
                    className={`focus-visible:outline-focus inline-flex h-8 min-w-8 cursor-default items-center gap-1 rounded-sm border px-1.5 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 ${
                      selectedSet.has(row)
                        ? "bg-surface-2 text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <span className="max-w-[12rem] truncate">
                      {id === undefined || id === "" ? t("plots.viewer.row", { row }) : id}
                    </span>
                    {value !== undefined && (
                      <span className="font-mono tabular-nums">{String(value)}</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {listedRows.length > shownRows.length && (
          <p className="text-muted-foreground text-xs">
            {t("plots.viewer.rows_truncated", {
              shown: shownRows.length,
              total: listedRows.length,
            })}
          </p>
        )}
      </div>
    </div>
  );
}
