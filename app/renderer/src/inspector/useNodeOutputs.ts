// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/useNodeOutputs.ts — the stored outputs of a node, for the inspector and the Spectra tab.
import { useQuery } from "@tanstack/react-query";

import { getEngineConnection, request } from "@/api/client";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";

/** The stored outputs of a node (`/nodes/{node_id}/outputs`); empty until its run has stored them. */
export function useNodeOutputs(nodeId: string) {
  const projectId = useProject((s) => s.project?.project_id);
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id);
  const stored = useRun((s) => s.nodes[nodeId]?.stored === true);
  const outputs = useQuery({
    queryKey: ["outputs", projectId, pipelineId, nodeId],
    enabled: stored && projectId !== undefined && pipelineId !== undefined,
    queryFn: async () =>
      request(
        await getEngineConnection(),
        "get",
        "/api/v1/projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/outputs",
        { path: { project_id: projectId ?? "", pipeline_id: pipelineId ?? "", node_id: nodeId } },
      ),
  });
  return {
    ready: projectId !== undefined && pipelineId !== undefined,
    list: outputs.data?.outputs ?? [],
    error: outputs.error,
    fetching: outputs.isFetching,
  };
}
