// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/ShortcutSheet.tsx — the `?` sheet: the keyboard table of UI_GUIDE.md §8
// and the keys of the menu commands it does not list.
//
// Non-modal (§0 C11): a floating panel over the canvas (layer `--z-popover`, C10); `Esc` or the
// close button hides it.
import { X } from "lucide-react";
import { useEffect, useId } from "react";
import { useTranslation } from "react-i18next";

import { type CommandId, commandLabel, COMMANDS } from "@/state/commands";
import { Button } from "@/ui/Button";

/** UI_GUIDE.md §8 keyboard rows, in its order. */
const ROWS = [
  "search",
  "palette",
  "quick_insert",
  "fit",
  "pan",
  "undo",
  "select",
  "group",
  "delete",
  "escape",
  "save",
  "run",
  "tabs",
  "sheet",
] as const;
const VIEW_ROWS = ["focus_mode", "auto_layout"] as const;
/** Menu commands with keys that no row above names; label and keys come from the registry. */
const MENU_ROWS: readonly CommandId[] = [
  "file.new_project",
  "file.open_project",
  "file.import_data",
  "file.save_as",
  "edit.cut",
  "edit.copy",
  "edit.paste",
  "edit.settings",
];

export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const title = useId();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby={title}
      className="bg-surface absolute top-3 right-3 z-(--z-popover) flex max-h-[calc(100%-1.5rem)] w-[26rem] max-w-[calc(100%-1.5rem)] flex-col rounded-lg border shadow-float"
    >
      <header className="flex items-center justify-between gap-2 border-b py-1 pr-1 pl-3">
        <h2 id={title} className="text-[13px] font-semibold">
          {t("shortcuts.title")}
        </h2>
        {/* Focus moves here so Esc, Enter and Tab work at once. */}
        <Button aria-label={t("shortcuts.close")} onClick={onClose} autoFocus className="px-2">
          <X aria-hidden size={16} />
        </Button>
      </header>
      <div className="min-h-0 overflow-y-auto p-3">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sr-only">
            <tr>
              <th scope="col">{t("shortcuts.keys")}</th>
              <th scope="col">{t("shortcuts.action")}</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row} className="border-b last:border-b-0">
                <td className="py-1.5 pr-3 align-top font-mono break-words whitespace-pre-line">
                  {t(`shortcuts.rows.${row}.keys`)}
                </td>
                <td className="text-muted-foreground py-1.5 align-top break-words">
                  {t(`shortcuts.rows.${row}.action`)}
                </td>
              </tr>
            ))}
            {VIEW_ROWS.map((row) => (
              <tr key={row} className="border-b last:border-b-0">
                <td className="py-1.5 pr-3 align-top font-mono break-words whitespace-pre-line">
                  {t(`shortcuts.${row}.keys`)}
                </td>
                <td className="text-muted-foreground py-1.5 align-top break-words">
                  {t(`shortcuts.${row}.action`)}
                </td>
              </tr>
            ))}
            {MENU_ROWS.map((id) => (
              <tr key={id} className="border-b last:border-b-0">
                <td className="py-1.5 pr-3 align-top font-mono break-words whitespace-pre-line">
                  {COMMANDS[id].shortcut?.display}
                </td>
                <td className="text-muted-foreground py-1.5 align-top break-words">
                  {commandLabel(id)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
