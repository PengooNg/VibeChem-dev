// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/nodes.ts — block names, the selected block, and showing a block on the canvas.
import type { TFunction } from "i18next";
import { useShallow } from "zustand/react/shallow";

import { useCanvasView } from "@/state/canvasView";
import { useExecution } from "@/state/execution";
import { type PipelineNode, usePipeline } from "@/state/pipeline";

/** The user's name for a block, else the block's own title. */
export function blockName(node: Pick<PipelineNode, "data">, t: TFunction): string {
  const { label, blockId } = node.data;
  return label ?? t(`blocks.${blockId}.title`, { defaultValue: blockId });
}

/** The selected block, when exactly one is. Without its place: a drag does not wake its readers. */
export function useSelectedNode(): Pick<PipelineNode, "id" | "data"> | undefined {
  return usePipeline(
    useShallow((s) => {
      const [node, ...others] = s.nodes.filter((n) => n.selected === true);
      return node === undefined || others.length > 0 ? undefined : { id: node.id, data: node.data };
    }),
  );
}

let seen: PipelineNode[] = [];
let list: PipelineNode[] = [];
/** One look for all readers of the same nodes: a drag makes new ones in every frame. */
function blockList(nodes: PipelineNode[]): PipelineNode[] {
  if (nodes === seen) return list;
  seen = nodes;
  const isSame =
    nodes.length === list.length &&
    nodes.every((n, i) => n.id === list[i]?.id && n.data === list[i].data);
  if (!isSame) list = nodes;
  return list;
}

/**
 * The blocks, as the same array while they are only moved, measured or selected. Read `id` and
 * `data` from it and nothing else: the rest may be out of date.
 */
export function useBlockList(): PipelineNode[] {
  return usePipeline((s) => blockList(s.nodes));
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
