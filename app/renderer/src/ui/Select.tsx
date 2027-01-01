// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/Select.tsx — shared native `<select>` styled with design tokens and a crisp chevron.
import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";

import { cn } from "./utils";

const SIZE = {
  sm: "h-7 px-2 pr-7 text-xs",
  md: "h-8 px-2 pr-7 text-xs",
} as const;

export interface SelectProps extends Omit<ComponentProps<"select">, "size"> {
  size?: keyof typeof SIZE;
  /** Optional classes for the outer positioning wrapper (e.g. `w-full` or `flex-1`). */
  wrapperClassName?: string;
}

export function Select({
  size = "md",
  className,
  wrapperClassName,
  disabled,
  ...rest
}: SelectProps) {
  return (
    <span className={cn("relative inline-flex items-center", wrapperClassName)}>
      <select
        disabled={disabled}
        className={cn(
          "bg-surface text-foreground border-border hover:border-node-border",
          "w-full cursor-pointer appearance-none rounded-md border shadow-(--shadow-control)",
          "transition-[border-color,background-color] duration-(--dur-1) ease-(--ease-out)",
          "motion-reduce:transition-none in-data-[motion=reduced]:transition-none",
          "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2",
          "disabled:hover:border-border disabled:cursor-not-allowed disabled:opacity-45",
          SIZE[size],
          className,
        )}
        {...rest}
      />
      <ChevronDown
        aria-hidden
        size={13}
        className={cn(
          "text-muted-foreground pointer-events-none absolute right-2 shrink-0",
          disabled && "opacity-45",
        )}
      />
    </span>
  );
}
