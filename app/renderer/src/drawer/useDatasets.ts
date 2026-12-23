// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/useDatasets.ts — the datasets of the open project. The Data tab and the Block
// panel ask through this one query: the cache holds one shape per key, the start screen's list.
import { useQuery } from "@tanstack/react-query";

import { getEngineConnection, request, type Schemas } from "@/api/client";
import { useDatasetsVersion } from "@/data/importData";
import { useProject } from "@/state/project";

export type Dataset = Schemas["DatasetInfo"];

export function useDatasets() {
  const projectId = useProject((s) => s.project?.project_id);
  const version = useDatasetsVersion((s) => s.version);
  return useQuery({
    queryKey: ["datasets", projectId, version],
    enabled: projectId !== undefined,
    queryFn: async (): Promise<Dataset[]> => {
      const list = await request(
        await getEngineConnection(),
        "get",
        "/api/v1/projects/{project_id}/datasets",
        { path: { project_id: projectId ?? "" } },
      );
      return list.datasets ?? [];
    },
  });
}
