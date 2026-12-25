// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/TemplateCards.tsx — "Start from a template" cards on the untouched
// canvas (UI_GUIDE.md §5, TASKS.md T6.15). Built-in templates take their text from i18n keys
// the engine names; user templates carry their own name.
import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { newFromTemplate } from "@/state/tabs";

import {
  type SkippedTemplate,
  templateDescription,
  templateTitle,
  useTemplates,
} from "./templates";

/** The reasons the engine gives for skipping a template file (DATA_MODEL.md §6.1) that have a text. */
const SKIPPED = ["schema", "version", "too_large", "read_error"];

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
          })}
        </p>
        <ul className="flex flex-col gap-1">
          {files.map(({ file, reason }) => (
            <li key={file} className="break-words">
              <span className="font-mono">{file}</span>
              {": "}
              {t(`templates.skipped_reason.${SKIPPED.includes(reason) ? reason : "other"}`)}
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
            const description = templateDescription(entry, t);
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
                {description !== null && (
                  <span className="text-muted-foreground text-xs">{description}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
