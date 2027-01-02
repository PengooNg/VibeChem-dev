// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/ReportExportModal.tsx — File → Export → Report: what the report covers, its
// form, contents and file type, beside a preview of it (plan_phase7.md §10.2).
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { getEngineConnection, request } from "@/api/client";
import { errorText } from "@/api/errorText";
import { exportErrorText } from "@/api/exportPoll";
import { type Language, LANGUAGES } from "@/i18n";
import { useAppPrefs } from "@/settings/appSettings";
import { uiLanguage } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { isUnexpected, openReportProblem, recordLastError } from "@/state/lastError";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import { Button } from "@/ui/Button";
import { Select } from "@/ui/Select";
import { cn } from "@/ui/utils";
import { copyText } from "@/viewers/format";

import { OptionCheck } from "./PlotOptions";
import {
  extractCitationsFromHtml,
  previewReport,
  readReportPresets,
  REPORT_BIB_FORMATS,
  REPORT_TYPES,
  type ReportBibFormat,
  type ReportChoices,
  type ReportForm,
  type ReportNumberFormat,
  type ReportPreset,
  type ReportScope,
  type ReportType,
  saveReport,
  writeReportPresets,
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
const COPY_FEEDBACK_MS = 2000;
const INPUT_CLASS =
  "bg-surface text-foreground border-border hover:border-node-border shadow-(--shadow-control) focus-visible:outline-focus h-8 w-full min-w-0 rounded-md border px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2";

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
  const activeFinished = nodes.filter(
    (node) => runNodes[node.id]?.state === "done" || runNodes[node.id]?.stored === true,
  ).length;
  const projectId = useProject((s) => s.project?.project_id);
  const [scope, setScope] = useState<ReportScope>("pipeline");
  const [form, setForm] = useState<ReportForm>("full");
  const [type, setType] = useState<ReportType>(initialType);
  const [language, setLanguage] = useState<Language>(uiLanguage);
  const preferredDecimal = useAppPrefs((s) => s.decimal_sign);
  const [numberFormat, setNumberFormat] = useState<ReportNumberFormat>("sigfigs");
  const [precision, setPrecision] = useState(4);
  const [precisionDraft, setPrecisionDraft] = useState<string | null>(null);
  const [decimalSign, setDecimalSign] = useState<"." | ",">(
    preferredDecimal === "comma" ? "," : ".",
  );
  const [bibFormat, setBibFormat] = useState<ReportBibFormat>("bibtex");
  const [include, setInclude] = useState({
    include_canvas_image: false,
    include_settings: true,
    include_warnings: true,
    include_tables: true,
    include_plots: true,
    include_versions: true,
    include_seed: true,
    include_bibliography: true,
  });
  const [copiedCitations, setCopiedCitations] = useState<"done" | "failed" | null>(null);
  const copyTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );
  // Another tab may hold the only finished results: the project scope reads every run.
  const [projectCheck, setProjectCheck] = useState<{
    projectId: string;
    finished: boolean;
  } | null>(null);
  useEffect(() => {
    if (scope !== "project" || projectId === undefined) return;
    let cancelled = false;
    const connection = getEngineConnection();
    void connection
      .then((engine) =>
        request(engine, "get", "/api/v1/projects/{project_id}/runs", {
          path: { project_id: projectId },
        }),
      )
      .then(
        (answer) => {
          if (cancelled) return;
          setProjectCheck({
            projectId,
            finished:
              answer.runs?.some((run) => run.nodes?.some((node) => node.state === "done")) === true,
          });
        },
        () => {
          if (!cancelled) setProjectCheck({ projectId, finished: false });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [scope, projectId]);
  const projectFinished =
    scope === "project" && projectId !== undefined && projectCheck?.projectId === projectId
      ? projectCheck.finished
      : null;
  const checkingProject =
    scope === "project" &&
    projectId !== undefined &&
    projectFinished === null &&
    activeFinished === 0;
  const hasFinished = activeFinished > 0 || projectFinished === true;
  const [answer, setAnswer] = useState<{
    of: ReportChoices;
    is: { html: string } | { error: Error };
  } | null>(null);
  const [shownHtml, setShownHtml] = useState<string | null>(null);
  const [presets, setPresets] = useState(readReportPresets);
  /** As typed, or as chosen from the list. */
  const [presetName, setPresetName] = useState("");
  const [presetFailed, setPresetFailed] = useState(false);
  const [result, setResult] = useState<{ path: string } | { error: Error } | null>(null);
  const choices = useMemo<ReportChoices>(
    () => ({
      scope,
      form,
      type,
      language,
      nodeIds,
      number_format: numberFormat,
      precision,
      decimal_sign: decimalSign,
      bib_format: bibFormat,
      ...include,
    }),
    [
      scope,
      form,
      type,
      language,
      nodeIds,
      numberFormat,
      precision,
      decimalSign,
      bibFormat,
      include,
    ],
  );

  useEffect(() => {
    if (!hasFinished) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      previewReport(choices).then(
        (html) => {
          if (!cancelled) {
            setAnswer({ of: choices, is: { html } });
            setShownHtml(html);
          }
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
  }, [choices, hasFinished]);

  // The answer to earlier choices is not shown for these; the old preview stays, pale, meanwhile.
  const settled = answer?.of === choices ? answer.is : null;
  const previewError = settled !== null && "error" in settled ? settled.error : null;
  const previewHtml = settled !== null && !("error" in settled) ? settled.html : shownHtml;
  const refreshing = settled === null && shownHtml !== null;

  // Kept for a report: the message here is gone with the dialog or the next choice.
  useEffect(() => {
    if (previewError === null || !isUnexpected(previewError)) return;
    recordLastError(previewError, "report_export.preview", errorText(previewError, t));
  }, [previewError, t]);

  // A dialog that goes away, with its project, waits for no export any more.
  const waiting = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      waiting.current?.abort();
    },
    [],
  );
  const save = async () => {
    onSavingChange(true);
    setResult(null);
    const controller = new AbortController();
    waiting.current = controller;
    try {
      const path = await saveReport(text.title, choices, controller.signal);
      if (path !== null) setResult({ path });
    } catch (error) {
      const failure = error as Error;
      setResult({ error: failure });
      // A dialog that went away gave up the export itself: nothing failed.
      if (!controller.signal.aborted && isUnexpected(failure)) {
        recordLastError(failure, "report_export.save", exportErrorText(failure, t));
      }
    } finally {
      onSavingChange(false);
    }
  };

  const applyPreset = ({ name, choices: saved }: ReportPreset) => {
    const {
      scope,
      form,
      type,
      language,
      number_format,
      precision,
      decimal_sign,
      bib_format,
      ...shown
    } = saved;
    setPresetName(name);
    // Without the blocks it asks for, the scope stays as it is.
    if (Object.hasOwn(scopes, scope)) setScope(scope);
    setForm(form);
    setType(type);
    setLanguage(language);
    setNumberFormat(number_format);
    setPrecision(precision);
    setPrecisionDraft(null);
    setDecimalSign(decimal_sign);
    setBibFormat(bib_format);
    setInclude(shown);
  };
  const keepPresets = (next: ReportPreset[], name: string) => {
    const kept = writeReportPresets(next);
    setPresetFailed(!kept);
    if (!kept) return;
    setPresets(next);
    setPresetName(name);
  };
  const savePreset = () => {
    const name = presetName.trim();
    const saved: Partial<ReportChoices> = { ...choices };
    delete saved.nodeIds;
    const others = presets.filter((preset) => preset.name !== name);
    keepPresets(
      [...others, { name, choices: saved as ReportPreset["choices"] }].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
      name,
    );
  };
  const known = presets.some((preset) => preset.name === presetName.trim());

  const typeName = (value: ReportType) =>
    t(`report_export.type_${value}`, { defaultValue: TYPE_FALLBACK[value] });
  const scopes: Record<string, string> = {
    pipeline: t("report_export.pipeline"),
    project: text.project,
    ...(nodeIds.length > 0 ? { selected_blocks: text.selected } : {}),
    ...(nodeIds.length === 1
      ? {
          single_block: t("right_drawer.results.this_block", {
            defaultValue: "This node",
          }),
        }
      : {}),
  };
  const citationsUsed = form !== "summary" && (type !== "txt" || form === "methods_text");
  // Only what this kind of report and file can hold.
  const checks = [
    ["include_plots", text.figures, form !== "methods_text" && type !== "txt"],
    ["include_tables", text.tables, form === "full"],
    ["include_warnings", text.warnings, true],
    [
      "include_canvas_image",
      t("report_export.canvas_snapshot", { defaultValue: "Canvas snapshot" }),
      form !== "methods_text" && type !== "txt",
    ],
    [
      "include_settings",
      t("report_export.settings", { defaultValue: "Settings" }),
      form === "full",
    ],
    [
      "include_versions",
      t("report_export.versions", { defaultValue: "Versions" }),
      form !== "summary",
    ],
    ["include_seed", t("report_export.seed", { defaultValue: "Random seed" }), form !== "summary"],
    [
      "include_bibliography",
      t("report_export.bibliography", { defaultValue: "Citations and reference list" }),
      citationsUsed,
    ],
  ] as const;
  const previewTitle = t("report_export.preview");
  const failed = result !== null && "error" in result;
  const reportIssue = (
    <Button className="shrink-0 text-xs" onClick={openReportProblem}>
      {t("report_export.report_issue", { defaultValue: "Report issue" })}
    </Button>
  );
  const precisionMin = numberFormat === "sigfigs" ? 1 : 0;
  const citationsText = useMemo(
    () => (previewHtml === null ? null : extractCitationsFromHtml(previewHtml)),
    [previewHtml],
  );
  const canCopyCitations =
    citationsUsed && include.include_bibliography && citationsText !== null && !refreshing;

  const commitPrecision = () => {
    if (precisionDraft === null) return;
    const trimmed = precisionDraft.trim();
    setPrecisionDraft(null);
    if (trimmed === "") return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    setPrecision(Math.min(15, Math.max(precisionMin, Math.round(parsed))));
  };

  const copyCitations = () => {
    if (citationsText === null) return;
    setCopiedCitations(copyText(citationsText) ? "done" : "failed");
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => {
      setCopiedCitations(null);
    }, COPY_FEEDBACK_MS);
  };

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
          {citationsUsed && include.include_bibliography && (
            <Choice
              label={t("report_export.bib_format", { defaultValue: "Citation format" })}
              value={bibFormat}
              options={Object.fromEntries(
                REPORT_BIB_FORMATS.map((fmt) => [
                  fmt,
                  t(`report_export.bib_${fmt}`, {
                    defaultValue: fmt === "bibtex" ? "BibTeX" : "RIS",
                  }),
                ]),
              )}
              onChange={(next) => {
                setBibFormat(next as ReportBibFormat);
              }}
            />
          )}
          <Choice
            label={t("report_export.number_format", { defaultValue: "Number format" })}
            value={numberFormat}
            options={{
              sigfigs: t("report_export.significant_figures", {
                defaultValue: "Significant figures",
              }),
              decimals: t("report_export.fixed_decimals", { defaultValue: "Fixed decimals" }),
            }}
            onChange={(next) => {
              const chosen = next as ReportNumberFormat;
              setNumberFormat(chosen);
              if (chosen === "sigfigs" && precision < 1) setPrecision(1);
            }}
          />
          <div className="grid grid-cols-2 gap-2">
            <label className="text-muted-foreground flex min-w-0 flex-col gap-1 text-xs">
              {t("report_export.precision", { defaultValue: "Precision" })}
              <input
                type="number"
                min={precisionMin}
                max={15}
                value={precisionDraft ?? String(precision)}
                onChange={(event) => {
                  setPrecisionDraft(event.target.value);
                }}
                onBlur={commitPrecision}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitPrecision();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setPrecisionDraft(null);
                  }
                }}
                className={cn(INPUT_CLASS, "tabular-nums")}
              />
            </label>
            <Choice
              label={t("report_export.decimal_sign", { defaultValue: "Decimal sign" })}
              value={decimalSign}
              options={{
                ".": t("report_export.decimal_point", { defaultValue: "Point (.)" }),
                ",": t("report_export.decimal_comma", { defaultValue: "Comma (,)" }),
              }}
              onChange={(next) => {
                setDecimalSign(next as "." | ",");
              }}
            />
          </div>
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
          <div className="flex flex-col gap-2 border-t pt-3">
            {presets.length > 0 && (
              <Choice
                label={t("report_export.preset", { defaultValue: "Saved preset" })}
                value={known ? presetName.trim() : ""}
                options={{
                  "": t("report_export.preset_none", { defaultValue: "None chosen" }),
                  ...Object.fromEntries(presets.map(({ name }) => [name, name])),
                }}
                onChange={(next) => {
                  const chosen = presets.find((preset) => preset.name === next);
                  if (chosen === undefined) setPresetName("");
                  else applyPreset(chosen);
                }}
              />
            )}
            <label className="text-muted-foreground flex min-w-0 flex-col gap-1 text-xs">
              {t("report_export.preset_name", { defaultValue: "Preset name" })}
              <input
                type="text"
                maxLength={60}
                value={presetName}
                onChange={(event) => {
                  setPresetName(event.target.value);
                }}
                className={INPUT_CLASS}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button className="text-xs" disabled={presetName.trim() === ""} onClick={savePreset}>
                {known
                  ? t("report_export.preset_update", { defaultValue: "Update preset" })
                  : t("report_export.preset_save", { defaultValue: "Save preset" })}
              </Button>
              {known && (
                <Button
                  className="text-xs"
                  onClick={() => {
                    keepPresets(
                      presets.filter((preset) => preset.name !== presetName.trim()),
                      "",
                    );
                  }}
                >
                  {t("report_export.preset_delete", { defaultValue: "Delete preset" })}
                </Button>
              )}
            </div>
            {presetFailed && (
              <p role="alert" className="text-state-error text-xs">
                {t("report_export.preset_failed", {
                  defaultValue: "The preset could not be saved on this computer.",
                })}
              </p>
            )}
          </div>
        </div>
        <div className="flex h-[clamp(16rem,66vh,50rem)] min-w-0 flex-col rounded-md border">
          {!hasFinished ? (
            checkingProject ? (
              <p role="status" className="text-muted-foreground m-auto p-4 text-xs">
                {t("report_export.loading")}
              </p>
            ) : (
              <p role="status" className="text-muted-foreground m-auto max-w-md p-4 text-sm">
                {t("report_export.no_finished", {
                  defaultValue:
                    "Run the pipeline first. A report needs at least one finished node.",
                })}
              </p>
            )
          ) : previewError !== null ? (
            <div className="m-auto flex flex-col items-center gap-2 p-4">
              <p role="alert" className="text-state-error text-sm">
                {errorText(previewError, t)}
              </p>
              {isUnexpected(previewError) && reportIssue}
            </div>
          ) : previewHtml === null ? (
            <p role="status" className="text-muted-foreground m-auto p-4 text-xs">
              {t("report_export.loading")}
            </p>
          ) : (
            // The report holds names from the user's files. `sandbox=""` gives it an origin of its own
            // and no scripts, forms, windows or navigation; never add a permission here.
            <iframe
              sandbox=""
              referrerPolicy="no-referrer"
              srcDoc={previewHtml}
              title={previewTitle}
              aria-busy={refreshing ? true : undefined}
              className={cn(
                "h-full w-full rounded-md bg-white transition-opacity motion-reduce:transition-none",
                refreshing && "opacity-60",
              )}
            />
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-3">
        {result !== null && (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <p
              role={failed ? "alert" : "status"}
              className={cn(
                "min-w-0 text-xs break-words",
                failed ? "text-state-error" : "text-muted-foreground",
              )}
            >
              {"error" in result
                ? exportErrorText(result.error, t)
                : t("predict.saved_model", { file: result.path })}
            </p>
            {"error" in result && isUnexpected(result.error) && reportIssue}
          </div>
        )}
        {canCopyCitations && (
          <Button className="text-xs" disabled={saving} onClick={copyCitations}>
            {copiedCitations === "done"
              ? t("report_export.copied_citations", { defaultValue: "Copied" })
              : copiedCitations === "failed"
                ? t("viewers.table.copy_failed", { defaultValue: "Could not copy" })
                : t("report_export.copy_citations", { defaultValue: "Copy citations" })}
          </Button>
        )}
        <Button className="text-xs" disabled={saving} onClick={onClose}>
          {t("settings.all.close")}
        </Button>
        <Button
          variant="primary"
          className="text-xs"
          disabled={saving || !hasFinished || previewError !== null}
          onClick={() => {
            void save();
          }}
        >
          {saving
            ? t("report_export.exporting", { defaultValue: "Exporting…" })
            : t("report_export.export", { defaultValue: "Export" })}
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
      <Select
        wrapperClassName="w-full"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {Object.entries(options).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </Select>
    </label>
  );
}
