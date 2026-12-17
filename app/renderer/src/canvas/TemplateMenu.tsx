// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/TemplateMenu.tsx — "New from template" control in the tab bar (TASKS.md
// T6.15). The cards only show on a canvas with no block, so once a block exists this small
// popover list is the way to a template; it sits in the tab bar and never covers the canvas.
import { LayoutTemplate } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { newFromTemplate } from "@/state/tabs";
import { Button } from "@/ui/Button";

import { templateTitle, useTemplates } from "./templates";

const ITEM =
  "flex min-h-8 w-full cursor-default items-center rounded-sm px-2 text-left text-[13px] break-words outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/** The list; mounted only while open, so the templates are fetched fresh on each opening. */
function List({ onPick }: { onPick: () => void }) {
  const { t } = useTranslation();
  const { templates, error } = useTemplates();
  return (
    <ul
      aria-label={t("templates.heading")}
      className="bg-surface absolute top-9 left-0 z-(--z-popover) max-h-64 w-64 overflow-y-auto rounded-lg border p-1 shadow-float"
    >
      {error !== null && (
        <li role="alert" className="text-state-error px-2 py-1 text-xs">
          {errorText(error, t)}
        </li>
      )}
      {templates?.map((entry) => {
        const title = templateTitle(entry, t);
        return (
          <li key={entry.template_id}>
            <button
              type="button"
              className={ITEM}
              onClick={() => {
                onPick();
                void newFromTemplate(entry.template_id, title);
              }}
            >
              <span className="truncate">{title}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function TemplateMenu() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      <Button
        aria-expanded={open}
        aria-label={t("templates.new")}
        title={t("templates.new")}
        onClick={() => {
          setOpen((v) => !v);
        }}
        className="w-8 justify-center border-0 px-0"
      >
        <LayoutTemplate aria-hidden size={16} />
      </Button>
      {open && (
        <List
          onPick={() => {
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}
