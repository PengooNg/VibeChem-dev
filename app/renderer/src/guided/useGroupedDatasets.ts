// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/guided/useGroupedDatasets.ts — the project's datasets that carry replicate
// groups (`dataset_id` -> `n_groups`), for the Guided view's replicate warnings (T6.16).
// Same query as PredictPanel (queryKey `["datasets", projectId]`), so the two share one cache.
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { getEngineConnection, request } from "@/api/client";
import { useProject } from "@/state/project";

/** Grouped datasets only (`has_groups`); feeds `replicateWarnings` in `state/guided.ts`. */
export function useGroupedDatasets(): ReadonlyMap<string, number> {
  const projectId = useProject((s) => s.project?.project_id);
  // Disabled without an open project, so the empty path below never runs.
  const datasets = useQuery({
    queryKey: ["datasets", projectId],
    enabled: projectId !== undefined,
    queryFn: async () =>
      request(await getEngineConnection(), "get", "/api/v1/projects/{project_id}/datasets", {
        path: { project_id: projectId ?? "" },
      }),
  });
  return useMemo(() => {
    const grouped = new Map<string, number>();
    for (const dataset of datasets.data?.datasets ?? []) {
      if (dataset.has_groups) grouped.set(dataset.dataset_id, dataset.n_groups);
    }
    return grouped;
  }, [datasets.data]);
}
