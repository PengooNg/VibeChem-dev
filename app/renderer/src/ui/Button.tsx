// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/Button.tsx — the one button of the app (shadcn/ui pattern, UI_GUIDE.md §0).
//
// Built in: C1 hit area >= 32 px (`h-8`, primary >= 40 px wide), C7 press scale and `--dur-1`,
// C9 default cursor (`not-allowed` when disabled), C13 2 px `--focus` ring with 2 px offset.
import type { ButtonHTMLAttributes } from "react";

import { cn } from "./utils";

const VARIANT = {
  primary: "bg-primary text-primary-foreground min-w-10 justify-center hover:opacity-90",
  outline: "hover:bg-surface-2 border",
  ghost: "hover:bg-surface-2",
} as const;

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof VARIANT;
}

export function Button({ variant = "outline", className, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex h-8 cursor-default items-center gap-1.5 rounded-md px-3 font-medium whitespace-nowrap",
        "transition-[background-color,opacity,scale] duration-(--dur-1) ease-(--ease-out) active:scale-[0.98] motion-reduce:transition-none",
        "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2",
        "disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100",
        VARIANT[variant],
        className,
      )}
      {...rest}
    />
  );
}
