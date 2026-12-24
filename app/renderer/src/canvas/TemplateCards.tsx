// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/TemplateCards.tsx — "Start from a template" cards on the untouched
// canvas (UI_GUIDE.md §5, TASKS.md T6.15). Built-in templates take their text from i18n keys
// the engine names; user templates carry their own name.
import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { newFromTemplate } from "@/state/tabs";

import { builtinKey, type SkippedTemplate, templateTitle, useTemplates } from "./templates";

/** EN text of the reasons the engine gives for skipping a template file (DATA_MODEL.md §6.1). */
const SKIPPED: Readonly<Record<string, string>> = {
  json: "The file is not valid JSON.",
  schema: "Its content is not a valid template.",
  version: "It was made by a version of VibeChem that this one cannot read.",
  too_large: "The file is too large.",
  read_error: "The file cannot be read.",
};

/** Names the damaged template files, so that none disappears silently (U07, R144). */
export function SkippedTemplates({ files }: { files: readonly SkippedTemplate[] }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="border-state-warning flex items-start gap-2 rounded-md border p-3 text-xs"
    >
      <TriangleAlert aria-hidden size={16} className="text-state-warning shrink-0" />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-medium">
          {t("templates.skipped", {
            count: files.length,
            defaultValue_one: "{{count}} template could not be loaded",
            defaultValue_other: "{{count}} templates could not be loaded",
          })}
        </p>
        <ul className="flex flex-col gap-1">
          {files.map(({ file, reason }) => (
            <li key={file} className="break-words">
              <span className="font-mono">{file}</span>
              {": "}
              {SKIPPED[reason] !== undefined
                ? t(`templates.skipped_reason.${reason}`, { defaultValue: SKIPPED[reason] })
                : t("templates.skipped_reason.other", {
                    reason,
                    defaultValue: "The file is damaged ({{reason}}).",
                  })}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Cards of the templates a new pipeline can start from, shown on a canvas with no block. */
export function TemplateCards() {
  const { t } = useTranslation();
  const { templates, warnings, error } = useTemplates();
  return (
    <section
      aria-labelledby="templates-heading"
      className="bg-surface flex w-full max-w-3xl flex-col gap-3 rounded-lg border p-4"
    >
      <h2 id="templates-heading" className="text-base font-semibold">
        {t("templates.heading")}
      </h2>
      {error !== null && (
        <p role="alert" className="text-state-error text-xs">
          {errorText(error, t)}
        </p>
      )}
      {warnings.length > 0 && <SkippedTemplates files={warnings} />}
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
                onClick={() => {
                  void newFromTemplate(entry.template_id, title);
                }}
                className="hover:bg-surface-2 focus-visible:outline-focus flex h-full w-full cursor-pointer flex-col items-start gap-1 rounded-md border p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <span className="text-sm font-semibold">{title}</span>
                {descriptionKey !== null && (
                  <span className="text-muted-foreground text-xs">{t(descriptionKey)}</span>
                )}
                <span className="text-muted-foreground mt-auto flex flex-wrap items-center gap-2 pt-2 text-[11px]">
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
