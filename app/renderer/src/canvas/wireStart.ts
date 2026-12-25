// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/wireStart.ts — where the wire being drawn starts. Every block card shows
// which of its ports may take the wire, and 200 cards do not fit into one frame: they hear of it
// after the frame that shows the wire. (`useDeferredValue` never got there: every move of the
// pointer started its work again.)
import type { HandleType } from "@xyflow/react";
import { create } from "zustand";

export interface WireStart {
  nodeId: string;
  id: string | null;
  type: HandleType;
}

export const useWireStart = create<{ from: WireStart | null }>()(() => ({ from: null }));

let frame = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
/** Tell the cards that a wire starts at `from`, or with `null` that there is none any more. */
export function announceWire(from: WireStart | null): void {
  cancelAnimationFrame(frame);
  clearTimeout(timer);
  frame = requestAnimationFrame(() => {
    timer = setTimeout(() => {
      useWireStart.setState({ from });
    }, 0);
  });
}
