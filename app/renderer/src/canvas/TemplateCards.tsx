// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/TemplateCards.tsx — "Start from a template" cards on the untouched
// canvas (UI_GUIDE.md §5, TASKS.md T6.15). Built-in templates take their text from i18n keys
// the engine names; user templates carry their own name.
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { newFromTemplate } from "@/state/tabs";

import { builtinKey, templateTitle, useTemplates } from "./templates";

/** Cards of the templates a new pipeline can start from, shown on a canvas with no block. */
export function TemplateCards() {
  const { t } = useTranslation();
  const { templates, error } = useTemplates();
  return (
    <section
      aria-labelledby="templates-heading"
      className="bg-surface/90 flex max-h-[45vh] max-w-3xl flex-col gap-3 overflow-y-auto rounded-lg border p-6"
    >
      <h2 id="templates-heading" className="text-sm font-semibold">
        {t("templates.heading")}
      </h2>
      {error !== null && (
        <p role="alert" className="text-state-error text-xs">
          {errorText(error, t)}
        </p>
      )}
      {templates !== null && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-3">
          {templates.map((entry) => {
            const title = templateTitle(entry, t);
            const descriptionKey =
              entry.description_key ??
              (entry.kind === "builtin" ? builtinKey(entry, "description") : null);
            return (
              <button
                key={entry.template_id}
                type="button"
                aria-label={title}
                onClick={() => {
                  void newFromTemplate(entry.template_id, title);
                }}
                className="bg-surface/80 hover:bg-surface-2 focus-visible:outline-focus flex w-full cursor-default flex-col items-start gap-1 rounded-md border p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <span className="text-sm font-semibold">{title}</span>
                {descriptionKey !== null && (
                  <span className="text-muted-foreground text-xs">{t(descriptionKey)}</span>
                )}
                <span className="text-muted-foreground mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                  {entry.task !== null && (
                    <span className="bg-surface-2 rounded-sm border px-1.5 py-0.5">
                      {t(`templates.task.${entry.task}`)}
                    </span>
                  )}
                  <span className="tabular-nums">
                    {t("templates.nodes", { count: entry.n_nodes })}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
