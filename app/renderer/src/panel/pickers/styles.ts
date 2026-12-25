// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pickers/styles.ts — class names the pickers share.
import { FOCUS } from "@/panel/FieldRow";

export const CHIP =
  "hover:bg-surface-2 inline-flex min-h-8 max-w-full min-w-8 cursor-pointer items-center justify-center " +
  "gap-1 rounded-md border px-2 text-xs transition-colors duration-(--dur-1) motion-reduce:transition-none " +
  `disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS}`;
export const LINK_BUTTON =
  "text-primary min-h-8 cursor-pointer rounded-md px-1 text-xs font-medium hover:underline " +
  FOCUS;
