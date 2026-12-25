// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/ReportExportModal.tsx — File → Export → Report: what the report covers, its
// form, contents and file type, beside a preview of it (plan_phase7.md §10.2).
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { type Language, LANGUAGES } from "@/i18n";
import { uiLanguage } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { useRun } from "@/state/run";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import { OptionCheck } from "./PlotOptions";
import {
  previewReport,
  REPORT_TYPES,
  type ReportChoices,
  type ReportForm,
  type ReportScope,
  type ReportType,
  saveReport,
} from "./reportExport";

/** Texts of the dialog in the language of the app. */
export interface ReportExportText {
  title: string;
  scope: string;
  project: string;
  selected: string;
  form: string;
  full: string;
  methods: string;
  warnings: string;
  tables: string;
  figures: string;
}

export interface ReportExportModalProps {
  open: boolean;
  onClose: () => void;
  text: ReportExportText;
  /** The file type chosen when the dialog opens. */
  initialType?: ReportType;
}

/** File-format names come from the catalog; these fallbacks only fill a missing translation. */
const TYPE_FALLBACK: Record<ReportType, string> = {
  pdf: "PDF",
  html: "HTML",
  md: "Markdown",
  txt: "TXT",
};

/** Changes made in quick succession ask for one preview. */
const PREVIEW_DELAY_MS = 250;

