// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/LibraryNode.tsx — a block placed from the library, not yet connectable.
//
// shortcut: draws `BlockWidget` (stripe, the UI_GUIDE.md §6 anatomy) with no handles and no
// parameters; T4.06 adds typed ports, run states and the chosen widget variant.
import type { Node, NodeProps } from "@xyflow/react";

import type { BlockSummary } from "@/library/useBlocks";

import { BlockWidget, type WidgetPort } from "./BlockWidget";

export type LibraryNodeType = Node<{ block: BlockSummary }, "library">;

export function LibraryNode({ data: { block } }: NodeProps<LibraryNodeType>) {
  const inputs: WidgetPort[] = block.inputs.map((p) => ({
    name: p.port_id,
    type: p.port_type,
    missing: p.required, // nothing can be connected yet
  }));
  const outputs: WidgetPort[] = block.outputs.map((p) => ({ name: p.port_id, type: p.port_type }));
  return (
    <BlockWidget
      glyph={block.block_id}
      titleKey={block.title_key}
      summary=""
      state="idle"
      fitted={block.fitted}
      inputs={inputs}
      outputs={outputs}
      zoom="near"
      variant="stripe"
    />
  );
}
