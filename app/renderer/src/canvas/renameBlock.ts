// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/renameBlock.ts — which block Rename block is for, and the change itself.
import { create } from "zustand";

import { usePipeline } from "@/state/pipeline";

/** The block being renamed, or `null`. */
export const useRenameBlock = create<{ id: string | null }>()(() => ({ id: null }));

export function renameBlock(nodeId: string, name: string): void {
  const label = name.trim() === "" ? null : name.trim();
  const node = usePipeline.getState().nodes.find((n) => n.id === nodeId);
  if (node === undefined || (node.data.label ?? null) === label) return;
  usePipeline.setState((s) => ({
    nodes: s.nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, label } } : n)),
  }));
}
