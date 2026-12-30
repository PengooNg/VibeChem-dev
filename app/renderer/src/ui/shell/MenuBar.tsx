// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/shell/MenuBar.tsx — File, Edit, View, … under the title bar (Windows, Linux).
//
// The main process sends the finished menu (main/menu.ts) and does what is picked, so this is the
// native menu drawn by the page: same entries, shortcuts and states. Keys as in a native menu bar:
// Alt or F10 goes to it and back, Alt+letter opens a menu, ← → go to the next menu, Esc leaves. The
// element that had the focus gets it back before a command runs, so Edit → Paste means that field.
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronRight, Circle } from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { AppMenuItem } from "@/api/client";
import { enterMenuBar, focusedElement, isInMenuBar } from "@/state/commands";
import { MENU, MENU_ITEM, MENU_ITEM_OFF, MENU_SEPARATOR, MENU_SHORTCUT } from "@/ui/menuStyles";
import { cn } from "@/ui/utils";

import { type Mnemonic, mnemonics } from "./mnemonics";

/** "File" with its F underlined while Alt is in use; "ファイル(F)" where no letter of it is on a key. */
function MenuName({ label, letter, at, marked }: Mnemonic & { label: string; marked: boolean }) {
  if (at < 0) return <>{`${label}(${letter.toUpperCase()})`}</>;
  const chars = [...label];
  return (
    <>
      {chars.slice(0, at).join("")}
      <span className={marked ? "underline underline-offset-2" : undefined}>{chars[at]}</span>
      {chars.slice(at + 1).join("")}
    </>
  );
}

function MenuItems({
  items,
  onPick,
  onKeyDown,
}: {
  items: readonly AppMenuItem[];
  onPick: (id: string) => void;
  /** For the submenus. */
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
}) {
  return items.map((item, i) => {
    const { id, type, label, shortcut, enabled, checked, submenu } = item;
    if (type === "separator" || id === undefined) {
      return <DropdownMenu.Separator key={`separator ${String(i)}`} className={MENU_SEPARATOR} />;
    }
    const className = cn(MENU_ITEM, "relative pl-8", !enabled && `${MENU_ITEM_OFF} opacity-45`);
    if (submenu !== undefined) {
      return (
        <DropdownMenu.Sub key={id}>
          <DropdownMenu.SubTrigger
            disabled={!enabled}
            className={cn(className, "data-[state=open]:bg-hover")}
          >
            <span className="flex-1">{label}</span>
            <ChevronRight aria-hidden size={14} className="text-muted-foreground" />
          </DropdownMenu.SubTrigger>
          <DropdownMenu.Portal>
            <DropdownMenu.SubContent
              data-menu-bar
              data-layer="float"
              loop
              collisionPadding={8}
              onKeyDown={onKeyDown}
              className={cn(
                MENU,
                "max-h-(--radix-dropdown-menu-content-available-height) min-w-40 overflow-y-auto",
              )}
            >
              <MenuItems items={submenu} onPick={onPick} onKeyDown={onKeyDown} />
            </DropdownMenu.SubContent>
          </DropdownMenu.Portal>
        </DropdownMenu.Sub>
      );
    }
    const props = {
      disabled: !enabled,
      textValue: label,
      "aria-keyshortcuts": shortcut?.replace("Ctrl", "Control"),
      className,
      onSelect: () => {
        onPick(id);
      },
    };
    const content = (
      <>
        <span className="flex-1">{label}</span>
        {shortcut !== undefined && (
          <kbd aria-hidden className={MENU_SHORTCUT}>
            {shortcut}
          </kbd>
        )}
      </>
    );
    if (type === "normal") {
      return (
        <DropdownMenu.Item key={id} {...props}>
          {content}
        </DropdownMenu.Item>
      );
    }
    return (
      <DropdownMenu.CheckboxItem
        key={id}
        {...props}
        checked={checked}
        {...(type === "radio" ? { role: "menuitemradio" } : {})}
      >
        <DropdownMenu.ItemIndicator className="absolute left-2 inline-flex">
          {type === "radio" ? (
            <Circle aria-hidden size={8} fill="currentColor" className="m-1" />
          ) : (
            <Check aria-hidden size={16} />
          )}
        </DropdownMenu.ItemIndicator>
        {content}
      </DropdownMenu.CheckboxItem>
    );
  });
}

