// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/Button.tsx — the one button of the app (shadcn/ui pattern, UI_GUIDE.md §0).
//
// Built in: C1 hit area >= 32 px (`h-8`, primary >= 40 px wide), C7 press scale (140 ms),
// C9 hand cursor (plan_phase7.md §4; `not-allowed` when disabled), C13 2 px `--focus` ring with 2 px offset.
import type { ComponentProps } from "react";

import { cn } from "./utils";

const VARIANT = {
  primary:
    "bg-primary text-primary-foreground min-w-10 justify-center enabled:hover:bg-[color-mix(in_oklab,var(--primary)_88%,var(--foreground))]",
  data: "bg-(--block-data) text-primary-foreground min-w-10 justify-center enabled:hover:bg-[color-mix(in_oklab,var(--block-data)_88%,var(--foreground))]",
  outline:
    "hover:bg-hover hover:border-node-border disabled:hover:border-border border disabled:hover:bg-transparent",
} as const;

export interface ButtonProps extends ComponentProps<"button"> {
  variant?: keyof typeof VARIANT;
  /** The ink line and hard shadow of the top bar (index.css `.brutal-btn`); never in a panel. */
  brutal?: boolean;
}

export function Button({
  variant = "outline",
  brutal = false,
  className,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-3 font-medium whitespace-nowrap",
        !brutal &&
          "transition-[background-color,border-color,opacity,scale] duration-[140ms] ease-(--ease-out) active:scale-[0.97] motion-reduce:transition-none",
        "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2",
        "disabled:cursor-not-allowed disabled:opacity-45 disabled:saturate-50 disabled:active:scale-100",
        VARIANT[variant],
        brutal && "brutal-btn",
        brutal &&
          variant === "outline" &&
          "bg-(--brutal-surface) disabled:hover:bg-(--brutal-surface)",
        className,
      )}
      {...rest}
    />
  );
}
