// SPDX-License-Identifier: GPL-3.0-or-later
// Adapted from UIArc SplitButton (https://uiarc.dev, MIT licence).
// app/renderer/src/ui/SplitButton.tsx — a main action with a menu of related ones attached, on
// Radix DropdownMenu and the app's Button. Non-modal (UI_GUIDE.md §0 C11), on the menu layer (C10).
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import { Button, type ButtonProps } from "./Button";
import { cn } from "./utils";

export interface SplitButtonItem {
  label: string;
  icon?: ReactNode;
  /** Shown at the right; the caller binds the keys. */
  shortcut?: string;
  disabled?: boolean;
  /** Shown under the label while the item is disabled. */
  disabledReason?: string;
  /** Draws a divider above the item. */
  separator?: boolean;
  destructive?: boolean;
  onSelect: () => void;
}

export interface SplitButtonProps extends Omit<ButtonProps, "className"> {
  items: readonly SplitButtonItem[];
  /** Accessible name of the chevron button and its menu. */
  menuLabel: string;
  /** Turns the menu off; `disabled` stops only the main action. */
  menuDisabled?: boolean;
}

/** The wrapper presses as one piece, so the halves never part. */
const HALF = "relative focus-visible:z-10 active:scale-100";

export function SplitButton({
  items,
  menuLabel,
  menuDisabled = false,
  variant = "outline",
  ...main
}: SplitButtonProps) {
  return (
    <span className="inline-flex transition-[scale] duration-[140ms] ease-(--ease-out) has-[button:enabled:active]:scale-[0.97] motion-reduce:transition-none">
      <Button variant={variant} className={cn(HALF, "rounded-r-none")} {...main} />
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild disabled={menuDisabled}>
          <Button
            variant={variant}
            aria-label={menuLabel}
            title={menuLabel}
            className={cn(
              HALF,
              "group w-8 min-w-8 justify-center rounded-l-none px-0",
              variant === "primary" ? "border-primary-foreground/30 border-l" : "border-l-0",
              main.disabled === true &&
                !menuDisabled &&
                "opacity-55 saturate-50 hover:opacity-85 hover:saturate-100",
            )}
          >
            <ChevronDown
              aria-hidden
              size={16}
              className="transition-transform duration-(--dur-2) ease-(--ease-out) group-data-[state=open]:rotate-180 motion-reduce:transition-none"
            />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={4}
            collisionPadding={8}
            data-layer="float"
            className="menu-pop bg-surface text-foreground shadow-float z-(--z-popover) max-w-96 min-w-60 rounded-lg border p-1"
          >
            {items.map((item) => (
              <Fragment key={item.label}>
                {item.separator === true && (
                  <DropdownMenu.Separator className="bg-border my-1 h-px" />
                )}
                <DropdownMenu.Item
                  disabled={item.disabled ?? false}
                  textValue={item.label}
                  onSelect={() => {
                    item.onSelect();
                  }}
                  className={cn(
                    "data-[highlighted]:bg-surface-2 focus-visible:outline-focus flex min-h-8 cursor-pointer items-center gap-4 rounded-sm px-2 py-1 text-[13px] outline-none focus-visible:outline-2 focus-visible:-outline-offset-2",
                    item.destructive === true && "text-state-error",
                    item.disabled === true && "text-muted-foreground cursor-not-allowed",
                  )}
                >
                  {item.icon !== undefined && (
                    <span
                      aria-hidden
                      className={cn("inline-flex shrink-0", item.disabled === true && "opacity-45")}
                    >
                      {item.icon}
                    </span>
                  )}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={cn("break-words", item.disabled === true && "opacity-45")}>
                      {item.label}
                    </span>
                    {item.disabled === true && item.disabledReason !== undefined && (
                      <span className="text-xs break-words">{item.disabledReason}</span>
                    )}
                  </span>
                  {item.shortcut !== undefined && (
                    <kbd className="text-muted-foreground shrink-0 pl-2 font-mono text-xs">
                      {item.shortcut}
                    </kbd>
                  )}
                </DropdownMenu.Item>
              </Fragment>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </span>
  );
}
