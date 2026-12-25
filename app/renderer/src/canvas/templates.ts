// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/templates.ts — template list and titles shared by the empty-canvas cards
// and the tab-bar menu (TASKS.md T6.15).
import type { TFunction } from "i18next";
import { useEffect, useState } from "react";

import { getEngineConnection, request, type Schemas } from "@/api/client";

export type TemplateEntry = Schemas["TemplateEntry"];
/** A user template file the engine could not load, and why (DATA_MODEL.md §2.6). */
export type SkippedTemplate = Schemas["SkippedTemplate"];

/** Fallback key of a built-in entry whose engine metadata omits `title_key`/`description_key`. */
function builtinKey(entry: TemplateEntry, field: "title" | "description"): string {
  return `templates.${entry.template_id.replace(/^tpl_/, "")}.${field}`;
}

/** Display title of a template: an i18n key for a built-in one, the user's own name otherwise. */
export function templateTitle(entry: TemplateEntry, t: TFunction): string {
  return entry.kind === "builtin"
    ? t(entry.title_key ?? builtinKey(entry, "title"))
    : (entry.name ?? entry.template_id);
}

/** What a built-in template needs and answers, in one or two sentences; a user's own has none. */
export function templateDescription(entry: TemplateEntry, t: TFunction): string | null {
  const key =
    entry.description_key ?? (entry.kind === "builtin" ? builtinKey(entry, "description") : null);
  return key === null ? null : t(key);
}

/** The templates a new pipeline can start from (`GET /api/v1/templates`), loaded on mount. */
export function useTemplates(): {
  templates: readonly TemplateEntry[] | null;
  /** Damaged template files left out of `templates`. */
  warnings: readonly SkippedTemplate[];
  error: Error | null;
} {
  const [templates, setTemplates] = useState<readonly TemplateEntry[] | null>(null);
  const [warnings, setWarnings] = useState<readonly SkippedTemplate[]>([]);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const c = await getEngineConnection();
        const list = await request(c, "get", "/api/v1/templates");
        if (!alive) return;
        setTemplates(list.templates);
        setWarnings(list.warnings ?? []);
      } catch (caught) {
        if (alive) setError(caught instanceof Error ? caught : new Error(String(caught)));
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  return { templates, warnings, error };
}
