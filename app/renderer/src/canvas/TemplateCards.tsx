// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/TemplateCards.tsx — "Start from a template" cards on the untouched
// canvas (UI_GUIDE.md §5, TASKS.md T6.15). Built-in templates take their text from i18n keys
// the engine names; user templates carry their own name.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { getEngineConnection, request, type Schemas } from "@/api/client";
import { errorText } from "@/api/errorText";
import { newFromTemplate } from "@/state/tabs";

type TemplateEntry = Schemas["TemplateEntry"];

/** Fallback key of a built-in entry whose engine metadata omits `title_key`/`description_key`. */
function builtinKey(entry: TemplateEntry, field: "title" | "description"): string {
  return `templates.${entry.template_id.replace(/^tpl_/, "")}.${field}`;
}

/** Cards of the templates a new pipeline can start from (`GET /api/v1/templates`). */
export function TemplateCards() {
  const { t } = useTranslation();
  const [templates, setTemplates] = useState<readonly TemplateEntry[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const c = await getEngineConnection();
        const list = await request(c, "get", "/api/v1/templates");
        if (alive) setTemplates(list.templates);
      } catch (caught) {
        if (alive) setError(caught instanceof Error ? caught : new Error(String(caught)));
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  return (
    <section
      aria-labelledby="templates-heading"
      className="bg-surface/90 pointer-events-auto flex max-h-[45vh] max-w-3xl flex-col gap-3 overflow-y-auto rounded-lg border p-6"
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
            const title =
              entry.kind === "builtin"
                ? t(entry.title_key ?? builtinKey(entry, "title"))
                : (entry.name ?? entry.template_id);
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
