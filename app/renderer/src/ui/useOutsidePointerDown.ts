// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/useOutsidePointerDown.ts — close a popover when a pointer goes down outside it.
// Listens on `window` in the capture phase, so a drag, zoom or pane listener that stops `mousedown`
// or `click` cannot keep the panel open.
import { type RefObject, useEffect, useRef } from "react";

export type OutsidePointerRef = RefObject<Element | null> | Element | null;

/**
 * Calls `onClose` on a pointer down outside every element of `refs`, while `open` is true.
 */
export function useOutsidePointerDown(
  open: boolean,
  refs: readonly OutsidePointerRef[],
  onClose: () => void,
): void {
  const latest = useRef({ refs, onClose });
  useEffect(() => {
    latest.current = { refs, onClose };
  });

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      const inside = latest.current.refs.some((ref) => {
        const element = ref instanceof Element ? ref : (ref?.current ?? null);
        return element !== null && element.contains(target);
      });
      if (!inside) latest.current.onClose();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open]);
}
