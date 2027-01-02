// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/usePanelInput.ts — what flows into the block of the Block panel: whether it
// is connected, a key that changes with it, and the datasets it comes from.
import type { Edge } from "@xyflow/react";

import { useDatasetsVersion } from "@/data/importData";
import { type Dataset, useDatasets } from "@/drawer/useDatasets";
import { hasAnyTry, type PipelineNode, usePipeline } from "@/state/pipeline";
import { useRun } from "@/state/run";

/** The blocks that feed `nodeId`, near ones first (without the block itself). */
export function upstreamOf(nodeId: string, edges: readonly Edge[]): string[] {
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

const NO_DATASETS: readonly Dataset[] = [];

export function usePanelInput(nodeId: string): {
  connected: boolean;
  /** A block upstream tries several values, so there is no one input. */
  tuned: boolean;
  inputKey: string;
  datasets: readonly Dataset[];
  /** The names of their class, factor and other metadata columns. */
  metadataColumns: readonly string[];
} {
  const version = useDatasetsVersion((s) => s.version);
  const graph = usePipeline((s) => graphKey(nodeId, s.nodes, s.edges));
  const edges = usePipeline((s) => s.edges);
  const upstream = upstreamOf(nodeId, edges);
  // A block upstream that finishes gives this one new input.
  const done = useRun((s) => upstream.map((id) => s.nodes[id]?.state === "done").join());
  const tuned = usePipeline((s) =>
    s.nodes.some((n) => upstream.includes(n.id) && hasAnyTry(n.data.tryParams)),
  );
  const feeding = usePipeline((s) =>
    s.nodes
      .filter((n) => upstream.includes(n.id) && n.data.blockId === "data.dataset")
      .map((n) => String(n.data.params?.["dataset_id"] ?? ""))
      .join("\n"),
  ).split("\n");

  const known = useDatasets().data ?? NO_DATASETS;
  const fed = known.filter((d) => feeding.includes(d.dataset_id));
  const datasets = fed.length > 0 ? fed : known;
  return {
    connected: upstream.length > 0,
    tuned,
    inputKey: JSON.stringify([graph, done, version]),
    datasets,
    metadataColumns: [
      ...new Set(
        datasets.flatMap((d) => [...d.class_columns, ...d.factor_columns, ...d.metadata_columns]),
      ),
    ],
  };
}
