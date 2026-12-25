// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pickers/useProposal.ts — fills in a setting that nobody has chosen yet.
import { useEffect, useRef } from "react";

/**
 * Calls `propose` once for each `key` while the panel shows the block (`null`: nothing to propose), so
 * an undo of the proposal is not overruled.
 */
export function useProposal(key: string | null, propose: () => void): void {
  const proposed = useRef<string | null>(null);
  useEffect(() => {
    if (key === null || proposed.current === key) return;
    proposed.current = key;
    propose();
  });
}
