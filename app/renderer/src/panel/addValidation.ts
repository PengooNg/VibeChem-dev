// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/addValidation.ts — "Add Validation" beside values that nothing chooses yet
// (plan_phase7.md §6.3).
import { CARD_HEIGHT, CARD_WIDTH } from "@/canvas/nodeGeometry";
import { downstreamNodeIds } from "@/inspector/schema";
import type { BlockSummary } from "@/library/useBlocks";
import {
  chainedEdges,
  endBatch,
  startBatch,
  usePipeline,
  VALIDATION_BLOCK,
} from "@/state/pipeline";

/** How far right of the block before it Validation lands, and its clear space, canvas px. */
const BESIDE = 170;
const CLEAR = 24;

/**
 * Wires the models that `nodeId` leads to into a Validation block, as one step of Undo: into one that
 * has no wire yet, else into a new one. Only models can be wired in, so without one the block stands
 * there unwired. Returns its id, and whether it was wired.
 */
export function addValidation(
  nodeId: string,
  blocks: readonly BlockSummary[],
): { id: string; wired: boolean } {
  const { nodes, edges, execGroups, add, connect } = usePipeline.getState();
  const wires = chainedEdges(edges, execGroups);
  const blockOf = (id: string) => nodes.find((n) => n.id === id)?.data.blockId ?? "";
  const isModel = (id: string) => blockOf(id).startsWith("model.");
  const after = (id: string) => downstreamNodeIds(id, wires);
  const way = after(nodeId);
  const models = way.filter((id) => isModel(id) && !after(id).slice(1).some(isModel));
  const portOf = (id: string) =>
    blocks.find((b) => b.block_id === blockOf(id))?.outputs.find((p) => p.port_type === "Model")
      ?.port_id ?? "model";

  const free = nodes.find(
    (n) => n.data.blockId === VALIDATION_BLOCK && !edges.some((e) => e.target === n.id),
  );
  const beside = nodes.find((n) => n.id === (models[0] ?? way.at(-1)))?.position ?? { x: 0, y: 0 };
  const at = { x: beside.x + BESIDE, y: beside.y };
  const taken = () =>
    nodes.some(
      ({ position: { x, y } }) =>
        Math.abs(x - at.x) < CARD_WIDTH + CLEAR && Math.abs(y - at.y) < CARD_HEIGHT + CLEAR,
    );
  while (taken()) at.y += CARD_HEIGHT + CLEAR;

  startBatch();
  const id = free?.id ?? add(VALIDATION_BLOCK, at);
  for (const source of models) {
    connect({ source, sourceHandle: portOf(source), target: id, targetHandle: "model" });
  }
  endBatch();
  return { id, wired: models.length > 0 };
}
