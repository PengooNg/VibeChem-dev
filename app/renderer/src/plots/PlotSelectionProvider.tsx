// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/PlotSelectionProvider.tsx — makes the points in the result of a plot block
// selectable: Shift+drag on a chart inside it writes the block's `selected_rows`.
import { type ReactNode, useMemo } from "react";

import { usePipeline } from "@/state/pipeline";

import { parseRows, SELECTED_ROWS, Selection, selectRows } from "./selectedRows";

/** Round the result of block `nodeId`; it does nothing for a block without `selected_rows`. */
export function PlotSelectionProvider({
  nodeId,
  children,
}: {
  nodeId: string;
  children: ReactNode;
}) {
  const data = usePipeline((s) => s.nodes.find((n) => n.id === nodeId)?.data);
  // The panels of a combined figure show rows of other blocks.
  const selectable = data?.blockId.startsWith("plot.") === true && data.blockId !== "plot.combine";
  const text = data?.params?.[SELECTED_ROWS];
  const value = useMemo(
    () =>
      selectable
        ? {
            rows: parseRows(text),
            select: (rows: readonly number[]) => {
              selectRows(nodeId, rows);
            },
          }
        : null,
    [selectable, text, nodeId],
  );
  return <Selection value={value}>{children}</Selection>;
}
