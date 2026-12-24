// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/ReportExportModal.tsx — File → Export → Report: what the report covers, its
// form, contents and file type, beside a preview of it (plan_phase7.md §10.2).
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { usePipeline } from "@/state/pipeline";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import { OptionCheck, OptionSelect } from "./PlotOptions";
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

/** Changes made in quick succession ask for one preview. */
const PREVIEW_DELAY_MS = 250;

export function ReportExportModal({ open, onClose, ...rest }: ReportExportModalProps) {
  const opener = useRef<Element | null>(null);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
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
              if (opener.current instanceof HTMLElement) opener.current.focus();
            }}
            className="bg-surface text-foreground shadow-float flex max-h-full w-full max-w-5xl min-w-0 origin-center flex-col rounded-lg border transition-[opacity,scale] duration-200 ease-(--ease-out) outline-none motion-reduce:transition-none starting:scale-[0.96] starting:opacity-0"
          >
            <Dialog.Title className="shrink-0 border-b px-4 py-3 text-sm font-semibold">
              {rest.text.title}
            </Dialog.Title>
            <Choices onClose={onClose} {...rest} />
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Choices({ onClose, text, initialType = "html" }: Omit<ReportExportModalProps, "open">) {
  const { t } = useTranslation();
  // As text: a new array for the same blocks must not ask for another preview.
  const selection = usePipeline((s) =>
    JSON.stringify(s.nodes.filter((n) => n.selected === true).map((n) => n.id)),
  );
  const nodeIds = useMemo(() => JSON.parse(selection) as string[], [selection]);
  const [scope, setScope] = useState<ReportScope>("pipeline");
  const [form, setForm] = useState<ReportForm>("full");
  const [type, setType] = useState<ReportType>(initialType);
  const [include, setInclude] = useState({
    include_warnings: true,
    include_tables: true,
    include_plots: true,
  });
  const [answer, setAnswer] = useState<{
    of: ReportChoices;
    is: { html: string } | { error: Error };
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ path: string } | { error: Error } | null>(null);
  const choices = useMemo<ReportChoices>(
    () => ({ scope, form, type, nodeIds, ...include }),
    [scope, form, type, nodeIds, include],
  );

  useEffect(() => {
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
  }, [choices]);

  // The answer to earlier choices is not shown for these.
  const preview = answer?.of === choices ? answer.is : null;

  const save = async () => {
    setSaving(true);
    setResult(null);
    try {
      const path = await saveReport(text.title, choices);
      if (path !== null) setResult({ path });
    } catch (error) {
      setResult({ error: error as Error });
    } finally {
      setSaving(false);
    }
  };

  const scopes: { value: ReportScope; label: string }[] = [
    { value: "project", label: text.project },
    { value: "pipeline", label: t("hud.pipeline") },
  ];
  if (nodeIds.length > 0) scopes.push({ value: "selected_blocks", label: text.selected });
  if (nodeIds.length === 1) {
    const label = t("right_drawer.results.this_block", { defaultValue: "This block" });
    scopes.push({ value: "single_block", label });
  }
  const checks = [
    ["include_warnings", text.warnings],
    ["include_tables", text.tables],
    ["include_plots", text.figures],
  ] as const;
  const previewTitle = t("panel.preview.title", { defaultValue: "Live preview" });
  const failed = result !== null && "error" in result;

  return (
    <>
      <div className="grid min-h-0 grow gap-4 overflow-y-auto p-4 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col items-start gap-3">
          <OptionSelect
            label={text.scope}
            value={scope}
            options={scopes}
            onChange={(next) => {
              setScope(next as ReportScope);
            }}
          />
          <OptionSelect
            label={text.form}
            value={form}
            options={[
              { value: "summary", label: t("report_export.summary") },
              { value: "full", label: text.full },
              { value: "methods_text", label: text.methods },
            ]}
            onChange={(next) => {
              setForm(next as ReportForm);
            }}
          />
          <OptionSelect
            label={t("plots.figure.format")}
            value={type}
            options={REPORT_TYPES.map((value) => ({ value, label: `.${value}` }))}
            onChange={(next) => {
              setType(next as ReportType);
            }}
          />
          <div className="flex flex-col">
            {checks.map(([key, label]) => (
              <OptionCheck
                key={key}
                label={label}
                checked={include[key]}
                onChange={(on) => {
                  setInclude({ ...include, [key]: on });
                }}
              />
            ))}
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span aria-hidden className="text-muted-foreground text-xs">
            {previewTitle}
          </span>
          {preview === null ? (
            <p role="status" className="text-muted-foreground text-xs">
              {t("panel.preview.loading", { defaultValue: "Calculating the preview…" })}
            </p>
          ) : "error" in preview ? (
            <p role="alert" className="text-state-error text-xs">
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
              className="h-[clamp(16rem,60vh,44rem)] w-full rounded-md border bg-white"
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
        <Button className="text-xs" onClick={onClose}>
          {t("settings.all.close")}
        </Button>
        <Button
          variant="primary"
          className="text-xs"
          disabled={saving}
          onClick={() => {
            void save();
          }}
        >
          {t("toolbar.export")}
        </Button>
      </div>
    </>
  );
}
