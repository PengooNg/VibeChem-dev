// SPDX-License-Identifier: GPL-3.0-or-later
// Accessible, resizing React wrapper for the shared exploration uPlot renderer.
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useTheme } from "@/settings/theme";

import type { ExplorationChart as ChartHandle, ExplorationChartSpec } from "./explorationCharts";

export function ExplorationChart({ spec }: { spec: ExplorationChartSpec }) {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<ChartHandle | null>(null);
  const [readout, setReadout] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const summaryId = useId();
  const theme = useTheme((state) => state.theme);

  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    let cancelled = false;
    let observer: ResizeObserver | null = null;
    let built: ChartHandle | null = null;
    setReadout(null);
    setFailed(false);
    void import("./explorationCharts")
      .then(({ createExplorationChart }) => {
        if (cancelled) return;
        built = createExplorationChart(
          element,
          spec,
          { width: element.clientWidth, height: element.clientHeight },
          setReadout,
        );
        chart.current = built;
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
      observer?.disconnect();
      chart.current = null;
      built?.destroy();
    };
  }, [spec, theme]);

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p
        aria-live="polite"
        className="text-muted-foreground min-h-5 truncate font-mono text-xs tabular-nums"
      >
        {readout ?? t("plots.exploration.hover_hint")}
      </p>
      {failed ? (
        <p role="alert" className="text-state-error text-xs">
          {t("plots.exploration.failed")}
        </p>
      ) : (
        <div
          ref={container}
          role="img"
          aria-label={spec.title}
          aria-describedby={summaryId}
          data-plot-kind={spec.kind}
          data-x-label={spec.xLabel}
          data-y-label={spec.yLabel}
          data-point-count={spec.points?.length ?? spec.x.length}
          className="bg-surface h-[clamp(16rem,32vh,26rem)] w-full min-w-0 overflow-hidden rounded-md border"
        />
      )}
      <p id={summaryId} className="sr-only">
        {spec.summary}
      </p>
    </div>
  );
}
