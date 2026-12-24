// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/nodes.ts — block names, the selected block, and showing a block on the canvas.
import type { TFunction } from "i18next";

import { useCanvasView } from "@/state/canvasView";
import { useExecution } from "@/state/execution";
import { type PipelineNode, usePipeline } from "@/state/pipeline";

/** The user's name for a block, else the block's own title. */
export function blockName(node: PipelineNode, t: TFunction): string {
  const { label, blockId } = node.data;
  return label ?? t(`blocks.${blockId}.title`, { defaultValue: blockId });
}

/** The selected block, when exactly one is. */
export function useSelectedNode(): PipelineNode | undefined {
  return usePipeline((s) => {
    const selected = s.nodes.filter((n) => n.selected === true);
    return selected.length === 1 ? selected[0] : undefined;
  });
}

/** Select one block and bring it to the middle of the canvas. */
export function showNode(nodeId: string): void {
  const { nodes, edges, groups, onNodesChange, onEdgesChange } = usePipeline.getState();
  const view = useCanvasView.getState();
  // Inside a group the canvas shows only that group's blocks.
  const inside = groups.find((g) => g.group_id === view.entered)?.node_ids;
  if (view.entered !== null && inside?.includes(nodeId) !== true) view.leave();
  view.select(null);
  onNodesChange(nodes.map((n) => ({ type: "select", id: n.id, selected: n.id === nodeId })));
  onEdgesChange(edges.map((e) => ({ type: "select", id: e.id, selected: false })));
  useExecution.getState().requestFocusNode(nodeId);
}
