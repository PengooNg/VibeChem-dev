// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/Stage8PlotRenderer.tsx — one entry for every Stage 8 plot, for the result viewer
// and the Block panel: a table plot, a biplot, or the line and scatter panels of a figure.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { Biplot, type BiplotProps } from "./Biplot";
import { DistributionPlot, type DistributionPlotProps } from "./DistributionPlot";
import { ExplorationChart } from "./ExplorationChart";
import { figurePanelSpec, type FigureView } from "./stage8Specs";

export type Stage8Plot =
  | ({ plot: "distribution" } & DistributionPlotProps)
  | ({ plot: "biplot" } & BiplotProps)
  | { plot: "figure"; figure: FigureView; viewKey?: string | undefined };

function FigurePanels({ figure, viewKey }: { figure: FigureView; viewKey?: string | undefined }) {
  const { t } = useTranslation();
  const specs = useMemo(() => figure.panels.map((panel) => figurePanelSpec(panel, t)), [figure, t]);
  return (
    <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-3">
      {specs.map((spec, index) => (
        <figure key={index} className="min-w-0">
          <figcaption className="text-foreground mb-1 text-xs font-semibold">
            {spec.title}
          </figcaption>
          <ExplorationChart
            spec={spec}
            viewKey={viewKey === undefined ? undefined : `${viewKey}:${String(index)}`}
          />
        </figure>
      ))}
    </div>
  );
}

export function Stage8PlotRenderer(props: Stage8Plot) {
  switch (props.plot) {
    case "distribution":
      return <DistributionPlot {...props} />;
    case "biplot":
      return <Biplot {...props} />;
    case "figure":
      return <FigurePanels figure={props.figure} viewKey={props.viewKey} />;
  }
}
