// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/usePanelInput.ts — what flows into the block of the Block panel: whether it
// is connected, a key that changes with it, and the datasets it comes from.
import { useQuery } from "@tanstack/react-query";
import type { Edge } from "@xyflow/react";

import { getEngineConnection, request, type Schemas } from "@/api/client";
import { useDatasetsVersion } from "@/data/importData";
import { type PipelineNode, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";

/** The blocks that feed `nodeId`, near ones first (without the block itself). */
function upstreamOf(nodeId: string, edges: readonly Edge[]): string[] {
  const seen = new Set([nodeId]);
  for (const id of seen) for (const e of edges) if (e.target === id) seen.add(e.source);
  return [...seen].slice(1);
}

/** Everything upstream that decides the block's input, as text so the store can compare it. */
function graphKey(nodeId: string, nodes: readonly PipelineNode[], edges: readonly Edge[]): string {
  const ids = upstreamOf(nodeId, edges);
  return JSON.stringify([
    nodes.filter((n) => ids.includes(n.id)).map((n) => [n.id, n.data.blockId, n.data.params ?? {}]),
    edges
      .filter((e) => e.target === nodeId || ids.includes(e.target))
      .map((e) => [e.source, e.sourceHandle, e.target, e.targetHandle]),
  ]);
}

type Dataset = Schemas["DatasetInfo"];
const NO_DATASETS: readonly Dataset[] = [];

export function usePanelInput(nodeId: string): {
  connected: boolean;
  inputKey: string;
  datasets: readonly Dataset[];
} {
  const projectId = useProject((s) => s.project?.project_id);
  const version = useDatasetsVersion((s) => s.version);
  const graph = usePipeline((s) => graphKey(nodeId, s.nodes, s.edges));
  const edges = usePipeline((s) => s.edges);
  const upstream = upstreamOf(nodeId, edges);
  // A block upstream that finishes gives this one new input.
  const done = useRun((s) => upstream.map((id) => s.nodes[id]?.state === "done").join());
  const feeding = usePipeline((s) =>
    s.nodes
      .filter((n) => upstream.includes(n.id) && n.data.blockId === "data.dataset")
      .map((n) => String(n.data.params?.["dataset_id"] ?? ""))
      .join("\n"),
  ).split("\n");

  const all = useQuery({
    queryKey: ["datasets", projectId, version],
    enabled: projectId !== undefined,
    queryFn: async () =>
      request(await getEngineConnection(), "get", "/api/v1/projects/{project_id}/datasets", {
        path: { project_id: projectId ?? "" },
      }),
  });
  const known = all.data?.datasets ?? NO_DATASETS;
  const fed = known.filter((d) => feeding.includes(d.dataset_id));
  return {
    connected: upstream.length > 0,
    inputKey: JSON.stringify([graph, done, version]),
    datasets: fed.length > 0 ? fed : known,
  };
}
