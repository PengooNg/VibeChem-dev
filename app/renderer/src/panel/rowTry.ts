// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/rowTry.ts — "Try several" of the setting in a row: the Block panel gives it to
// the row (FieldRow.tsx) past the control between them.
import { createContext, type ReactNode } from "react";

export interface RowTry {
  editor: ReactNode;
  /** Said beside the value while several are tried: it is only what the preview shows. */
  previewing: string | null;
  /** When true, the tune control replaces the single-mode control in place. */
  morphed?: boolean;
}
export const RowTryContext = createContext<RowTry | null>(null);
