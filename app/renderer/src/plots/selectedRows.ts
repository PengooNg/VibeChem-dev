// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/selectedRows.ts — the rows selected in a plot block's charts: they are its
// `selected_rows`, which its `selected` output follows.
import { createContext, useContext } from "react";

import { downstreamNodeIds } from "@/inspector/schema";
import { chainedEdges, usePipeline } from "@/state/pipeline";
import { markStale } from "@/state/run";

export const SELECTED_ROWS = "selected_rows";

export interface PlotSelection {
  rows: readonly number[];
  /** Replace the selection; no rows clears it. */
  select: (rows: readonly number[]) => void;
}

export const Selection = createContext<PlotSelection | null>(null);

/** The selection of the plot block round this chart, or `null` where points cannot be selected. */
export const usePlotSelection = (): PlotSelection | null => useContext(Selection);

/** The row numbers in `selected_rows` ("3, 7"); the engine reports what is no number. */
export function parseRows(value: unknown): number[] {
  if (typeof value !== "string") return [];
  const items = value.split(",").map((item) => item.trim());
  return [...new Set(items.filter((item) => /^-?\d+$/.test(item)).map(Number))];
}

/** The `selected` output of a plot block without a selection is its input once more: nothing new to show. */
export const repeatsInput = (portId: string, params: Record<string, unknown> | undefined) =>
  portId === "selected" && parseRows(params?.[SELECTED_ROWS]).length === 0;

/** Write the selected rows of a block as one undo entry; what depends on them is out of date. */
export function selectRows(nodeId: string, rows: readonly number[]): void {
  const { nodes, setParam, resetParam } = usePipeline.getState();
  const node = nodes.find((n) => n.id === nodeId);
  const before = node?.data.params?.[SELECTED_ROWS] ?? "";
  const next = rows.join(",");
  if (node === undefined || next === before) return;
  if (next === "") resetParam(nodeId, SELECTED_ROWS);
  else setParam(nodeId, SELECTED_ROWS, next);
  const { edges, execGroups } = usePipeline.getState();
  markStale(downstreamNodeIds(nodeId, [...chainedEdges(edges, execGroups)]));
}
