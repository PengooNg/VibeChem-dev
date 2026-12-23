// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/useLockView.ts — the "Lock view" state of a plot. A locked view also survives
// the chart being built again for new data, as long as the data still reaches into it.
import { type RefObject, useCallback, useMemo, useRef, useState } from "react";
import type uPlot from "uplot";

import { applyView, type ChartView, readView, type ViewHandle } from "./chartView";

export interface LockView {
  locked: boolean;
  toggle: () => void;
  /** For code that runs while a chart is built; `locked` is for rendering. */
  isLocked: () => boolean;
  /** Remember the view of a chart that is about to go. */
  keep: (plot: uPlot) => void;
  /** Show the remembered view on the new chart, whose data runs from `min` to `max`. */
  restore: (plot: uPlot, min: number, max: number) => void;
}

export function useLockView(chart: RefObject<Pick<ViewHandle, "setLocked"> | null>): LockView {
  const [locked, setLocked] = useState(false);
  const now = useRef(false);
  const kept = useRef<ChartView | null>(null);
  const toggle = useCallback(() => {
    now.current = !now.current;
    chart.current?.setLocked(now.current);
    setLocked(now.current);
  }, [chart]);
  const isLocked = useCallback(() => now.current, []);
  const keep = useCallback((plot: uPlot) => {
    kept.current = now.current ? readView(plot) : null;
  }, []);
  const restore = useCallback((plot: uPlot, min: number, max: number) => {
    const view = kept.current;
    kept.current = null;
    if (view !== null && view.x[0] < max && view.x[1] > min) applyView(plot, view);
  }, []);
  return useMemo(
    () => ({ locked, toggle, isLocked, keep, restore }),
    [locked, toggle, isLocked, keep, restore],
  );
}
