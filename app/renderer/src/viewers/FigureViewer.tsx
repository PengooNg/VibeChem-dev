// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/FigureViewer.tsx — the `Figure` output of a plot block, drawn with the Stage 8
// charts: one per panel, its warnings, and "Add to figure" for the figure composer.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { codedText } from "@/api/errorText";
import { ExplorationChart } from "@/plots/ExplorationChart";
import type { ExplorationChartSpec } from "@/plots/explorationCharts";
import { MAX_FIGURE_PANELS, useFigureComposer } from "@/plots/figureComposer";
import { requestAddFigurePanel } from "@/panel/popoutLink";
import { withFigureDetails } from "@/plots/figureStyle";
import { HeatmapCanvas } from "@/plots/HeatmapCanvas";
import { Stage8PlotRenderer } from "@/plots/Stage8PlotRenderer";
import { Button } from "@/ui/Button";

import { composerPanel, figureCharts, type FigureData, type Limits } from "./figure";
import { TextViewer } from "./TextViewer";

let panelSerial = 0;

function AddToFigure({ spec }: { spec: ExplorationChartSpec }) {
  const { t } = useTranslation();
  const count = useFigureComposer((state) => state.panels.length);
  if (composerPanel(spec, "", t) === null) return null;
  return (
    <Button
      className="self-start text-xs"
      disabled={count >= MAX_FIGURE_PANELS}
      onClick={() => {
        const panel = composerPanel(spec, `result-panel-${String(panelSerial++)}`, t);
        if (panel !== null) requestAddFigurePanel(panel);
      }}
    >
      {t("plots.exploration.add_to_figure")}
      {count > 0 && (
        <span
          aria-hidden
          className="bg-primary text-primary-foreground rounded-full px-1.5 text-[0.6875rem] leading-4 tabular-nums"
        >
          {count}
        </span>
      )}
    </Button>
  );
}

export function FigureViewer({ figure, limits }: { figure: FigureData; limits?: Limits }) {
  const { t } = useTranslation();
  const charts = useMemo(
    () => withFigureDetails(figureCharts(figure, t, limits), figure, limits),
    [figure, limits, t],
  );
  return (
    <div className="flex min-w-0 flex-col gap-2" data-figure-kind={figure.kind}>
      {figure.warnings?.map(({ code, params }) => {
        const [area = "", ...name] = code.toLowerCase().split("_");
        return (
          <TextViewer
            key={`${code}-${JSON.stringify(params)}`}
            data={{
              tone: "warning",
              verdict:
                code === "BLOCK_MISSING_VALUES"
                  ? t("warnings.block.values_not_drawn", params)
                  : codedText(`errors.${area}.${name.join("_")}`, params ?? {}, t),
            }}
          />
        );
      })}
      {charts.length === 0 && (
        <p className="text-muted-foreground text-xs">{t("plots.exploration.empty")}</p>
      )}
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-3">
        {charts.map((chart, index) => (
          <figure key={index} className="flex min-w-0 flex-col gap-1">
            <figcaption className="text-foreground text-xs font-semibold break-words">
              {chart.title}
            </figcaption>
            {chart.type === "chart" ? (
              <>
                <ExplorationChart spec={chart.spec} />
                <AddToFigure spec={chart.spec} />
              </>
            ) : chart.type === "heatmap" ? (
              <HeatmapCanvas model={chart.model} />
            ) : chart.type === "biplot" ? (
              <Stage8PlotRenderer plot="biplot" data={chart.data} />
            ) : (
              <FigureViewer figure={chart.figure} limits={chart.limits} />
            )}
          </figure>
        ))}
      </div>
    </div>
  );
}
