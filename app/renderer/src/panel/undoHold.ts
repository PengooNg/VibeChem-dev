// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/undoHold.ts — one undo step for a whole drag or a held button.
import { useEffect, useMemo, useRef } from "react";

import { endBatch, startBatch } from "@/state/pipeline";

export interface UndoHold {
  /** Call it before every change of the gesture; only the first one opens the undo step. */
  begin: () => void;
  /** The gesture is over. */
  end: () => void;
}

export function useUndoHold(): UndoHold {
  const open = useRef(false);
  const hold = useMemo<UndoHold>(
    () => ({
      begin: () => {
        if (open.current) return;
        open.current = true;
        startBatch();
      },
      end: () => {
        if (!open.current) return;
        open.current = false;
        endBatch();
      },
    }),
    [],
  );
  useEffect(() => hold.end, [hold]);
  return hold;
}