/** Whether this window draws the app's own menu bar (not macOS, with its system menu). */
function hasMenuBar(): boolean {
  return window.vibechem?.onAppMenu !== undefined && !navigator.userAgent.includes("Mac");
}

export function MenuBar() {
  const { t } = useTranslation();
  const [menus, setMenus] = useState<readonly AppMenuItem[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  /** The menu name that Tab stops at. */
  const [current, setCurrent] = useState(0);
  const [marked, setMarked] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  /** `open`, known before the next render: closing one menu must not close the one opened since. */
  const opened = useRef<string | null>(null);

  useEffect(() => window.vibechem?.onAppMenu?.(setMenus), []);

  const letters = mnemonics(menus);
  const names = () => [...(bar.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];

  const show = (index: number) => {
    enterMenuBar();
    opened.current = menus[index]?.id ?? null;
    setOpen(opened.current);
    setCurrent(index);
  };
  /** Close what is open and give the focus back. */
  const leave = () => {
    opened.current = null;
    setOpen(null);
    setMarked(false);
    if (!isInMenuBar(document.activeElement)) {
      enterMenuBar(null);
      return;
    }
    const before = focusedElement();
    enterMenuBar(null); // no stale field survives the bar
    if (before?.isConnected === true && before !== document.body) {
      (before as HTMLElement | SVGElement).focus({ preventScroll: true });
    } else (document.activeElement as HTMLElement).blur();
  };
  /** To the menu name `by` steps on, round the ends; its menu opens when one is open. */
  const step = (from: number, by: number) => {
    const next = (from + by + menus.length) % menus.length;
    if (opened.current !== null) show(next);
    else names()[next]?.focus();
  };
  const pick = (id: string) => {
    leave();
    window.vibechem?.pickMenuItem?.(id);
  };

  /** ← → in an open menu go to the menu beside it, unless they open or close a submenu. */
  const onMenuKey = (i: number, inSubmenu: boolean) => (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey) return;
    event.stopPropagation(); // a letter finds an entry here, and runs nothing on the canvas
    const opensSubmenu = (event.target as Element).getAttribute("aria-haspopup") !== null;
    if (event.key === "ArrowRight" && !opensSubmenu) step(i, 1);
    else if (event.key === "ArrowLeft" && !inSubmenu) step(i, -1);
    else return;
    event.preventDefault();
  };

  const latest = useRef({ show, leave, names, letters });
  useEffect(() => {
    latest.current = { show, leave, names, letters };
  });
  useEffect(() => {
    if (!hasMenuBar()) return;
    /** Alt went down and nothing else has happened since. */
    let alone = false;
    /** An arrow was pressed with this Alt, so letting go of it does nothing. */
    let moved = false;
    const inUse = () => opened.current !== null || isInMenuBar(document.activeElement);
    const toggle = () => {
      if (inUse()) latest.current.leave();
      else {
        enterMenuBar();
        latest.current.names()[0]?.focus();
        setMarked(true);
      }
    };
    const onDown = (event: KeyboardEvent) => {
      const { key, altKey, ctrlKey, shiftKey, metaKey, isComposing } = event;
      if (key === "Alt" && event.repeat) return;
      alone = false;
      if (isComposing || event.keyCode === 229 || ctrlKey || shiftKey || metaKey) return;
      if (document.querySelector('[aria-modal="true"]') !== null) return;
      if (key === "Alt") {
        alone = true;
        moved = false;
        setMarked(true);
      } else if (key === "F10" && !altKey) {
        event.preventDefault();
        toggle();
      } else if (altKey && key.startsWith("Arrow")) {
        moved = true; // Alt+arrow moves a tab or a page of the documentation: not a menu key
        if (!inUse()) setMarked(false);
      } else if (altKey) {
        const at = latest.current.letters.findIndex(({ letter }) => letter === key.toLowerCase());
        if (at < 0) return;
        event.preventDefault(); // seen by the menu, which marks its first entry for the keyboard
        latest.current.show(at);
      }
    };
    const onUp = (event: KeyboardEvent) => {
      if (event.key !== "Alt") return;
      if (moved) event.preventDefault();
      if (alone) {
        event.preventDefault();
        toggle();
      } else if (!inUse()) setMarked(false);
      alone = false;
    };
    const cancel = () => {
      alone = false;
      if (!inUse()) setMarked(false);
    };
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("pointerdown", cancel, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("blur", cancel);
    };
  }, []);

  // macOS has its menu at the top of the screen, a plain browser has none.
  if (!hasMenuBar()) return null;

  return (
    <div
      ref={bar}
      role="menubar"
      aria-label={t("app_menu.bar")}
      data-menu-bar
      className="flex min-h-8 min-w-0 flex-wrap items-center px-1"
    >
      {menus.map((menu, i) => {
        const { id = "", label, submenu = [] } = menu;
        const { letter = "", at = -1 } = letters[i] ?? {};
        return (
          <DropdownMenu.Root
            key={id}
            modal={false}
            open={open === id}
            onOpenChange={(next) => {
              if (next) show(i);
              else if (opened.current === id) leave();
            }}
          >
            <DropdownMenu.Trigger
              role="menuitem"
              tabIndex={i === current ? 0 : -1}
              aria-keyshortcuts={`Alt+${letter.toUpperCase()}`}
              onPointerDown={() => {
                setMarked(false);
              }}
              onPointerEnter={() => {
                if (opened.current !== null && opened.current !== id) show(i);
              }}
              onFocus={(event) => {
                const from = event.relatedTarget;
                // A mouse click on the bar may come from the body, the canvas or nowhere at all:
                // either way the field that had focus before the canvas is no longer behind it.
                const meaningful =
                  from instanceof Element &&
                  from.isConnected &&
                  from !== document.body &&
                  from !== document.documentElement &&
                  from.closest(".react-flow") === null;
                if (meaningful)
                  enterMenuBar(from); // by Tab or from a field; ignores a menu item
                else enterMenuBar(null);
                setCurrent(i);
              }}
              onKeyDown={(event) => {
                if (event.ctrlKey || event.metaKey || event.altKey) return;
                event.stopPropagation(); // no key pressed here is a shortcut of the canvas
                const letterAt = letters.findIndex((m) => m.letter === event.key.toLowerCase());
                if (event.key === "ArrowRight") step(i, 1);
                else if (event.key === "ArrowLeft") step(i, -1);
                else if (event.key === "Home") names()[0]?.focus();
                else if (event.key === "End") names().at(-1)?.focus();
                else if (event.key === "Escape") leave();
                else if (letterAt >= 0) show(letterAt);
                else return;
                event.preventDefault();
              }}
              className="brutal-quiet hover:bg-hover data-[state=open]:bg-hover focus-visible:outline-focus h-8 cursor-pointer rounded-md px-2 text-[13px] whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2"
            >
              <MenuName label={label} letter={letter} at={at} marked={marked} />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                data-menu-bar
                data-layer="float"
                align="start"
                loop
                collisionPadding={8}
                onCloseAutoFocus={(event) => {
                  event.preventDefault(); // `leave` has given the focus back
                }}
                onKeyDown={onMenuKey(i, false)}
                className={cn(
                  MENU,
                  "max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto",
                )}
              >
                <MenuItems items={submenu} onPick={pick} onKeyDown={onMenuKey(i, true)} />
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        );
      })}
    </div>
  );
}
