// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/selectionActions.ts — what the selection bar can make of the selected
// blocks: an executable group (plan_phase7.md §6.7) or a Validation block for the models (§6.3).
import type { BlockSummary } from "@/library/useBlocks";
import {
  endBatch,
  type ExecGroup,
  membersFor,
  type PipelineNode,
  startBatch,
  startWithTest,
  usePipeline,
  VALIDATION_BLOCK,
} from "@/state/pipeline";

import { type Compatibility, refusal } from "./connection";
import { CARD_HEIGHT, CARD_WIDTH } from "./nodeGeometry";

export const EXEC_KINDS: readonly ExecGroup["kind"][] = ["best_of", "one_of", "all_of"];

/** Clear space left of and between blocks placed by this file, canvas px. */
const GAP = 60;

/** How many members a new group of this kind round the blocks would have (`addExecGroup`). */
export function membersOf(
  kind: ExecGroup["kind"],
  blocks: readonly PipelineNode[],
  groups: readonly ExecGroup[],
): number {
  const ids = blocks.map((n) => n.id);
  return membersFor(kind, ids, blocks, groups).members.length;
}

const modelPort = (node: PipelineNode, blocks: readonly BlockSummary[]) =>
  node.data.blockId.startsWith("model.")
    ? blocks
        .find((b) => b.block_id === node.data.blockId)
        ?.outputs.find((p) => p.port_type === "Model")?.port_id
    : undefined;

/** Whether a Validation block can be added for these blocks: a model is among them. */
export const canValidate = (
  selected: readonly PipelineNode[],
  blocks: readonly BlockSummary[],
): boolean =>
  blocks.some((b) => b.block_id === VALIDATION_BLOCK) &&
  selected.some((n) => modelPort(n, blocks) !== undefined);

/**
 * Add a Validation block right of the selected models and wire each of them into it, as one undo
 * entry; it becomes the selection. `null` when no model is selected.
 */
export function addValidation(
  blocks: readonly BlockSummary[],
  compatibility: readonly Compatibility[],
): string | null {
  const selected = usePipeline.getState().nodes.filter((n) => n.selected === true);
  return addValidationFor(selected, blocks, compatibility);
}

/** The same for the models among `wanted`; `test` is what the new block runs instead of its default. */
export function addValidationFor(
  wanted: readonly PipelineNode[],
  blocks: readonly BlockSummary[],
  compatibility: readonly Compatibility[],
  test?: string,
): string | null {
  const { nodes, add } = usePipeline.getState();
  if (!canValidate(wanted, blocks)) return null;
  const models = wanted.filter((n) => modelPort(n, blocks) !== undefined);
  const port = blocks.find((b) => b.block_id === VALIDATION_BLOCK)?.inputs[0]?.port_id ?? "";
  const at = {
    x: Math.max(...models.map((n) => n.position.x)) + CARD_WIDTH + GAP,
    y: Math.min(...models.map((n) => n.position.y)),
  };
  const taken = () =>
    nodes.some(
      (n) =>
        Math.abs(n.position.x - at.x) < CARD_WIDTH && Math.abs(n.position.y - at.y) < CARD_HEIGHT,
    );
  while (taken()) at.y += CARD_HEIGHT + GAP;
  startBatch();
  const id = add(VALIDATION_BLOCK, at);
  for (const model of models) {
    const wire = {
      source: model.id,
      sourceHandle: modelPort(model, blocks) ?? "",
      target: id,
      targetHandle: port,
    };
    const now = usePipeline.getState();
    if (refusal(wire, now.nodes, now.edges, blocks, compatibility) === null) now.connect(wire);
  }
  if (test !== undefined) startWithTest(id, test);
  const { onNodesChange, nodes: all } = usePipeline.getState();
  onNodesChange(all.map((n) => ({ type: "select", id: n.id, selected: n.id === id })));
  endBatch();
  return id;
}
