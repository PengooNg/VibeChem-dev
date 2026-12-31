// SPDX-License-Identifier: GPL-3.0-or-later
// Adapted from UIArc SplitButton (https://uiarc.dev, MIT licence).
// app/renderer/src/ui/SplitButton.tsx — a main action with a menu of related ones attached, on
// Radix DropdownMenu and the app's Button. Non-modal (UI_GUIDE.md §0 C11), on the menu layer (C10).
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";

import { Button, type ButtonProps } from "./Button";
import { MENU, MENU_ITEM, MENU_ITEM_OFF, MENU_SEPARATOR, MENU_SHORTCUT } from "./menuStyles";
import { cn } from "./utils";

export interface SplitButtonItem {
  /** Tells apart items with the same label; default: the label. */
  id?: string;
  label: string;
  /** A second, quieter line: the folder of a file. */
  hint?: string;
  /** Names the items from here on. */
  heading?: string;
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
  /** The keyboard opened or closed the menu: it is there, or gone, at once (UI_GUIDE.md §1.3). */
  const [byKey, setByKey] = useState(false);
  return (
    <span
      className={cn(
        "inline-flex transition-[scale] duration-(--dur-1) ease-(--ease-out) has-[button:enabled:active]:scale-[0.98]",
        "motion-reduce:transition-none motion-reduce:has-[button:enabled:active]:scale-100 in-data-[motion=reduced]:transition-none in-data-[motion=reduced]:has-[button:enabled:active]:scale-100",
      )}
    >
      <Button variant={variant} className={cn(HALF, "rounded-r-none")} {...main} />
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild disabled={menuDisabled}>
          <Button
            variant={variant}
            onPointerDown={() => {
              setByKey(false);
            }}
            onKeyDown={() => {
              setByKey(true);
            }}
            aria-label={menuLabel}
            title={menuLabel}
            className={cn(
              HALF,
              "group w-8 min-w-8 justify-center rounded-l-none px-0",
              variant === "primary" || variant === "data"
                ? "border-primary-foreground/30 border-l"
                : "border-l-0",
              main.disabled === true && !menuDisabled && "opacity-45 saturate-50",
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
            data-instant={byKey ? "" : undefined}
            onEscapeKeyDown={() => {
              setByKey(true);
            }}
            onKeyDown={(event) => {
              setByKey(true);
              event.stopPropagation(); // a letter finds an entry here, and runs nothing on the canvas
            }}
            className={`menu-pop ${MENU}`}
          >
            {items.map((item) => (
              <Fragment key={item.id ?? item.label}>
                {item.separator === true && <DropdownMenu.Separator className={MENU_SEPARATOR} />}
                {item.heading !== undefined && (
                  <DropdownMenu.Label className="text-muted-foreground px-2 pt-1 pb-0.5 text-xs">
                    {item.heading}
                  </DropdownMenu.Label>
                )}
                <DropdownMenu.Item
                  disabled={item.disabled ?? false}
                  textValue={item.label}
                  onSelect={() => {
                    item.onSelect();
                  }}
                  className={cn(
                    MENU_ITEM,
                    item.destructive === true && "text-state-error",
                    item.disabled === true && MENU_ITEM_OFF,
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
                    {item.hint !== undefined && (
                      <span title={item.hint} className="text-muted-foreground truncate text-xs">
                        {item.hint}
                      </span>
                    )}
                    {item.disabled === true && item.disabledReason !== undefined && (
                      <span className="text-xs break-words">{item.disabledReason}</span>
                    )}
                  </span>
                  {item.shortcut !== undefined && (
                    <kbd className={MENU_SHORTCUT}>{item.shortcut}</kbd>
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
