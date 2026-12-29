// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/useResultPayloads.ts — fetch the previews of one stored result
// (DATA_MODEL.md §2.8) and hand them over as viewer payloads. A result never changes under its key,
// so nothing is fetched twice.
import { queryOptions, useQuery } from "@tanstack/react-query";
import { tableFromIPC } from "apache-arrow";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import {
  decodeArrowTable,
  decodePredictions,
  decodePreview,
  getEngineConnection,
  request,
  requestArrow,
} from "@/api/client";
import { useProject } from "@/state/project";

import { isFigure } from "./figure";
import {
  hasPredictions,
  labelledTable,
  loadedTable,
  predictionPayloads,
  type ResultSource,
  sampleIdsOf,
  spectraPayload,
  summaryPayloads,
} from "./payloads";
import type { ViewerPayload } from "./types";

const PREVIEW = "/api/v1/projects/{project_id}/results/{result_key}/preview" as const;
const FIGURE = "/api/v1/projects/{project_id}/results/{result_key}/figure" as const;
/** A small plot: few points, and mean ± SD above this many spectra. */
const SPECTRA = { view: "spectra", width: 320, max_lines: 40 } as const;

type PreviewQuery = typeof SPECTRA | { view: "table" | "scatter" };

async function fetchPreview(projectId: string, resultKey: string, query: PreviewQuery) {
  return requestArrow(await getEngineConnection(), "get", PREVIEW, {
    path: { project_id: projectId, result_key: resultKey },
    query,
  });
}

/** The table view of a result. The Data tab reads its missing count once an item was opened. */
export function tableQuery(
  projectId: string | undefined,
  { resultKey, portType }: Pick<ResultSource, "resultKey" | "portType">,
) {
  return queryOptions({
    queryKey: ["viewer-table", projectId, resultKey],
    enabled: projectId !== undefined,
    staleTime: Infinity,
    queryFn: async () => {
      const bytes = await fetchPreview(projectId ?? "", resultKey, { view: "table" });
      const total = tableFromIPC(bytes).schema.metadata.get("n_rows");
      return loadedTable(
        decodeArrowTable(bytes),
        total === undefined ? undefined : Number(total),
        portType,
      );
    },
  });
}

/** `plots`: fetch and draw the small plots; without them the caller draws its own. */
export function useResultPayloads(
  source: ResultSource,
  plots = true,
): {
  payloads: ViewerPayload[];
  loading: boolean;
  error: Error | null;
} {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const { resultKey, portType, summary } = source;
  const open = projectId !== undefined;
  const isSpectra = portType === "Spectra";
  const isScatter = hasPredictions(summary);
  const needsFigure = portType === "Figure" && !isFigure(summary);

  const figure = useQuery({
    queryKey: ["viewer-figure", projectId, resultKey],
    enabled: open && needsFigure,
    staleTime: Infinity,
    queryFn: async () =>
      request(await getEngineConnection(), "get", FIGURE, {
        path: { project_id: projectId ?? "", result_key: resultKey },
      }),
  });
  const spectra = useQuery({
    queryKey: ["viewer-spectra", projectId, resultKey],
    enabled: open && isSpectra && plots,
    staleTime: Infinity,
    queryFn: async () => decodePreview(await fetchPreview(projectId ?? "", resultKey, SPECTRA)),
  });
  // The table view of `Results` only repeats its metrics, and a fitted state has none.
  const table = useQuery({
    ...tableQuery(projectId, source),
    enabled: open && (isSpectra || portType === "Table" || portType === "Folds"),
  });
  const scatter = useQuery({
    queryKey: ["viewer-scatter", projectId, resultKey],
    enabled: open && isScatter && plots,
    staleTime: Infinity,
    queryFn: async () =>
      decodePredictions(await fetchPreview(projectId ?? "", resultKey, { view: "scatter" })),
  });

  const payloads = useMemo(() => {
    if (figure.data !== undefined && isFigure(figure.data)) {
      return [{ kind: "figure" as const, data: figure.data }];
    }
    if (figure.isLoading) return [];
    const list = summaryPayloads(summary, t, portType);
    if (plots && spectra.data !== undefined && "axis" in summary) {
      const ids = table.data === undefined ? undefined : sampleIdsOf(table.data.data);
      list.push(spectraPayload(spectra.data, summary, t, ids));
    }
    if (plots && scatter.data !== undefined && "metrics" in summary) {
      list.push(...predictionPayloads(scatter.data, summary.y_unit, t));
    }
    if (table.data !== undefined) {
      list.push({ kind: "table", data: labelledTable(table.data.data, summary, t) });
    }
    return list;
  }, [
    plots,
    portType,
    summary,
    figure.data,
    figure.isLoading,
    spectra.data,
    scatter.data,
    table.data,
    t,
  ]);

  return {
    payloads,
    // `isLoading` is false for a request that is not made.
    loading: figure.isLoading || spectra.isLoading || table.isLoading || scatter.isLoading,
    error: figure.error ?? spectra.error ?? table.error ?? scatter.error,
  };
}
