// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ImportModal.tsx — the import window (UI_GUIDE.md §5, modal by the exception in
// §0 C11): the files and their reading, the reader's guesses to correct, sheets, spectral ranges and
// the table that edits the column roles. It asks nothing about units or signal type.
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileText, Plus, RotateCw, Trash2, TriangleAlert, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { type DragEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import {
  addPaths,
  addRange,
  applyToSheets,
  autoNameRange,
  cancelRead,
  closeImport,
  commitImport,
  countColumns,
  type Draft,
  editDraft,
  featureRun,
  fileName,
  importErrorText,
  moveRange,
  type Pending,
  pickPaths,
  rangeProblem,
  readAgain,
  removePath,
  removeRange,
  renameImport,
  renameRange,
  setReadOptions,
  settingsOf,
  showSheet,
  summarize,
  targetGaps,
  tickSheet,
  useImport,
  windowShown,
} from "./importData";
import { savePreset, withPreset } from "./importPresets";
import { ImportTableEditor } from "./ImportTableEditor";

const RING = "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2";
const FIELD = cn("bg-surface text-foreground h-8 min-w-0 rounded-md border px-2 text-xs", RING);
const CHECKBOX = cn("accent-primary size-4 cursor-pointer", RING);

/** Focus the element that opened the window, else an Import button: never `body` (R127 (b)). */
function returnFocus(label: string, tries = 20): void {
  const { opener, pending } = useImport.getState();
  if (pending !== null) return; // another window has opened, and has the focus
  const button = () =>
    [...document.querySelectorAll<HTMLElement>("button")].find(
      (b) => (b.getAttribute("aria-label") ?? b.textContent).trim() === label,
    );
  // The start screen's own button is drawn anew when the window closes.
  const target = opener?.isConnected === true ? opener : button();
  target?.focus();
  // The top bar's button is disabled until the cancelled read is settled: a moment later it is not.
  if (target !== undefined && document.activeElement !== target && tries > 0) {
    setTimeout(() => {
      returnFocus(label, tries - 1);
    }, 50);
  }
}

/** Seconds since `since`, counting up; a fixed width, so that nothing beside it moves. */
function Elapsed({ since }: { since: number }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 100);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return (
    <span className="inline-block min-w-[7ch] text-right tabular-nums">
      {t("import.seconds", {
        seconds: (Math.max(0, now - since) / 1000).toFixed(1),
        defaultValue: "{{seconds}} s",
      })}
    </span>
  );
}

/** A bar without a share: the reader does not say how far it is (UI_GUIDE.md §0 C16). */
function ReadingBar({ label }: { label: string }) {
  const reduced = useReducedMotion() === true;
  return (
    <div
      role="progressbar"
      aria-label={label}
      className="bg-surface-2 h-1.5 min-w-24 flex-1 overflow-hidden rounded-full"
    >
      <motion.div
        className={cn("bg-primary h-full rounded-full", reduced ? "w-full opacity-50" : "w-1/4")}
        {...(reduced
          ? {}
          : {
              initial: { x: "-100%" },
              animate: { x: "400%" },
              transition: { duration: 1.4, ease: "linear", repeat: Infinity },
            })}
      />
    </div>
  );
}