export function ReportExportModal({ open, onClose, ...rest }: ReportExportModalProps) {
  const opener = useRef<Element | null>(null);
  const [saving, setSaving] = useState(false);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return;
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-(--z-modal) grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center bg-black/40 p-4 transition-opacity duration-200 ease-(--ease-out) motion-reduce:transition-none starting:opacity-0">
          <Dialog.Content
            aria-modal="true"
            aria-describedby={undefined}
            onKeyDown={(event) => {
              event.stopPropagation(); // not a canvas shortcut
            }}
            // There is no Dialog.Trigger, so the element to give focus back to is kept here.
            onOpenAutoFocus={() => {
              opener.current = document.activeElement;
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (opener.current instanceof HTMLElement && opener.current.isConnected) {
                opener.current.focus();
              }
            }}
            className="bg-surface text-foreground shadow-float flex max-h-full w-full max-w-6xl min-w-0 origin-center flex-col rounded-lg border transition-[opacity,scale] duration-200 ease-(--ease-out) outline-none motion-reduce:transition-none starting:scale-[0.96] starting:opacity-0"
          >
            <Dialog.Title className="shrink-0 border-b px-4 py-3 text-sm font-semibold">
              {rest.text.title}
            </Dialog.Title>
            <Choices onClose={onClose} {...rest} saving={saving} onSavingChange={setSaving} />
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Choices({
  onClose,
  text,
  initialType = "html",
  saving,
  onSavingChange,
}: Omit<ReportExportModalProps, "open"> & {
  saving: boolean;
  onSavingChange: (saving: boolean) => void;
}) {
  const { t } = useTranslation();
  // As text: a new array for the same blocks must not ask for another preview.
  const selection = usePipeline((s) =>
    JSON.stringify(s.nodes.filter((n) => n.selected === true).map((n) => n.id)),
  );
  const nodeIds = useMemo(() => JSON.parse(selection) as string[], [selection]);
  const nodes = usePipeline((s) => s.nodes);
  const runNodes = useRun((s) => s.nodes);
  const finishedCount = nodes.filter(
    (node) => runNodes[node.id]?.state === "done" || runNodes[node.id]?.stored === true,
  ).length;
  const [scope, setScope] = useState<ReportScope>("pipeline");
  const [form, setForm] = useState<ReportForm>("full");
  const [type, setType] = useState<ReportType>(initialType);
  const [language, setLanguage] = useState<Language>(uiLanguage);
  const [include, setInclude] = useState({
    include_warnings: true,
    include_tables: true,
    include_plots: true,
  });
  const [answer, setAnswer] = useState<{
    of: ReportChoices;
    is: { html: string } | { error: Error };
  } | null>(null);
  const [result, setResult] = useState<{ path: string } | { error: Error } | null>(null);
  const choices = useMemo<ReportChoices>(
    () => ({ scope, form, type, language, nodeIds, ...include }),
    [scope, form, type, language, nodeIds, include],
  );

  useEffect(() => {
    if (finishedCount === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      previewReport(choices).then(
        (html) => {
          if (!cancelled) setAnswer({ of: choices, is: { html } });
        },
        (error: unknown) => {
          if (!cancelled) setAnswer({ of: choices, is: { error: error as Error } });
        },
      );
    }, PREVIEW_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [choices, finishedCount]);

  // The answer to earlier choices is not shown for these.
  const preview = answer?.of === choices ? answer.is : null;

  const save = async () => {
    onSavingChange(true);
    setResult(null);
    try {
      const path = await saveReport(text.title, choices);
      if (path !== null) setResult({ path });
    } catch (error) {
      setResult({ error: error as Error });
    } finally {
      onSavingChange(false);
    }
  };

  const typeName = (value: ReportType) =>
    t(`report_export.type_${value}`, { defaultValue: TYPE_FALLBACK[value] });
  const scopes: Record<string, string> = {
    pipeline: t("report_export.pipeline"),
    project: text.project,
    ...(nodeIds.length > 0 ? { selected_blocks: text.selected } : {}),
    ...(nodeIds.length === 1
      ? {
          single_block: t("right_drawer.results.this_block", {
            defaultValue: "This block",
          }),
        }
      : {}),
  };
  // Only what this kind of report and file can hold.
  const checks = [
    ["include_plots", text.figures, form !== "methods_text" && type !== "txt"],
    ["include_tables", text.tables, form === "full"],
    ["include_warnings", text.warnings, true],
  ] as const;
  const previewTitle = t("report_export.preview");
  const failed = result !== null && "error" in result;

  return (
    <>
      <div className="grid min-h-0 grow gap-4 overflow-y-auto p-4 md:grid-cols-[14rem_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          <Choice
            label={text.scope}
            value={scope}
            options={scopes}
            onChange={(next) => {
              setScope(next as ReportScope);
            }}
          />
          <Choice
            label={text.form}
            value={form}
            options={{
              full: text.full,
              summary: t("report_export.summary"),
              methods_text: text.methods,
            }}
            onChange={(next) => {
              setForm(next as ReportForm);
            }}
          />
          <fieldset className="flex flex-col">
            <legend className="text-muted-foreground text-xs">{t("report_export.include")}</legend>
            {checks.map(
              ([key, label, used]) =>
                used && (
                  <OptionCheck
                    key={key}
                    label={label}
                    checked={include[key]}
                    onChange={(on) => {
                      setInclude({ ...include, [key]: on });
                    }}
                  />
                ),
            )}
          </fieldset>
          <Choice
            label={t("report_export.language")}
            value={language}
            options={Object.fromEntries(
              LANGUAGES.map((lng) => [lng, t(`settings.languages.${lng}`)]),
            )}
            onChange={(next) => {
              setLanguage(next as Language);
            }}
          />
          <Choice
            label={t("report_export.type")}
            value={type}
            options={Object.fromEntries(REPORT_TYPES.map((value) => [value, typeName(value)]))}
            onChange={(next) => {
              setType(next as ReportType);
            }}
          />
        </div>
        <div className="flex h-[clamp(16rem,66vh,50rem)] min-w-0 flex-col rounded-md border">
          {finishedCount === 0 ? (
            <p role="status" className="text-muted-foreground m-auto max-w-md p-4 text-sm">
              {t("report_export.no_finished", {
                defaultValue: "Run the pipeline first. A report needs at least one finished block.",
              })}
            </p>
          ) : preview === null ? (
            <p role="status" className="text-muted-foreground m-auto p-4 text-xs">
              {t("report_export.loading")}
            </p>
          ) : "error" in preview ? (
            <p role="alert" className="text-state-error m-auto p-4 text-sm">
              {errorText(preview.error, t)}
            </p>
          ) : (
            // The report holds names from the user's files. `sandbox=""` gives it an origin of its own
            // and no scripts, forms, windows or navigation; never add a permission here.
            <iframe
              sandbox=""
              referrerPolicy="no-referrer"
              srcDoc={preview.html}
              title={previewTitle}
              className="h-full w-full rounded-md bg-white"
            />
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-3">
        {result !== null && (
          <p
            role={failed ? "alert" : "status"}
            className={cn(
              "min-w-0 flex-1 text-xs break-words",
              failed ? "text-state-error" : "text-muted-foreground",
            )}
          >
            {"error" in result
              ? errorText(result.error, t)
              : t("predict.saved_model", { file: result.path })}
          </p>
        )}
        <Button className="text-xs" disabled={saving} onClick={onClose}>
          {t("settings.all.close")}
        </Button>
        <Button
          variant="primary"
          className="text-xs"
          disabled={saving || finishedCount === 0 || (preview !== null && "error" in preview)}
          onClick={() => {
            void save();
          }}
        >
          {saving
            ? t("report_export.saving", { defaultValue: "Saving…" })
            : t("report_export.save", { type: typeName(type) })}
        </Button>
      </div>
    </>
  );
}

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
}) {
  return (
    <label className="text-muted-foreground flex min-w-0 flex-col gap-1 text-xs">
      {label}
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="bg-surface-2 text-foreground focus-visible:outline-focus h-8 w-full min-w-0 rounded-md border px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {Object.entries(options).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
