// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/blockFigure.ts — File → Export → Figures starts with the plot of the selected
// block: the panels its "Add to figure" buttons in the Results tab would give, or the primary plot of
// the blocks that show their results there (PCA, validation, a PLS model, a dataset's spectra).
import type { QueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";

import {
  decodeArrowTable,
  decodePredictions,
  decodePreview,
  type DecodedTable,
  getEngineConnection,
  type Predictions,
  request,
  requestArrow,
} from "@/api/client";
import {
  cvCurveSpec,
  modelSpectraSpec,
  outerFoldSpec,
  permutationSpec,
  selectionStabilitySpec,
} from "@/plots/diagnosticSpec";
import { pcaScoresSpec, pcaVarianceSpec, type Projection } from "@/plots/explorationSpec";
import { isTableOutput, outputPort, type ExplorationOutput } from "@/plots/plotAvailability";
import { meanSd } from "@/plots/spectraStats";
import { axisLabel, defaultInvertX, signalLabel } from "@/plots/units";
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
import { hasPredictions } from "@/viewers/payloads";

import {
  type FigurePanel,
  samePanel,
  specToFigurePanel,
  useFigureComposer,
} from "./figureComposer";
import { withFigureDetails } from "./figureStyle";

const DATA = "/api/v1/projects/{project_id}/results/{result_key}/data" as const;
const PREVIEW = "/api/v1/projects/{project_id}/results/{result_key}/preview" as const;
const RESULT = "/api/v1/projects/{project_id}/results/{result_key}" as const;
const FIGURE = "/api/v1/projects/{project_id}/results/{result_key}/figure" as const;

let panelSerial = 0;

/** The panels of a figure that the composer can draw, those of a combined figure included. */
function figurePanels(figure: FigureData, t: TFunction, limits?: Limits): FigurePanel[] {
  return withFigureDetails(figureCharts(figure, t, limits), figure, limits).flatMap((chart) => {
    if (chart.type === "figure") return figurePanels(chart.figure, t, chart.limits);
    if (chart.type !== "chart") return [];
    return composerPanel(chart.spec, `block-panel-${String(panelSerial++)}`, t) ?? [];
  });
}

const nextId = () => `block-panel-${String(panelSerial++)}`;

function panelOf(spec: Parameters<typeof specToFigurePanel>[0]): FigurePanel[] {
  const panel = specToFigurePanel(spec, nextId());
  return panel === null ? [] : [panel];
}

/** The spectral axis unit of an upstream output, for selection-stability labels. */
function upstreamAxisUnit(outputs: readonly ExplorationOutput[]): string {
  for (const { summary } of outputs) if ("axis" in summary) return summary.axis.unit;
  return "";
}

async function tableFor(
  queries: QueryClient,
  projectId: string,
  output: ExplorationOutput,
  table?: "loadings" | "model_spectra",
): Promise<DecodedTable> {
  return queries.fetchQuery({
    queryKey: ["exploration-table", projectId, output.result_key, table],
    staleTime: Infinity,
    queryFn: async () =>
      decodeArrowTable(
        await requestArrow(await getEngineConnection(), "get", DATA, {
          path: { project_id: projectId, result_key: output.result_key },
          ...(table === undefined ? {} : { query: { table } }),
        }),
      ),
  });
}

async function pcaPanels(
  queries: QueryClient,
  projectId: string,
  outputs: readonly ExplorationOutput[],
  t: TFunction,
): Promise<FigurePanel[]> {
  const scores = outputPort(outputs, "scores") ?? outputs.find(isTableOutput);
  const model =
    outputPort(outputs, "model") ?? outputs.find((output) => output.port_type === "Model");
  let projection: Projection | null = null;
  if (model !== undefined && "producer" in model.summary) {
    projection = model.summary.projection ?? null;
  }
  if (projection === null && model !== undefined) {
    try {
      const result = await queries.fetchQuery({
        queryKey: ["exploration-projection", projectId, model.result_key],
        staleTime: Infinity,
        queryFn: async () =>
          request(await getEngineConnection(), "get", RESULT, {
            path: { project_id: projectId, result_key: model.result_key },
          }),
      });
      projection =
        "content" in result && "projection" in result.content
          ? (result.content.projection ?? null)
          : null;
    } catch {
      projection = null;
    }
  }
  if (projection === null) return [];
  if (scores !== undefined) {
    try {
      const table = await tableFor(queries, projectId, scores);
      if (table.numRows > 0) {
        const count = Math.max(1, projection.n_components);
        return panelOf(pcaScoresSpec(table, projection, 0, Math.min(1, count - 1), t));
      }
    } catch {
      // fall through to the variance chart, which needs no table
    }
  }
  return panelOf(pcaVarianceSpec(projection, t));
}

function predictionPanels(
  predictions: Predictions,
  yUnit: string | null,
  t: TFunction,
): FigurePanel[] {
  const unit = yUnit ? ` (${yUnit})` : "";
  return predictions.columns.slice(0, 1).flatMap((column) => {
    const x: number[] = [];
    const y: number[] = [];
    const count = Math.min(column.measured.length, column.predicted.length);
    for (let i = 0; i < count; i++) {
      const measured = column.measured[i];
      const predicted = column.predicted[i];
      if (
        measured !== undefined &&
        predicted !== undefined &&
        Number.isFinite(measured) &&
        Number.isFinite(predicted)
      ) {
        x.push(measured);
        y.push(predicted);
      }
    }
    if (x.length === 0) return [];
    return [
      {
        id: nextId(),
        kind: "scatter" as const,
        series: [{ x, y }],
        x_label: t("plots.validation.measured") + unit,
        y_label: t("plots.validation.predicted") + unit,
        title: t("plots.validation.pred_vs_meas_label", { column: column.name }),
        invert_x: false,
      },
    ];
  });
}

async function validationPanels(
  queries: QueryClient,
  projectId: string,
  outputs: readonly ExplorationOutput[],
  t: TFunction,
): Promise<FigurePanel[]> {
  const results = outputs.find((output) => output.port_type === "Results");
  if (results === undefined || !("metrics" in results.summary)) return [];
  const summary = results.summary;
  if (summary.cv_curve != null) {
    return panelOf(cvCurveSpec(summary.cv_curve, summary.y_unit, t));
  }
  if (summary.outer != null && summary.outer.length > 0) {
    return panelOf(outerFoldSpec(summary.outer, summary.y_unit, t));
  }
  if (summary.permutation != null) return panelOf(permutationSpec(summary.permutation, t));
  if (summary.selections != null && summary.selections.length > 0) {
    return panelOf(selectionStabilitySpec(summary.selections, upstreamAxisUnit(outputs), t));
  }
  if (!hasPredictions(summary)) return [];
  try {
    const predictions = await queries.fetchQuery({
      queryKey: ["preview-scatter", projectId, results.result_key],
      staleTime: Infinity,
      queryFn: async (): Promise<Predictions> =>
        decodePredictions(
          await requestArrow(await getEngineConnection(), "get", PREVIEW, {
            path: { project_id: projectId, result_key: results.result_key },
            query: { view: "scatter" },
          }),
        ),
    });
    return predictionPanels(predictions, summary.y_unit, t);
  } catch {
    return [];
  }
}

async function modelPanels(
  queries: QueryClient,
  projectId: string,
  outputs: readonly ExplorationOutput[],
  t: TFunction,
): Promise<FigurePanel[]> {
  const model =
    outputPort(outputs, "model") ?? outputs.find((output) => output.port_type === "Model");
  if (model === undefined || !("producer" in model.summary)) return [];
  const meta = model.summary.model_spectra ?? null;
  if (meta !== null) {
    try {
      const table = await tableFor(queries, projectId, model, "model_spectra");
      if (table.numRows > 0) {
        const series = meta.has_coefficients
          ? "coefficients"
          : meta.has_vip
            ? "vip"
            : meta.has_loadings
              ? "loadings"
              : "coefficients";
        const which =
          series === "coefficients" ? (meta.y_columns[0] ?? "") : series === "loadings" ? "1" : "";
        return panelOf(modelSpectraSpec(table, meta, series, which, t));
      }
    } catch {
      // try the projection chart below
    }
  }
  if (model.summary.projection != null) {
    return panelOf(pcaVarianceSpec(model.summary.projection, t));
  }
  return [];
}

async function datasetPanels(
  queries: QueryClient,
  projectId: string,
  outputs: readonly ExplorationOutput[],
  t: TFunction,
): Promise<FigurePanel[]> {
  const spectra = outputs.find(
    (output) => output.port_type === "Spectra" && "axis" in output.summary,
  );
  if (spectra === undefined || !("axis" in spectra.summary)) return [];
  const summary = spectra.summary;
  try {
    const preview = await queries.fetchQuery({
      queryKey: ["block-figure-spectra", projectId, spectra.result_key],
      staleTime: Infinity,
      queryFn: async () =>
        decodePreview(
          await requestArrow(await getEngineConnection(), "get", PREVIEW, {
            path: { project_id: projectId, result_key: spectra.result_key },
            query: { view: "spectra", width: 800, max_lines: 80 },
          }),
        ),
    });
    const x = Array.from(preview.x);
    let y: number[];
    let count: number;
    if (preview.mode === "lines") {
      count = preview.y.length;
      y = Array.from(meanSd(preview.y).mean);
    } else {
      count = preview.nSpectra;
      y = Array.from(preview.mean);
    }
    if (x.length === 0 || y.length === 0) return [];
    const unit = summary.axis.unit;
    return [
      {
        id: nextId(),
        kind: "line",
        series: [{ x, y, label: t("viewers.spectra.mean_sd", { n: count }) }],
        x_label: axisLabel(unit, t, defaultInvertX(unit)),
        y_label: signalLabel(summary.signal_unit, t),
        title: t("viewers.spectra.mean_sd", { n: count }),
        invert_x: defaultInvertX(unit),
      },
    ];
  } catch {
    return [];
  }
}

async function panelsOf(
  nodeBlockId: string,
  outputs: readonly ExplorationOutput[],
  queries: QueryClient,
  projectId: string,
  t: TFunction,
): Promise<FigurePanel[]> {
  const figure = outputs.find((output) => output.port_type === "Figure");
  if (figure !== undefined) {
    const data = await queries.fetchQuery({
      queryKey: ["viewer-figure", projectId, figure.result_key],
      staleTime: Infinity,
      queryFn: async () =>
        request(await getEngineConnection(), "get", FIGURE, {
          path: { project_id: projectId, result_key: figure.result_key },
        }),
    });
    return isFigure(data) ? figurePanels(data, t) : [];
  }
  if (nodeBlockId === "explore.pca") return pcaPanels(queries, projectId, outputs, t);
  if (nodeBlockId === "validate.validation") {
    return validationPanels(queries, projectId, outputs, t);
  }
  if (nodeBlockId.startsWith("model.")) return modelPanels(queries, projectId, outputs, t);
  if (nodeBlockId === "data.dataset") return datasetPanels(queries, projectId, outputs, t);
  return [];
}

/**
 * Add the plot of the selected block to the figure composer, unless it is there already. Nothing
 * happens without exactly one selected block whose results are up to date and hold a drawable plot.
 */
export async function addSelectedFigure(queries: QueryClient, t: TFunction): Promise<void> {
  const { meta, nodes } = usePipeline.getState();
  const { project, checked } = useProject.getState();
  const [node, ...more] = nodes.filter((n) => n.selected === true);
  if (project === null || meta === null || node === undefined || more.length > 0) return;
  if (useRun.getState().nodes[node.id]?.state !== "done") return;
  if (checked?.staleNodes.includes(node.id) === true) return;

  // The same requests and cache as `useNodeOutputs` and `useResultPayloads`.
  const { outputs } = await queries.fetchQuery({
    queryKey: ["outputs", project.project_id, meta.pipeline_id, node.id],
    queryFn: async () =>
      request(
        await getEngineConnection(),
        "get",
        "/api/v1/projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/outputs",
        {
          path: { project_id: project.project_id, pipeline_id: meta.pipeline_id, node_id: node.id },
        },
      ),
  });
  const panels = await panelsOf(node.data.blockId, outputs, queries, project.project_id, t);
  if (useProject.getState().project?.project_id !== project.project_id) return;
  for (const panel of panels) {
    const { panels: there, addPanel } = useFigureComposer.getState();
    if (!there.some((current) => samePanel(current, panel))) addPanel(panel);
  }
}