/** Two or more exclusive choices side by side. */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md border">
      {options.map(([option, text]) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          className={cn(
            "min-h-8 cursor-pointer px-2.5 text-xs font-medium first:rounded-l-md last:rounded-r-md",
            RING,
            option === value
              ? "bg-primary text-primary-foreground"
              : "text-foreground hover:bg-surface-2",
          )}
          onClick={() => {
            if (option !== value) onChange(option);
          }}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** A guess of the reader: "Auto" with what it found, or the user's own choice. */
function RuleSelect<T extends string>({
  label,
  chosen,
  found,
  options,
  onChange,
}: {
  label: string;
  chosen: T | null;
  found: string | null;
  options: readonly (readonly [T, string])[];
  onChange: (value: T | null) => void;
}) {
  const { t } = useTranslation();
  const foundText = options.find(([value]) => value === found)?.[1] ?? found;
  return (
    <label className="inline-flex items-center gap-1.5 text-xs">
      {label}
      <select
        className={cn(FIELD, "cursor-pointer")}
        value={chosen ?? ""}
        onChange={(event) => {
          onChange(options.find(([value]) => value === event.target.value)?.[0] ?? null);
        }}
      >
        <option value="">
          {chosen === null && foundText !== null
            ? t("import.rule.auto_found", { value: foundText, defaultValue: "Auto: {{value}}" })
            : t("import.rule.auto", { defaultValue: "Auto" })}
        </option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** One name for the spellings of an encoding the reader may answer with. */
function encodingKey(name: string | null | undefined): string | null {
  if (name == null) return null;
  const plain = name.toLowerCase().replaceAll("_", "-");
  if (plain.startsWith("utf-8")) return "utf-8";
  if (plain.startsWith("utf-16")) return "utf-16";
  return { "shift-jis": "shift_jis", cp932: "shift_jis", "windows-1252": "cp1252" }[plain] ?? plain;
}

/** A titled part of the window; a `strip` has its title beside it, to leave the table more room. */
function Section({
  title,
  strip = false,
  children,
}: {
  title: string;
  strip?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={cn("flex gap-x-4 gap-y-2", strip ? "flex-wrap items-start" : "flex-col")}
    >
      <h3 className={cn("text-xs font-semibold", strip && "w-32 shrink-0 py-2")}>{title}</h3>
      {strip ? <div className="flex min-w-60 flex-1 flex-col gap-2">{children}</div> : children}
    </section>
  );
}

/** The folder path of a dropped file: only the preload can tell it (Electron `webUtils`). */
function droppedPaths(files: FileList): string[] {
  return [...files].flatMap((file) => {
    const path = window.vibechem?.pathForFile?.(file) ?? "";
    return path === "" ? [] : [path];
  });
}

const extension = (path: string): string => /\.[^.\\/]*$/.exec(path)?.[0].toLowerCase() ?? "";

function Files({ pending }: { pending: Pending }) {
  const { t } = useTranslation();
  const { paths, status, error } = pending;
  const [over, setOver] = useState(false);
  const [dropFailed, setDropFailed] = useState(false);
  const pick = useMutation({
    mutationFn: () =>
      pickPaths(t("import.pick_title"), t("import.pick_filter"), t("import.pick_all_files")),
    onSuccess: (picked) => {
      if (picked.length > 0) addPaths(picked);
    },
  });
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    const dropped = droppedPaths(event.dataTransfer.files);
    setDropFailed(dropped.length === 0);
    if (dropped.length > 0) addPaths(dropped);
  };
  const reading = t("import.reading", { defaultValue: "Reading…" });
  const again = status === "failed" || status === "cancelled";
  // The engine names the format of the first file only: it also holds for files of the same kind.
  const draft = pending.drafts[pending.active];
  const format = status === "done" && draft?.stale === false ? draft.preview.detected_format : null;
  const failure = error ?? pick.error;
  return (
    <Section title={t("import.files", { defaultValue: "Files" })}>
      <div
        data-testid="import-drop"
        className={cn(
          "bg-background flex flex-col gap-2 rounded-lg border border-dashed p-3",
          over && "border-focus bg-surface-2",
        )}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => {
          setOver(false);
        }}
        onDrop={onDrop}
      >
        {paths.length > 0 && (
          <ul className="flex flex-col gap-1">
            {paths.map((path) => {
              const name = fileName(path);
              return (
                <li key={path} className="flex min-h-8 items-center gap-2 text-xs">
                  <FileText aria-hidden size={16} className="shrink-0" />
                  <span className="min-w-0 truncate font-medium" title={path}>
                    {name}
                  </span>
                  {format !== null && extension(path) === extension(paths[0] ?? "") && (
                    <span className="bg-surface-2 text-muted-foreground shrink-0 rounded-sm border px-1.5 py-0.5 uppercase">
                      {format}
                    </span>
                  )}
                  <span className="flex-1" />
                  {again && (
                    <Button
                      className="text-xs"
                      aria-label={t("import.retry_file", {
                        name,
                        defaultValue: "Retry {{name}}",
                      })}
                      onClick={readAgain}
                    >
                      <RotateCw aria-hidden size={14} />
                      {t("import.retry", { defaultValue: "Retry" })}
                    </Button>
                  )}
                  <Button
                    className="text-xs"
                    aria-label={t("import.remove_file", {
                      name,
                      defaultValue: "Remove {{name}}",
                    })}
                    onClick={() => {
                      removePath(path);
                    }}
                  >
                    <Trash2 aria-hidden size={14} />
                    {t("import.remove", { defaultValue: "Remove" })}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex min-h-8 flex-wrap items-center gap-3 text-xs">
          <Button
            className="text-xs"
            disabled={pick.isPending}
            onClick={() => {
              setDropFailed(false);
              pick.mutate();
            }}
          >
            <Plus aria-hidden size={14} />
            {t("import.add_files", { defaultValue: "Add files…" })}
          </Button>
          {status === "reading" ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span role="status">{reading}</span>
              <ReadingBar label={reading} />
              <Elapsed key={pending.startedAt} since={pending.startedAt} />
              <Button
                className="text-xs"
                aria-label={t("import.cancel_reading", { defaultValue: "Cancel reading" })}
                onClick={cancelRead}
              >
                {t("import.cancel")}
              </Button>
            </div>
          ) : (
            <span className="text-muted-foreground tabular-nums">
              {status === "cancelled"
                ? t("import.read_cancelled", { defaultValue: "Reading was cancelled." })
                : status === "done"
                  ? t("import.read_in", {
                      seconds: pending.elapsedS.toFixed(1),
                      defaultValue: "Read in {{seconds}} s",
                    })
                  : t("import.drop_hint", {
                      defaultValue: "or drop files here. They stay on this computer.",
                    })}
            </span>
          )}
        </div>
        {dropFailed && (
          <p role="alert" className="text-state-error text-xs">
            {t("import.drop_failed", {
              defaultValue: "The dropped files could not be located. Use “Add files…” instead.",
            })}
          </p>
        )}
        {failure !== null && status !== "reading" && (
          <p role="alert" className="text-state-error text-xs tabular-nums">
            {importErrorText(failure, t)}
          </p>
        )}
      </div>
    </Section>
  );
}

function ReadingRules({ pending, draft }: { pending: Pending; draft: Draft | undefined }) {
  const { t } = useTranslation();
  const { readOptions: rules, status } = pending;
  const preview = draft?.preview;
  // A file that cannot be read may need another rule, so all of them show then.
  const all = preview === undefined && status === "failed";
  const comma = t("import.rule.comma", { defaultValue: "Comma (,)" });
  const titles = preview?.title_rows?.length ?? 0;
  const reason = preview?.orientation_reason;
  return (
    <Section strip title={t("import.rules", { defaultValue: "How the file is read" })}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Choice
            label={t("import.rule.orientation", { defaultValue: "Orientation" })}
            value={
              rules.orientation === "auto" ? (preview?.orientation ?? "rows") : rules.orientation
            }
            options={[
              ["rows", t("import.rule.rows", { defaultValue: "Samples in rows" })],
              ["columns", t("import.rule.in_columns", { defaultValue: "Samples in columns" })],
            ]}
            onChange={(orientation) => {
              setReadOptions({ orientation });
            }}
          />
          {rules.orientation === "auto" && reason != null && reason !== "" && (
            <span className="text-muted-foreground bg-surface-2 rounded-full border px-2 py-0.5 text-xs">
              {t(`import.orientation_reason.${reason}`, {
                defaultValue: reason.replaceAll("_", " "),
              })}
            </span>
          )}
        </div>
        {(all || preview?.decimal != null) && (
          <RuleSelect
            label={t("import.rule.decimal", { defaultValue: "Decimal" })}
            chosen={rules.decimal}
            found={preview?.decimal ?? null}
            options={[
              [".", t("import.rule.point", { defaultValue: "Point (.)" })],
              [",", comma],
            ]}
            onChange={(decimal) => {
              setReadOptions({ decimal });
            }}
          />
        )}
        {(all || preview?.delimiter != null) && (
          <RuleSelect
            label={t("import.rule.delimiter", { defaultValue: "Delimiter" })}
            chosen={rules.delimiter}
            found={preview?.delimiter ?? null}
            options={[
              [",", comma],
              [";", t("import.rule.semicolon", { defaultValue: "Semicolon (;)" })],
              ["\t", t("import.rule.tab", { defaultValue: "Tab" })],
              [" ", t("import.rule.space", { defaultValue: "Space" })],
            ]}
            onChange={(delimiter) => {
              setReadOptions({ delimiter });
            }}
          />
        )}
        {(all || preview?.encoding != null) && (
          <RuleSelect
            label={t("import.rule.encoding", { defaultValue: "Encoding" })}
            chosen={rules.encoding}
            found={encodingKey(preview?.encoding)}
            options={[
              ["utf-8", "UTF-8"],
              ["utf-16", "UTF-16"],
              ["shift_jis", "Shift-JIS"],
              ["cp1252", "CP1252"],
            ]}
            onChange={(encoding) => {
              setReadOptions({ encoding });
            }}
          />
        )}
        {titles > 0 && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {t("import.title_rows", {
              count: titles,
              defaultValue_one: "Skipped {{count, number}} title row above the table.",
              defaultValue_other: "Skipped {{count, number}} title rows above the table.",
            })}
          </span>
        )}
      </div>
    </Section>
  );
}

/** Several files: one under the other, or side by side by sample ID. */
function Combine({ pending, draft }: { pending: Pending; draft: Draft | undefined }) {
  const { t } = useTranslation();
  const rules = pending.readOptions;
  const names = (draft?.columns ?? [])
    .map((c) => c.name)
    .filter((name) => !Number.isFinite(Number(name)));
  if (rules.join_column !== null && !names.includes(rules.join_column))
    names.push(rules.join_column);
  return (
    <Section strip title={t("import.combine.title", { defaultValue: "Combine the files" })}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <Choice
          label={t("import.combine.title", { defaultValue: "Combine the files" })}
          value={rules.combine}
          options={[
            ["stack", t("import.combine.stack", { defaultValue: "Stack" })],
            ["join", t("import.combine.join", { defaultValue: "Join by ID" })],
          ]}
          onChange={(combine) => {
            setReadOptions({ combine });
          }}
        />
        {rules.combine === "join" ? (
          <>
            <label className="inline-flex items-center gap-1.5">
              {t("import.combine.column", { defaultValue: "ID column" })}
              <select
                className={cn(FIELD, "cursor-pointer")}
                value={rules.join_column ?? ""}
                onChange={(event) => {
                  const column = event.target.value;
                  setReadOptions({ join_column: column === "" ? null : column });
                }}
              >
                <option value="">
                  {t("import.combine.suggested", { defaultValue: "Sample ID (auto)" })}
                </option>
                {names.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex min-h-8 cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                className={CHECKBOX}
                checked={rules.normalize_numeric_ids}
                onChange={(event) => {
                  setReadOptions({ normalize_numeric_ids: event.target.checked });
                }}
              />
              {t("import.combine.normalize", { defaultValue: "Treat 01 and 1 as the same" })}
            </label>
          </>
        ) : (
          <span className="text-muted-foreground">
            {t("import.combine.stack_hint", {
              defaultValue: "The rows of each file go under those of the file before.",
            })}
          </span>
        )}
      </div>
    </Section>
  );
}

function Sheets({ pending }: { pending: Pending }) {
  const { t } = useTranslation();
  const { sheets, ticked, active, drafts } = pending;
  const [applied, setApplied] = useState<number | null>(null);
  return (
    <Section strip title={t("import.sheets.title", { defaultValue: "Sheets" })}>
      <ul className="flex flex-wrap gap-2">
        {sheets.map((sheet) => {
          const read = drafts[sheet]?.preview;
          return (
            <li
              key={sheet}
              className={cn(
                "flex items-center rounded-md border pr-1",
                sheet === active && "border-primary bg-surface-2",
              )}
            >
              <label className="inline-flex size-8 cursor-pointer items-center justify-center">
                <input
                  type="checkbox"
                  className={CHECKBOX}
                  aria-label={t("import.sheets.include", {
                    sheet,
                    defaultValue: "Import sheet {{sheet}}",
                  })}
                  checked={ticked.includes(sheet)}
                  onChange={(event) => {
                    setApplied(null);
                    tickSheet(sheet, event.target.checked);
                  }}
                />
              </label>
              <button
                type="button"
                aria-pressed={sheet === active}
                className={cn(
                  "min-h-8 max-w-60 cursor-pointer truncate rounded-md px-1.5 text-xs tabular-nums",
                  sheet === active
                    ? "font-semibold"
                    : "text-muted-foreground hover:text-foreground",
                  RING,
                )}
                title={sheet}
                onClick={() => {
                  setApplied(null);
                  showSheet(sheet);
                }}
              >
                {read === undefined
                  ? sheet
                  : `${sheet} (${String(read.n_rows)} × ${String(read.n_columns)})`}
              </button>
            </li>
          );
        })}
      </ul>
      {ticked.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Button
            className="text-xs"
            onClick={() => {
              setApplied(applyToSheets());
            }}
          >
            {t("import.sheets.apply", {
              defaultValue: "Apply to all sheets with the same columns",
            })}
          </Button>
          <span role="status" className="text-muted-foreground tabular-nums">
            {applied !== null &&
              t("import.sheets.applied", {
                count: applied,
                defaultValue_one: "Applied to {{count, number}} other sheet.",
                defaultValue_other: "Applied to {{count, number}} other sheets.",
              })}
          </span>
        </div>
      )}
    </Section>
  );
}

function Ranges({ draft }: { draft: Draft }) {
  const { t } = useTranslation();
  const { columns, ranges, preview } = draft;
  const problem = rangeProblem(draft);
  const nameAt = (index: number) => columns[index]?.name ?? "";
  return (
    <Section strip title={t("import.ranges.title", { defaultValue: "Spectral ranges" })}>
      <ul className="flex flex-col gap-2">
        {ranges.map((range) => {
          const [lo, hi] = featureRun(draft, range.from);
          const slider = (end: "from" | "to", label: string) => (
            <input
              type="range"
              aria-label={`${label}, ${range.name}`}
              aria-valuetext={nameAt(range[end])}
              min={lo}
              max={hi}
              step={1}
              value={range[end]}
              className={cn("accent-primary h-8 min-w-28 flex-1 cursor-pointer", RING)}
              onChange={(event) => {
                const index = Number(event.target.value);
                editDraft((d) => moveRange(d, range.id, end, index));
              }}
            />
          );
          return (
            <li key={range.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <input
                aria-label={t("import.ranges.name", { defaultValue: "Range name" })}
                className={cn(FIELD, "field-sizing-content max-w-full min-w-[18ch]")}
                value={range.name}
                onChange={(event) => {
                  const name = event.target.value;
                  editDraft((d) => renameRange(d, range.id, name));
                }}
                onBlur={() => {
                  if (range.name.trim() === "") editDraft((d) => autoNameRange(d, range.id));
                }}
              />
              {slider("from", t("import.ranges.first", { defaultValue: "First column" }))}
              <span className="font-mono whitespace-nowrap tabular-nums">
                {`${nameAt(range.from)} … ${nameAt(range.to)}`}
              </span>
              {slider("to", t("import.ranges.last", { defaultValue: "Last column" }))}
              <span className="text-muted-foreground min-w-[14ch] whitespace-nowrap tabular-nums">
                {t("import.ranges.variables", {
                  count: countColumns(preview, range.from, range.to),
                  defaultValue_one: "{{count, number}} variable",
                  defaultValue_other: "{{count, number}} variables",
                })}
              </span>
              {ranges.length > 1 && (
                <button
                  type="button"
                  aria-label={t("import.ranges.remove", {
                    name: range.name,
                    defaultValue: "Remove range {{name}}",
                  })}
                  className={cn(
                    "hover:bg-surface-2 inline-flex size-8 cursor-pointer items-center justify-center rounded-md border",
                    RING,
                  )}
                  onClick={() => {
                    editDraft((d) => removeRange(d, range.id));
                  }}
                >
                  <Trash2 aria-hidden size={14} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {problem !== null && (
        <p role="alert" className="text-state-error text-xs">
          {problem === "none"
            ? preview.suggested_roles.spectral_columns === null
              ? t("import.no_spectra")
              : t("import.ranges.none", {
                  defaultValue: "Give at least one column the role Features (X).",
                })
            : problem === "unnamed"
              ? t("import.ranges.unnamed", { defaultValue: "Give every range a name." })
              : t("import.ranges.duplicate", {
                  defaultValue: "Two ranges have the same name. Rename one of them.",
                })}
        </p>
      )}
      <Button
        className="w-fit text-xs"
        disabled={!columns.some((c) => c.role === "features")}
        onClick={() => {
          editDraft(addRange);
        }}
      >
        <Plus aria-hidden size={14} />
        {t("import.ranges.add", { defaultValue: "Add range" })}
      </Button>
    </Section>
  );
}

function SummaryLine({ draft }: { draft: Draft }) {
  const { t } = useTranslation();
  const { samples, variables, targets, missing, missingRows } = useMemo(
    () => summarize(draft),
    [draft],
  );
  const values = { count: targets, samples, variables, missing };
  return (
    <p className="text-xs font-medium tabular-nums">
      {missingRows === null
        ? t("import.summary", {
            ...values,
            defaultValue_one:
              "{{samples, number}} samples × {{variables, number}} variables, {{count, number}} target, {{missing, number}} missing",
            defaultValue_other:
              "{{samples, number}} samples × {{variables, number}} variables, {{count, number}} targets, {{missing, number}} missing",
          })
        : t("import.summary_first_rows", {
            ...values,
            rows: missingRows,
            defaultValue_one:
              "{{samples, number}} samples × {{variables, number}} variables, {{count, number}} target, {{missing, number}} missing in the first {{rows, number}} rows",
            defaultValue_other:
              "{{samples, number}} samples × {{variables, number}} variables, {{count, number}} targets, {{missing, number}} missing in the first {{rows, number}} rows",
          })}
    </p>
  );
}

/** Rows without a reference value are imported; what that means for a model is said here (N1). */
function TargetGaps({ draft }: { draft: Draft }) {
  const { t } = useTranslation();
  const gaps = useMemo(() => targetGaps(draft), [draft]);
  if (gaps.length === 0) return null;
  return (
    <div role="status" className="flex items-start gap-1.5 text-xs">
      <TriangleAlert aria-hidden size={14} className="text-state-warning mt-0.5 shrink-0" />
      <p>
        {gaps
          .map(({ name, missing }) =>
            t("import.y_missing", {
              count: missing,
              rows: draft.preview.n_rows,
              column: name,
              defaultValue_one:
                "{{count, number}} of {{rows, number}} rows has no {{column}} value.",
              defaultValue_other:
                "{{count, number}} of {{rows, number}} rows have no {{column}} value.",
            }),
          )
          .join(" ")}{" "}
        {t("import.y_missing_hint", {
          defaultValue:
            "They are imported, but a model cannot use them: add a “Select rows / columns” block before it and turn on “Drop rows without Y”.",
        })}
      </p>
    </div>
  );
}

export function ImportModal({ pending }: { pending: Pending }) {
  const { t } = useTranslation();
  const content = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const { drafts, ticked, sheets, status } = pending;
  const draft = drafts[pending.active];
  useEffect(windowShown, []);
  const preset = useMemo(() => (draft === undefined ? null : withPreset(draft)), [draft]);
  const commit = useMutation({
    mutationFn: (p: Pending) => commitImport(p, settingsOf(p)),
    onSuccess: (_, p) => {
      for (const key of p.ticked) {
        const imported = p.drafts[key];
        if (imported !== undefined) savePreset(imported);
      }
    },
    onSettled: (_data, _error, p) =>
      queryClient.invalidateQueries({ queryKey: ["datasets", p.projectId] }),
  });
  const ready =
    status === "done" &&
    pending.name.trim() !== "" &&
    ticked.length > 0 &&
    ticked.every((key) => {
      const table = drafts[key];
      return table !== undefined && rangeProblem(table) === null;
    });

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        // Not while the dataset is being made: it would land on the canvas unannounced.
        if (!open && !commit.isPending) closeImport();
      }}
    >
      <Dialog.Portal>
        {/* Inside the canvas: under the title bar, and right of the block menu where there is room. */}
        <Dialog.Overlay className="fixed inset-0 z-(--z-modal) grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center bg-black/40 p-4 pt-12 transition-opacity duration-200 ease-(--ease-out) motion-reduce:transition-none min-[1000px]:pl-64 starting:opacity-0">
          <Dialog.Content
            ref={content}
            aria-modal="true"
            onKeyDown={(event) => {
              event.stopPropagation(); // the canvas shortcuts stay out of the window
            }}
            onInteractOutside={(event) => {
              event.preventDefault(); // a click beside the window must not throw the roles away
            }}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              content.current?.focus();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              returnFocus(t("import.button"));
            }}
            className="bg-surface text-foreground shadow-float flex h-full max-h-[60rem] w-full max-w-[90rem] origin-center flex-col rounded-lg border transition-[opacity,scale] duration-200 ease-(--ease-out) outline-none motion-reduce:transition-none starting:scale-[0.96] starting:opacity-0"
          >
            <div className="flex items-start justify-between gap-3 border-b p-3">
              <div>
                <Dialog.Title className="text-sm font-semibold">{t("import.title")}</Dialog.Title>
                <Dialog.Description className="text-muted-foreground text-xs">
                  {t("import.description", {
                    defaultValue:
                      "Check what each column is, then import. The file is not changed.",
                  })}
                </Dialog.Description>
              </div>
              <Dialog.Close
                aria-label={t("import.close", { defaultValue: "Close import" })}
                disabled={commit.isPending}
                className={cn(
                  "hover:bg-surface-2 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md disabled:cursor-not-allowed disabled:opacity-45",
                  RING,
                )}
              >
                <X aria-hidden size={16} />
              </Dialog.Close>
            </div>
            {/* `inert` while the dataset is made: what is imported is what is on screen. */}
            <div
              inert={commit.isPending}
              className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3"
            >
              <Files pending={pending} />
              {draft !== undefined && <SummaryLine draft={draft} />}
              {draft !== undefined && <TargetGaps draft={draft} />}
              {pending.paths.length > 1 && <Combine pending={pending} draft={draft} />}
              {pending.paths.length > 0 && <ReadingRules pending={pending} draft={draft} />}
              {sheets.length > 1 && <Sheets pending={pending} />}
              {draft !== undefined && (
                <>
                  {draft.preview.warnings.map((w) => (
                    <p
                      key={w.code}
                      role="status"
                      className="text-state-warning text-xs tabular-nums"
                    >
                      {t(`import.warnings.${w.code}`, { ...w.params, defaultValue: w.code })}
                    </p>
                  ))}
                  {preset !== null && (
                    <div className="bg-surface-2 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-1.5 text-xs">
                      <span role="status">
                        {t("import.preset.found", {
                          defaultValue: "You imported a file with these columns before.",
                        })}
                      </span>
                      <Button
                        className="text-xs"
                        onClick={() => {
                          editDraft((d) => withPreset(d) ?? d);
                        }}
                      >
                        {t("import.preset.apply", { defaultValue: "Apply saved column setup" })}
                      </Button>
                    </div>
                  )}
                  <Ranges draft={draft} />
                  <Section title={t("import.columns")}>
                    {/* Keyed by read: a table read again starts folded, with nothing ticked. */}
                    <ImportTableEditor
                      key={draft.preview.import_id}
                      draft={draft}
                      onChange={editDraft}
                    />
                  </Section>
                </>
              )}
            </div>
            <div className="flex flex-col gap-2 border-t p-3">
              {commit.error !== null && (
                <p role="alert" className="text-state-error text-xs tabular-nums">
                  {importErrorText(commit.error, t)}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex min-w-0 flex-1 items-center gap-2 text-xs font-medium">
                  <span className="shrink-0">{t("import.name")}</span>
                  <input
                    className={cn(FIELD, "w-full max-w-md")}
                    value={pending.name}
                    disabled={commit.isPending}
                    onChange={(event) => {
                      renameImport(event.target.value);
                    }}
                  />
                </label>
                <div className="flex gap-2">
                  <Button onClick={closeImport} disabled={commit.isPending}>
                    {t("import.cancel")}
                  </Button>
                  <Button
                    variant="primary"
                    disabled={!ready || commit.isPending}
                    onClick={() => {
                      commit.mutate(pending);
                    }}
                  >
                    {ticked.length > 1
                      ? t("import.submit_sheets", {
                          count: ticked.length,
                          defaultValue: "Import {{count, number}} sheets",
                        })
                      : t("import.submit")}
                  </Button>
                </div>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
