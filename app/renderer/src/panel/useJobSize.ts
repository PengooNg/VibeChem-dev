// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/useJobSize.ts — how many model fits a model or validation block makes, and how
// many values they go through (DATA_MODEL.md §9.3).
//
// The engine counts this (`vibechem_engine/api/limits.py`) and `validate` sends it. Until the pipeline
// was checked the fit formulas are repeated here. `values` is then fits × samples × variables, without
// the engine's measured weight per model: for a PLS model the two are the same.
import type { Edge } from "@xyflow/react";
import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { type Dataset, useDatasets } from "@/drawer/useDatasets";
import { type BlockDetail, type ParamValues, resolvedValues } from "@/inspector/schema";
import { useBlockDetail } from "@/inspector/useBlockDetail";
import { chainedEdges, type PipelineNode, usePipeline } from "@/state/pipeline";
import { type NodeLimits, useProject } from "@/state/project";

import type { JobSize } from "./BlockPanel";
import { upstreamOf } from "./usePanelInput";

type Blocks = Readonly<Record<string, PipelineNode["data"]>>;

/** The validation blocks that fit the model again; the others only read results or make folds. */
const REFITTING = new Set([
  "validate.cv",
  "validate.permutation",
  "validate.grid_search",
  "validate.nested_cv",
]);

const positive = (value: unknown, otherwise: number): number =>
  Number.isInteger(value) && Number(value) > 0 ? Number(value) : otherwise;

/** The blocks whose size the panel shows: the engine counts every block, a step as one fit. */
const isSized = (blockId: string) =>
  /^(model|select)\./.test(blockId) || REFITTING.has(blockId) || blockId === "validate.validation";

/** The size the engine counted; `null` when it could not (no data, wrong settings). */
const engineSize = ({ fits, values }: NodeLimits): JobSize | null =>
  fits === null || values === null ? null : { fits, values };

/** Folds (times repeats) a fold block makes; `null` for any other block. */
export function foldCount(blockId: string, params: ParamValues, samples: number): number | null {
  switch (blockId) {
    case "validate.kfold":
    case "validate.venetian_blinds":
    case "validate.contiguous_blocks":
    case "validate.group_kfold":
      return positive(params["k"], 5);
    case "validate.repeated_kfold":
      return positive(params["k"], 5) * positive(params["repeats"], 5);
    case "validate.monte_carlo":
      return positive(params["n_splits"], 20);
    case "validate.loo":
      return Math.max(1, samples);
    default:
      return null;
  }
}

/** Every combination of a `search_space` value: one option from each slot. */
const combinations = (space: unknown): number =>
  Array.isArray(space)
    ? space.reduce<number>((n, slot) => n * (Array.isArray(slot) ? slot.length : 1), 1)
    : 1;

/** Samples and variables of the largest dataset output wired into the block or what feeds it. */
function shapeInto(
  nodeId: string,
  blocks: Blocks,
  edges: readonly Edge[],
  datasets: readonly Dataset[],
): { samples: number; variables: number } | null {
  const reached = new Set([nodeId, ...upstreamOf(nodeId, edges)]);
  const shapes = edges.flatMap((e) => {
    const from = blocks[e.source];
    if (from?.blockId !== "data.dataset" || !reached.has(e.target)) return [];
    const data = datasets.find((d) => d.dataset_id === from.params?.["dataset_id"]);
    if (data === undefined) return [];
    const output = data.outputs.find((o) => o.port_id === e.sourceHandle);
    return [{ samples: data.n_samples, variables: output?.n_variables ?? data.n_variables }];
  });
  return shapes.sort((a, b) => b.variables - a.variables)[0] ?? null;
}

/** `null` when the block fits no model, or its data, model or folds are not connected yet. */
export function jobSizeOf(
  nodeId: string,
  blocks: Blocks,
  edges: readonly Edge[],
  datasets: readonly Dataset[],
  detail: Pick<BlockDetail, "params"> | undefined,
): JobSize | null {
  const block = blocks[nodeId];
  const shape = shapeInto(nodeId, blocks, edges, datasets);
  if (block === undefined || shape === null) return null;
  const { samples, variables } = shape;
  const sized = (fits: number): JobSize => ({ fits, values: fits * samples * variables });
  if (block.blockId.startsWith("model.")) return sized(1);
  if (!REFITTING.has(block.blockId) || detail === undefined) return null;

  const into = (port: string) =>
    blocks[edges.find((e) => e.target === nodeId && e.targetHandle === port)?.source ?? ""];
  const maker = into("folds");
  const folds = maker && foldCount(maker.blockId, maker.params ?? {}, samples);
  if (folds == null || into("model") === undefined) return null;
  const values = resolvedValues(detail.params, block.params);
  const searched = combinations(values["search_space"]);
  switch (block.blockId) {
    case "validate.permutation":
      return sized(folds * positive(values["n_permutations"], 100) + 1);
    case "validate.grid_search":
      return sized(folds * searched + 1);
    case "validate.nested_cv": {
      const inner = values["inner_folds"] as { block_id?: string; params?: ParamValues } | null;
      const innerFolds = foldCount(inner?.block_id ?? "", inner?.params ?? {}, samples) ?? 1;
      return sized((folds + 1) * (innerFolds * searched + 1));
    }
    default:
      return sized(folds + 1);
  }
}

export function useJobSize(nodeId: string | null): JobSize | null {
  // By block data, not by node: moving blocks on the canvas changes nothing here.
  const blocks: Blocks = usePipeline(
    useShallow((s) => Object.fromEntries(s.nodes.map((n) => [n.id, n.data]))),
  );
  const edges = usePipeline((s) => s.edges);
  const execGroups = usePipeline((s) => s.execGroups);
  const limits = useProject((s) => s.checked?.limits?.[nodeId ?? ""]);
  const datasets = useDatasets().data;
  const blockId = blocks[nodeId ?? ""]?.blockId;
  const detail = useBlockDetail(blockId !== undefined && REFITTING.has(blockId) ? blockId : null);
  return useMemo(() => {
    if (nodeId === null || blockId === undefined) return null;
    if (limits !== undefined) return isSized(blockId) ? engineSize(limits) : null;
    return jobSizeOf(nodeId, blocks, chainedEdges(edges, execGroups), datasets ?? [], detail.data);
  }, [nodeId, blockId, limits, blocks, edges, execGroups, datasets, detail.data]);
}
