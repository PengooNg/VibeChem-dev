// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/AddMenu.tsx — what the "+" of a node or of the Block panel offers:
// a kind of test, or a setting to try values of (plan_phase7.md §6.3).
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Plus } from "lucide-react";
import type { ComponentProps, ReactElement, SyntheticEvent } from "react";

import { MENU_ITEM, MENU_ITEM_OFF } from "@/ui/menuStyles";
import { cn } from "@/ui/utils";

export interface AddItem {
  id: string;
  label: string;
  /** Why it cannot be added now; without it, it can. */
  offReason?: string;
}

export interface AddMenuProps {
  items: readonly AddItem[];
  onAdd: (id: string) => void;
  onOpenChange?: (open: boolean) => void;
}

/** The menu is a portal, but its events still reach the node in React's tree. */
const stop = (event: SyntheticEvent) => {
  event.stopPropagation();
};

/** `children` is the button that opens the menu. */
export function AddMenu({
  items,
  onAdd,
  onOpenChange,
  children,
}: AddMenuProps & { children: ReactElement }) {
  return (
    <DropdownMenu.Root modal={false} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>{children}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          data-layer="float"
          onClick={stop}
          onDoubleClick={stop}
          onPointerDown={stop}
          onKeyDown={stop} // a letter finds an entry here, and runs nothing on the canvas
          className="menu-pop bg-surface text-foreground shadow-float z-(--z-popover) max-h-(--radix-dropdown-menu-content-available-height) max-w-80 min-w-44 overflow-y-auto rounded-lg border p-1"
        >
          {items.map(({ id, label, offReason }) => (
            <DropdownMenu.Item
              key={id}
              data-add={id}
              disabled={offReason !== undefined}
              textValue={label}
              onSelect={() => {
                onAdd(id);
              }}
              className={cn(MENU_ITEM, offReason !== undefined && MENU_ITEM_OFF)}
            >
              <span className="min-w-0 flex-1 break-words">{label}</span>
              {offReason !== undefined && <span className="shrink-0 text-xs">{offReason}</span>}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** A round "+" on the outline: 16 px drawn, 32 px to hit. */
export function Knob({
  label,
  className,
  onClick,
  ...rest
}: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      {...rest}
      type="button"
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick?.(event);
      }}
      onDoubleClick={stop}
      className={cn(
        "nodrag nopan bg-surface text-foreground border-node-border hover:bg-focus hover:border-focus hover:text-primary-foreground absolute grid size-4 scale-50 cursor-pointer place-items-center rounded-full border opacity-0 after:absolute after:-inset-2 after:content-['']",
        "transition-[scale,opacity,background-color] duration-(--dur-2) ease-(--ease-out) motion-reduce:transition-none",
        "focus-visible:scale-100 focus-visible:opacity-100 focus-visible:outline-offset-2",
        "focus-visible:outline-focus focus-visible:outline-2",
        // Its menu is open: it stays, wherever the pointer is.
        "data-[state=open]:scale-100 data-[state=open]:opacity-100",
        className,
      )}
    >
      <Plus aria-hidden size={10} strokeWidth={2.5} />
    </button>
  );
}

/** The "+" at the lower edge of a node. The node round it is a `group/node`. */
export function AddKnob({ label, ...menu }: AddMenuProps & { label: string }) {
  return (
    <AddMenu {...menu}>
      <Knob
        label={label}
        className="-bottom-2 left-1/2 -ml-2 group-hover/node:scale-100 group-hover/node:opacity-100"
      />
    </AddMenu>
  );
}
