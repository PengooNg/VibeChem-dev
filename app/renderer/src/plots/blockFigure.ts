// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/blockFigure.ts — File → Export → Figures starts with the plot of the selected
// block: the panels its "Add to figure" buttons in the Results tab would give.
import type { QueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";

import { getEngineConnection, request } from "@/api/client";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import {
  composerPanel,
  figureCharts,
  type FigureData,
  isFigure,
  type Limits,
} from "@/viewers/figure";

import { type FigurePanel, samePanel, useFigureComposer } from "./figureComposer";
import { withFigureDetails } from "./figureStyle";

let panelSerial = 0;

/** The panels of a figure that the composer can draw, those of a combined figure included. */
function figurePanels(figure: FigureData, t: TFunction, limits?: Limits): FigurePanel[] {
  return withFigureDetails(figureCharts(figure, t, limits), figure, limits).flatMap((chart) => {
    if (chart.type === "figure") return figurePanels(chart.figure, t, chart.limits);
    if (chart.type !== "chart") return [];
    return composerPanel(chart.spec, `block-panel-${String(panelSerial++)}`, t) ?? [];
  });
}

/**
 * Add the plot of the selected block to the figure composer, unless it is there already. Nothing
 * happens without exactly one selected block whose results are up to date and hold a figure.
 */
export async function addSelectedFigure(queries: QueryClient, t: TFunction): Promise<void> {
  const { meta, nodes } = usePipeline.getState();
  const { project, checked } = useProject.getState();
  const [node, ...more] = nodes.filter((n) => n.selected === true);
  if (project === null || meta === null || node === undefined || more.length > 0) return;
  if (useRun.getState().nodes[node.id]?.state !== "done") return;
  if (checked?.staleNodes.includes(node.id) === true) return;

  // The same requests and cache as `useNodeOutputs` and `useResultPayloads`.
  const path = { project_id: project.project_id };
  const { outputs } = await queries.fetchQuery({
    queryKey: ["outputs", project.project_id, meta.pipeline_id, node.id],
    queryFn: async () =>
      request(
        await getEngineConnection(),
        "get",
        "/api/v1/projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/outputs",
        { path: { ...path, pipeline_id: meta.pipeline_id, node_id: node.id } },
      ),
  });
  const output = outputs.find((o) => o.port_type === "Figure");
  if (output === undefined) return;
  const figure = await queries.fetchQuery({
    queryKey: ["viewer-figure", project.project_id, output.result_key],
    staleTime: Infinity,
    queryFn: async () =>
      request(
        await getEngineConnection(),
        "get",
        "/api/v1/projects/{project_id}/results/{result_key}/figure",
        { path: { ...path, result_key: output.result_key } },
      ),
  });
  if (!isFigure(figure)) return;
  if (useProject.getState().project?.project_id !== project.project_id) return;
  for (const panel of figurePanels(figure, t)) {
    const { panels, addPanel } = useFigureComposer.getState();
    if (!panels.some((there) => samePanel(there, panel))) addPanel(panel);
  }
}
