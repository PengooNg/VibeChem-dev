// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/menuStyles.ts — the look every drop-down menu shares (SplitButton, MenuBar).

export const MENU =
  "bg-surface text-foreground shadow-float z-(--z-popover) max-w-96 min-w-60 rounded-lg border p-1";

export const MENU_ITEM =
  "data-[highlighted]:bg-surface-2 focus-visible:outline-focus flex min-h-8 cursor-pointer items-center gap-4 rounded-sm px-2 py-1 text-[13px] outline-none focus-visible:outline-2 focus-visible:-outline-offset-2";

export const MENU_ITEM_OFF = "text-muted-foreground cursor-not-allowed";

export const MENU_SHORTCUT = "text-muted-foreground shrink-0 pl-2 font-mono text-xs";

export const MENU_SEPARATOR = "bg-border my-1 h-px";
