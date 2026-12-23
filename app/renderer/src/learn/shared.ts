// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/shared.ts — what several docs components share.

/** A text link drawn as a 32 px high button. */
export const LINK =
  "text-primary hover:bg-surface-2 focus-visible:outline-focus inline-flex min-h-8 max-w-full cursor-pointer items-center rounded-md px-2 text-left text-[13px] active:scale-[0.98] focus-visible:outline-2 focus-visible:-outline-offset-2";

export const prefersReducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
