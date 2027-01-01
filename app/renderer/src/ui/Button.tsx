// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/Button.tsx — the one button of the app (shadcn/ui pattern, UI_GUIDE.md §0).
//
// Built in: C1 hit area >= 32 px (`h-8`, primary >= 40 px wide), C7 press scale,
// C9 hand cursor (plan_phase7.md §4; `not-allowed` when disabled), C13 2 px `--focus` ring with 2 px offset.
import type { ComponentProps } from "react";

import { cn } from "./utils";

const VARIANT = {
  primary:
    "bg-primary shadow-(--shadow-solid) text-primary-foreground min-w-10 justify-center enabled:hover:bg-[color-mix(in_oklab,var(--primary)_88%,var(--foreground))]",
  /** Import data: its own blue, brighter than the glyphs of the Data class. */
  data: "bg-(--import-action) shadow-(--shadow-solid) text-(--import-action-fg) min-w-10 justify-center enabled:hover:bg-[color-mix(in_oklab,var(--import-action)_88%,var(--foreground))]",
  outline:
    "bg-surface border-border shadow-(--shadow-control) hover:bg-hover hover:border-node-border disabled:hover:border-border border disabled:hover:bg-surface",
} as const;

export interface ButtonProps extends ComponentProps<"button"> {
  variant?: keyof typeof VARIANT;
}

export function Button({ variant = "outline", className, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-3 font-medium whitespace-nowrap",
        // `scale`, not `transform`: Tailwind 4 presses with the CSS property `scale`.
        "transition-[background-color,border-color,color,box-shadow,scale] duration-(--dur-1) ease-(--ease-out) active:scale-[0.98]",
        "motion-reduce:transition-none motion-reduce:active:scale-100 in-data-[motion=reduced]:transition-none in-data-[motion=reduced]:active:scale-100",
        "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2",
        "disabled:cursor-not-allowed disabled:opacity-45 disabled:saturate-50 disabled:active:scale-100",
        VARIANT[variant],
        className,
      )}
      {...rest}
    />
  );
}
