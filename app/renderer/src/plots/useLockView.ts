// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/useLockView.ts — the zoom and the "Lock view" state of a plot. With a `viewKey`
// both are written down at every change, so they survive another tab, a pop-out window and its closing.
// A locked view also survives the chart being built again for new data that still reaches into it.
import { type RefObject, useCallback, useMemo, useRef, useState } from "react";
import type uPlot from "uplot";

import { useViewState } from "@/state/viewState";

import type { PlotArea, ViewHandle } from "./chartView";

/** A visible range and the axes it was chosen on: on other axes it would show something else. */
export interface SavedView {
  axes: string | null;
  x: readonly [number, number];
  y?: readonly [number, number] | undefined;
}

export interface LockView {
  locked: boolean;
  toggle: () => void;
  /** For code that runs while a chart is built; `locked` is for rendering. */
  isLocked: () => boolean;
  /** Ask before a chart is built: building it already draws, and records, the whole data. */
  saved: () => SavedView | null;
  /** For `onArea` of a chart: remember what it shows now. */
  record: (axes: string | null, area: Pick<PlotArea, "min" | "max" | "y">) => void;
  /**
   * Show a saved view on a new chart, whose data runs from `min` to `max`: on the same axes, or on any
   * while the view is locked. `null` axes never match.
   */
  restore: (
    view: SavedView | null,
    plot: uPlot,
    axes: string | null,
    min: number,
    max: number,
  ) => void;
}

/** `viewKey` must stay the same while the plot is mounted. */
export function useLockView(
  chart: RefObject<Pick<ViewHandle, "setLocked"> | null>,
  viewKey?: string,
): LockView {
  // A key of its own: the component around the plot must not draw again at every step of a zoom.
  const key = viewKey === undefined ? undefined : `${viewKey}:zoom`;
  const stored = useCallback(
    () => (key === undefined ? undefined : useViewState.getState().views[key]),
    [key],
  );
  const [locked, setLocked] = useState(() => stored()?.["locked"] === true);
  const now = useRef(locked);
  const kept = useRef<SavedView | null>(null);
  const store = useCallback(
    (patch: Record<string, unknown>) => {
      if (key !== undefined) useViewState.getState().setView(key, patch);
    },
    [key],
  );
  const toggle = useCallback(() => {
    now.current = !now.current;
    chart.current?.setLocked(now.current);
    setLocked(now.current);
    store({ locked: now.current });
  }, [chart, store]);
  const isLocked = useCallback(() => now.current, []);
  const saved = useCallback(
    () => (stored()?.["view"] as SavedView | undefined) ?? kept.current,
    [stored],
  );
  const record = useCallback<LockView["record"]>(
    (axes, { min, max, y }) => {
      const view = { axes, x: [min, max] as const, ...(y === undefined ? {} : { y }) };
      kept.current = view;
      store({ view });
    },
    [store],
  );
  const restore = useCallback<LockView["restore"]>((view, plot, axes, min, max) => {
    if (view === null) return;
    const { x, y } = view;
    const same = axes !== null && view.axes === axes;
    if (!same && !(now.current && x[0] < max && x[1] > min)) return;
    plot.batch(() => {
      plot.setScale("x", { min: x[0], max: x[1] });
      if (y !== undefined) plot.setScale("y", { min: y[0], max: y[1] });
    });
  }, []);
  return useMemo(
    () => ({ locked, toggle, isLocked, saved, record, restore }),
    [locked, toggle, isLocked, saved, record, restore],
  );
}
