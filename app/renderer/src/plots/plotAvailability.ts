// SPDX-License-Identifier: GPL-3.0-or-later
// Detect exploration views from the selected block's stored output ports.
import type { Schemas } from "@/api/client";

import { GENERAL_PLOT_KINDS, type PlotKind } from "./explorationData";

export type ExplorationOutput = Schemas["NodeOutput"];

function isResultsSummary(
  summary: ExplorationOutput["summary"],
): summary is Schemas["ResultsSummary"] {
  return "metrics" in summary || "kind" in summary;
}

export function isTableOutput(output: ExplorationOutput): boolean {
  return output.port_type === "Table" || output.port_type === "Spectra";
}

export function outputPort(
  outputs: readonly ExplorationOutput[],
  id: string,
): ExplorationOutput | undefined {
  return outputs.find((output) => output.port_id === id);
}

/** Plot types supported by the selected block's actual outputs, in preferred default order. */
export function availablePlotKinds(
  blockId: string,
  mode: unknown,
  outputs: readonly ExplorationOutput[],
): PlotKind[] {
  const kinds: PlotKind[] = [];
  const add = (kind: PlotKind) => {
    if (!kinds.includes(kind)) kinds.push(kind);
  };
  const tables = outputs.filter(isTableOutput);
  if (blockId === "explore.pca") {
    const scores = outputPort(outputs, "scores") ?? tables[0];
    const model =
      outputPort(outputs, "model") ?? outputs.find((output) => output.port_type === "Model");
    if (scores !== undefined) add("pca_scores");
    if (model !== undefined) {
      add("pca_loadings");
      if (scores !== undefined) add("pca_biplot");
      add("pca_variance");
    }
    if (scores !== undefined) for (const kind of GENERAL_PLOT_KINDS) add(kind);
  } else if (blockId === "explore.correlation") {
    if (tables.length > 0) {
      if (mode === "spectrum") add("correlation_spectrum");
      else if (mode === "samples" || mode === "variables") add("correlation_matrix");
      else {
        add("correlation_spectrum");
        add("correlation_matrix");
      }
    }
  } else if (blockId === "explore.hierarchical") {
    if (outputPort(outputs, "dendrogram") !== undefined) add("dendrogram");
    if (outputPort(outputs, "clusters") !== undefined) {
      add("bar");
      add("scatter");
    }
  } else if (tables.length > 0) {
    for (const kind of GENERAL_PLOT_KINDS) add(kind);
  }
  for (const output of outputs) {
    const summary = output.summary;
    if (isResultsSummary(summary)) {
      if (summary.cv_curve != null || (summary.outer != null && summary.outer.length > 0)) {
        add("cv_curve");
      }
      if ("rmsecv" in summary.metrics || "rmsep" in summary.metrics) add("influence");
      if (summary.confusion != null) {
        add("confusion_matrix");
        add("roc_curve");
      }
      if (summary.permutation != null) add("permutation");
      if (summary.selections != null && summary.selections.length > 0) add("selection_stability");
    }
    if (
      output.port_type === "Model" &&
      "model_spectra" in summary &&
      summary.model_spectra != null
    ) {
      add("model_spectra");
    }
  }
  return kinds;
}
