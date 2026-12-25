// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/useRoomForPlots.ts — whether the drawer is high enough for the interactive plots:
// in a low window their controls alone would fill it (the same limit as in panel/BlockPanel.tsx).
import { useSyncExternalStore } from "react";

const LOW = "(height < 45rem)";
/** jsdom has no `matchMedia`. */
const query = () => (typeof window.matchMedia === "function" ? window.matchMedia(LOW) : null);

function subscribe(changed: () => void): () => void {
  const media = query();
  media?.addEventListener("change", changed);
  return () => {
    media?.removeEventListener("change", changed);
  };
}

export const useRoomForPlots = (): boolean =>
  useSyncExternalStore(subscribe, () => query()?.matches !== true);
