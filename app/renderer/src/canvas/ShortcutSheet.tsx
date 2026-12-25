// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/ShortcutSheet.tsx — the `?` sheet: the keyboard table of UI_GUIDE.md §8
// and the keys of the menu commands, grouped as in the menu bar. One action per row, one key
// combination per chip.
//
// Non-modal (§0 C11): a floating panel over the canvas (layer `--z-popover`, C10); `Esc`, a press
// anywhere else or the close button hides it.
import { X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";
import { useOutsidePointerDown } from "@/ui/useOutsidePointerDown";

import { useReturnFocus } from "./shortcuts";

/** The name of an action and its keys; `Mod` is Ctrl, or ⌘ on a Mac. */
type Row = readonly [labelKey: string, ...keys: string[]];

const SECTIONS: readonly (readonly [titleKey: string, rows: readonly Row[]])[] = [
  [
    "app_menu.block",
    [
      ["library.search", "/"],
      ["picker.palette", "Mod+K"],
      ["shortcuts.add_here", "shortcuts.double_click"],
      ["app_menu.block_settings", "Enter"],
      ["shortcuts.group", "Mod+G"],
      ["shortcuts.ungroup", "Mod+Shift+G"],
    ],
  ],
  [
    "app_menu.edit",
    [
      ["app_menu.undo", "Mod+Z"],
      ["app_menu.redo", "Mod+Shift+Z", "Ctrl+Y"],
      ["app_menu.cut", "Mod+X"],
      ["app_menu.copy", "Mod+C"],
      ["app_menu.paste", "Mod+V"],
      ["menu.duplicate", "Mod+D"],
      ["menu.delete", "Del", "Backspace"],
      ["app_menu.select_all", "Mod+A"],
      ["shortcuts.escape", "Esc"],
    ],
  ],
  [
    "app_menu.view",
    [
      ["canvas.hand_tool", "shortcuts.space_drag"],
      ["commands.fit", "F"],
      ["commands.fit_selection", "Shift+F"],
      ["canvas.tidy", "Mod+Shift+L"],
      ["toolbar.focus_mode", "Mod+Shift+F"],
      ["shortcuts.title", "?"],
    ],
  ],
  [
    "app_menu.run",
    [
      ["app_menu.run_all", "Mod+Enter"],
      ["toolbar.run_selected", "Mod+Shift+Enter"],
    ],
  ],
  [
    "app_menu.file",
    [
      ["tabs.new", "Mod+T"],
      ["shortcuts.next_tab", "Ctrl+Tab"],
      ["project.new", "Mod+N"],
      ["project.open", "Mod+O"],
      ["import.button", "Mod+I"],
      ["app_menu.save", "Mod+S"],
      ["app_menu.save_copy", "Mod+Shift+S"],
      ["settings.title", "Mod+,"],
    ],
  ],
];

const MOD = navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl";

export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const title = useId();
  const box = useRef<HTMLElement>(null);
  useOutsidePointerDown(true, [box], onClose);
  useReturnFocus();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault(); // the key is used up: nothing behind the sheet closes too
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  /** A menu name without the dots that say "opens a window". */
  const nameOf = (key: string) => t(key).replace(/…$/, "");

  return (
    <section
      ref={box}
      role="dialog"
      aria-modal="false"
      aria-labelledby={title}
      // Centred: the strip of the Right drawer covers the right edge of the canvas.
      className="bg-surface absolute top-3 left-1/2 -translate-x-1/2 z-(--z-popover) flex max-h-[calc(100%-1.5rem)] w-[26rem] max-w-[calc(100%-1.5rem)] flex-col rounded-lg border shadow-float"
    >
      <header className="flex items-center justify-between gap-2 border-b py-1 pr-1 pl-3">
        <h2 id={title} className="text-[13px] font-semibold">
          {t("shortcuts.title")}
        </h2>
        {/* Focus moves here so Esc, Enter and Tab work at once. */}
        <Button
          aria-label={t("shortcuts.close")}
          onClick={onClose}
          autoFocus
          className="border-0 px-2"
        >
          <X aria-hidden size={16} />
        </Button>
      </header>
      <div className="min-h-0 overflow-y-auto px-3 pb-3">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead className="sr-only">
            <tr>
              <th scope="col">{t("shortcuts.action")}</th>
              <th scope="col">{t("shortcuts.keys")}</th>
            </tr>
          </thead>
          {SECTIONS.map(([titleKey, rows]) => (
            <tbody key={titleKey}>
              <tr>
                <th
                  scope="rowgroup"
                  colSpan={2}
                  className="text-muted-foreground pt-3 pb-1 text-xs font-semibold"
                >
                  {t(titleKey)}
                </th>
              </tr>
              {rows.map(([labelKey, ...keys]) => (
                <tr key={labelKey}>
                  <td className="py-1 pr-3 break-words">{nameOf(labelKey)}</td>
                  <td className="py-1">
                    <span className="flex flex-wrap justify-end gap-1">
                      {keys.map((key) => (
                        <kbd
                          key={key}
                          className="bg-surface-2 rounded-(--radius-inner) px-1.5 py-0.5 font-sans text-xs whitespace-nowrap"
                        >
                          {key.startsWith("shortcuts.") ? t(key) : key.replace("Mod", MOD)}
                        </kbd>
                      ))}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}
