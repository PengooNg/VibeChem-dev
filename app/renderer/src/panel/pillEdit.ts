// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pillEdit.ts — tells opening a pill for editing from only clicking it: a click
// shows its setting in the open Block panel, but leaves the keyboard on the pill.
import { create } from "zustand";

/** A pill was opened; the Block panel takes the focus and sets this back. */
export const usePillEdit = create<{ asked: boolean }>()(() => ({ asked: false }));
