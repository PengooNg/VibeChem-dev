// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/placedBlocks.ts — blocks added from the library and where they sit.
import type { XYPosition } from "@xyflow/react";

import type { BlockSummary } from "@/library/useBlocks";

import type { LibraryNodeType } from "./LibraryNode";

export interface PlacedBlock {
  blockId: string;
  /** Drop point in canvas coordinates; absent for a block added with a click or Enter. */
  position?: XYPosition;
}

const COLUMNS = 3;

/** Nodes of the placed blocks; those without a drop point fill a grid under the fixed pipeline. */
export function placedNodes(
  placed: readonly PlacedBlock[],
  blocks: readonly BlockSummary[],
  label: (block: BlockSummary) => string,
): LibraryNodeType[] {
  let slot = 0;
  return placed.flatMap(({ blockId, position }, index): LibraryNodeType[] => {
    const block = blocks.find((b) => b.block_id === blockId);
    if (block === undefined) return [];
    let at = position;
    if (at === undefined) {
      at = { x: (slot % COLUMNS) * 220, y: 160 + Math.floor(slot / COLUMNS) * 170 };
      slot += 1;
    }
    return [
      {
        id: `placed-${String(index)}`,
        type: "library",
        ariaLabel: label(block),
        position: at,
        data: { block },
      },
    ];
  });
}
