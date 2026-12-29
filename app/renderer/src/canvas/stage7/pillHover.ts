// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/pillHover.ts — the pill under the pointer or with the focus, so the
// canvas can light up what it chooses, or what is fitted again for it (plan_phase7.md §6.7 rule 6).
import { create } from "zustand";

export interface HoveredPill {
  nodeId: string;
  pillId: string;
  /** 0: a test that judges, or a value; 1: a test inside another one, which chooses. */
  level: 0 | 1;
}

/** Never saved and never on the undo stack. */
export const usePillHover = create<{ hovered: HoveredPill | null }>()(() => ({ hovered: null }));

export function hoverPill(hovered: HoveredPill): void {
  usePillHover.setState({ hovered });
}

/** Nothing of `nodeId` is pointed at any more, or not the pill `pillId`; another one stays. */
export function leavePill(nodeId: string, pillId?: string): void {
  const { hovered } = usePillHover.getState();
  if (hovered?.nodeId !== nodeId || (pillId !== undefined && hovered.pillId !== pillId)) return;
  usePillHover.setState({ hovered: null });
}
