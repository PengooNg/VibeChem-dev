// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/arrange.ts — align and distribute selected blocks (UI_GUIDE.md §8 selection bar).
import type { XYPosition } from "@xyflow/react";

export interface Placed {
  id: string;
  position: XYPosition;
  /** Measured size; 0 before React Flow has measured the node. */
  width: number;
  height: number;
}

export type Arrange = "align-left" | "align-top" | "distribute-h" | "distribute-v";

/** New positions of `nodes`: left or top edges lined up with the outermost one, or equal gaps
 * between neighbours with the two outermost blocks kept in place. */
export function arrange(nodes: readonly Placed[], how: Arrange): Record<string, XYPosition> {
  const axis = how === "align-left" || how === "distribute-h" ? "x" : "y";
  const size = axis === "x" ? "width" : "height";
  const out: Record<string, XYPosition> = {};
  if (how.startsWith("align")) {
    const edge = Math.min(...nodes.map((n) => n.position[axis]));
    for (const n of nodes) out[n.id] = { ...n.position, [axis]: edge };
    return out;
  }
  const sorted = [...nodes].sort((a, b) => a.position[axis] - b.position[axis]);
  const first = sorted[0];
  const last = sorted.at(-1);
  if (first === undefined || last === undefined || sorted.length < 3) return out;
  const span = last.position[axis] + last[size] - first.position[axis];
  const gap = (span - sorted.reduce((sum, n) => sum + n[size], 0)) / (sorted.length - 1);
  let at = first.position[axis];
  for (const n of sorted) {
    out[n.id] = { ...n.position, [axis]: at };
    at += n[size] + gap;
  }
  return out;
}
