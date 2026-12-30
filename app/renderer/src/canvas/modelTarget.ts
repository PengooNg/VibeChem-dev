// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/modelTarget.ts — what the tags under a card say: the target a model
// predicts, and whether a block reads the test part of a split.
import type { Edge } from "@xyflow/react";

import { isEmptyDatasetId } from "@/data/importData";
import type { Dataset } from "@/drawer/useDatasets";
import type { BlockSummary } from "@/library/useBlocks";
import { chainedEdges, type ExecGroup, type PipelineNode } from "@/state/pipeline";

type Params = PipelineNode["data"]["params"];
export type ModelTask = "regression" | "classification";
export type TargetDataset = Pick<Dataset, "y_columns" | "class_columns">;

/** What a model block learns: its main input requires classes, or Y. `null` for any other block. */
export function modelTask(
  block: Pick<BlockSummary, "block_class" | "inputs"> | undefined,
): ModelTask | null {
  if (block?.block_class !== "model") return null;
  const requires = block.inputs.flatMap((input) => input.requires ?? []);
  if (requires.includes("classes")) return "classification";
  return requires.includes("y") ? "regression" : null;
}

/**
 * Ids of the `data.dataset` blocks feeding `nodeId`, through any chain of blocks and executable
 * groups, in node order. A wired `y` port says where the target comes from, so only it is followed
 * then. An empty or placeholder id is not a dataset.
 */
export function feedingDatasetIds(
  nodeId: string,
  nodes: readonly PipelineNode[],
  edges: readonly Edge[],
  execGroups: readonly ExecGroup[],
): string[] {
  const wires = chainedEdges(edges, execGroups);
  const into = new Map<string, string[]>();
  for (const { source, target } of wires) {
    const sources = into.get(target);
    if (sources === undefined) into.set(target, [source]);
    else sources.push(source);
  }
  const external = wires.filter((e) => e.target === nodeId && e.targetHandle === "y");
  if (external.length > 0) {
    into.set(
      nodeId,
      external.map((e) => e.source),
    );
  }
  const seen = new Set<string>([nodeId]);
  const stack = [nodeId];
  while (stack.length > 0) {
    for (const source of into.get(stack.pop() ?? "") ?? []) {
      if (seen.has(source)) continue;
      seen.add(source);
      stack.push(source);
    }
  }
  return nodes.flatMap(({ id, data }) => {
    if (id === nodeId || !seen.has(id) || data.blockId !== "data.dataset") return [];
    const datasetId = data.params?.["dataset_id"];
    return isEmptyDatasetId(datasetId) ? [] : [String(datasetId)];
  });
}

const unique = (names: readonly string[]) => [
  ...new Set(names.map((name) => name.trim()).filter((name) => name !== "")),
];

/**
 * The target columns of a model, from its upstream datasets, the one to show first: a chosen
 * `y_column`, else the Y columns in order; for a classifier, the class column.
 */
export function targetNames(
  task: ModelTask | null,
  params: Params | undefined,
  datasets: readonly TargetDataset[],
): string[] {
  if (task === null || datasets.length === 0) return [];
  if (task === "classification") {
    return unique(datasets.flatMap((d) => d.class_columns ?? [])).slice(0, 1);
  }
  const chosen = params?.["y_column"];
  if (typeof chosen === "string" && chosen.trim() !== "") return [chosen.trim()];
  return unique(datasets.flatMap((d) => d.y_columns ?? []));
}

/** Is a wire from the `test` port of a Split block plugged into `nodeId`? */
export function readsTestPart(
  nodeId: string,
  nodes: readonly PipelineNode[],
  edges: readonly Edge[],
): boolean {
  return edges.some(
    (e) =>
      e.target === nodeId &&
      e.sourceHandle === "test" &&
      nodes.find((n) => n.id === e.source)?.data.blockId.startsWith("split.") === true,
  );
}
