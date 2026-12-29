// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ImportModal.tsx — the import window (UI_GUIDE.md §5, modal by the exception in
// §0 C11): the files and their reading, the reader's guesses to correct, sheets, spectral ranges and
// the table that edits the column roles. It asks nothing about units or signal type.
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, FileText, Plus, RotateCw, Trash2, TriangleAlert, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { unitSymbol } from "@/plots/units";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import {
  addPaths,
  addRange,
  applyToSheets,
  autoNameRange,
  axisLabel,
  cancelRead,
  closeImport,
  type ColumnRole,
  commitImport,
  countColumns,
  type Draft,
  dropRemembered,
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
  setRoles,
  settingsOf,
  showSheet,
  snapRangeIndex,
  summarize,
  targetGaps,
  tickSheet,
  useImport,
  windowShown,
} from "./importData";
import { savePreset } from "./importPresets";
import { ImportTableEditor } from "./ImportTableEditor";

const RING = "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2";
const FIELD = cn("bg-surface text-foreground h-8 min-w-0 rounded-md border px-2 text-xs", RING);
const CHECKBOX = cn("accent-primary size-4 cursor-pointer", RING);
const STEP = cn(
  "bg-surface text-foreground inline-flex size-8 shrink-0 cursor-pointer items-center justify-center border text-sm font-medium disabled:cursor-not-allowed disabled:opacity-45",
  RING,
);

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
              ? "bg-surface-2 text-foreground outline-primary outline-1 -outline-offset-1"
              : "text-muted-foreground hover:bg-surface-2",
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
            ? t("import.rule.auto_found", { value: foundText })
            : t("import.rule.auto")}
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

/** A titled line of the window, its title beside it. */
function Strip({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex shrink-0 flex-wrap items-start gap-x-4 gap-y-2">
      <h3 className="w-32 shrink-0 py-2 text-xs font-semibold">{title}</h3>
      <div className="flex min-w-60 flex-1 flex-col gap-2">{children}</div>
    </section>
  );
}

/** Something the user should know or do, with the button that does it where there is one. */
function Problem({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <p className="flex min-h-8 max-w-[90ch] items-center gap-1.5">
        <TriangleAlert aria-hidden size={14} className="text-state-warning shrink-0" />
        <span>{children}</span>
      </p>
      {action}
    </div>
  );
}

/** The folder path of a dropped file: only the preload can tell it (Electron `webUtils`). */
function droppedPaths(files: FileList): string[] {
  return [...files].flatMap((file) => {
    const path = window.vibechem?.pathForFile?.(file) ?? "";
    return path === "" ? [] : [path];
  });
}

/** The file extension with its dot (`".csv"`), or `""` when it has none. */
const extension = (path: string): string => /\.[^.\\/]*$/.exec(path)?.[0].toLowerCase() ?? "";

/** The format a file extension usually holds, for badges of files other than the first read. */
const FORMAT_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".csv": "csv",
  ".tsv": "tsv",
  ".tab": "tsv",
  ".txt": "csv",
  ".dpt": "csv",
  ".xlsx": "xlsx",
  ".xlsm": "xlsx",
  ".jcamp": "jcamp",
  ".jcm": "jcamp",
  ".dx": "jcamp",
  ".spc": "spc",
  ".spa": "spa",
  ".wdf": "wdf",
  ".opus": "opus",
  ".sp": "perkinelmer",
};

/** Space the block library takes on the left when it is visible (0 when hidden). */
function useLibraryGutter(): number {
  const [gutter, setGutter] = useState(0);
  useEffect(() => {
    const main = document.querySelector("main");
    const sibling = main?.previousElementSibling;
    if (!(sibling instanceof HTMLElement) || sibling.tagName !== "ASIDE") return;
    const measure = () => {
      setGutter(window.innerWidth >= 1000 ? sibling.getBoundingClientRect().width : 0);
    };
    const timer = window.setTimeout(measure, 0);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(sibling);
    window.addEventListener("resize", measure);
    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return gutter;
}

function Files({
  pending,
  large,
  over,
  dropFailed,
  onClearDropError,
}: {
  pending: Pending;
  large: boolean;
  over: boolean;
  dropFailed: boolean;
  onClearDropError: () => void;
}) {
  const { t } = useTranslation();
  const { paths, status, error } = pending;
  const pick = useMutation({
    mutationFn: () =>
      pickPaths(t("import.pick_title"), t("import.pick_filter"), t("import.pick_all_files")),
    onSuccess: (picked) => {
      onClearDropError();
      if (picked.length > 0) addPaths(picked);
    },
  });
  const reading = t("import.reading");
  const failure = error ?? pick.error;
  // The engine names the format of the first file only: others are told by their extension.
  const draft = pending.drafts[pending.active];
  const format = status === "done" && draft?.stale === false ? draft.preview.detected_format : null;
  const formatOf = (path: string, index: number): string | null =>
    paths.length === 1
      ? format
      : index === 0 && format !== null
        ? format
        : (FORMAT_BY_EXTENSION[extension(path)] ?? format);
  return (
    <section
      aria-label={t("import.files")}
      data-testid="import-drop"
      className={cn(
        "flex flex-col gap-2 rounded-lg",
        large
          ? "min-h-48 flex-1 items-center justify-center border border-dashed p-6"
          : "shrink-0 outline-offset-4",
        over && (large ? "border-focus bg-surface-2" : "outline-focus outline-2 outline-dashed"),
      )}
    >
      <div
        className={cn(
          "flex min-h-8 max-w-full flex-wrap items-center gap-2 text-xs",
          large && "justify-center",
        )}
      >
        {paths.length > 0 && (
          <ul className="contents">
            {paths.map((path, index) => {
              const name = fileName(path);
              const detected = formatOf(path, index);
              return (
                <li
                  key={path}
                  className="bg-surface-2 inline-flex max-w-full items-center gap-1.5 rounded-md pl-2"
                >
                  <FileText aria-hidden size={14} className="shrink-0" />
                  <span className="min-w-0 truncate font-medium" title={path}>
                    {name}
                  </span>
                  {detected !== null && (
                    <span className="bg-surface text-muted-foreground shrink-0 rounded-sm border px-1.5 py-0.5 uppercase">
                      {detected}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={t("import.remove_file", { name })}
                    title={t("import.remove_file", { name })}
                    className={cn(
                      "text-muted-foreground hover:text-foreground inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md",
                      RING,
                    )}
                    onClick={() => {
                      removePath(path);
                    }}
                  >
                    <X aria-hidden size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <Button
          className="text-xs cursor-pointer"
          disabled={pick.isPending}
          onClick={() => {
            onClearDropError();
            pick.mutate();
          }}
        >
          <Plus aria-hidden size={14} />
          {t("import.add_files")}
        </Button>
        {paths.length === 0 && (
          <span className="text-muted-foreground">{t("import.drop_hint")}</span>
        )}
        {status === "done" && (
          <span className="text-muted-foreground tabular-nums">
            {t("import.read_in", {
              seconds: pending.elapsedS.toFixed(1),
              defaultValue: "Read in {{seconds}} s",
            })}
          </span>
        )}
        {status === "reading" && (
          <div className="flex min-w-72 flex-1 items-center gap-2">
            <span role="status">{reading}</span>
            <ReadingBar label={reading} />
            <Elapsed key={pending.startedAt} since={pending.startedAt} />
            <Button
              className="text-xs"
              aria-label={t("import.cancel_reading")}
              onClick={cancelRead}
            >
              {t("import.cancel")}
            </Button>
          </div>
        )}
      </div>
      {dropFailed && (
        <p role="alert" className="text-state-error text-xs">
          {t("import.drop_failed")}
        </p>
      )}
      {(status === "cancelled" || (failure !== null && status !== "reading")) && (
        <div
          className={cn(
            "flex max-w-[90ch] flex-wrap items-center gap-x-3 gap-y-1 text-xs",
            large && "justify-center text-center",
          )}
        >
          {failure === null ? (
            <p role="status">{t("import.read_cancelled")}</p>
          ) : (
            <p role="alert" className="text-state-error tabular-nums">
              {importErrorText(failure, t)}
            </p>
          )}
          {paths.length > 0 && (
            <Button className="text-xs" onClick={readAgain}>
              <RotateCw aria-hidden size={14} />
              {t("import.retry")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

/** How the file is read: folded, unless the reader had to guess or could not read it. */
function ReadingRules({ pending, draft }: { pending: Pending; draft: Draft | undefined }) {
  const { t } = useTranslation();
  const { readOptions: rules, status } = pending;
  const preview = draft?.preview;
  // A file that cannot be read may need another rule, so all of them show then.
  const all = preview === undefined && status === "failed";
  const reason = preview?.orientation_reason;
  const guessed = rules.orientation === "auto" && reason != null && reason !== "";
  const doubtful =
    all || guessed || (draft !== undefined && preview?.suggested_roles.spectral_columns === null);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? doubtful;
  const [customHeader, setCustomHeader] = useState(
    rules.header_row !== null && rules.header_row > 1 ? rules.header_row : 2,
  );
  const change = (options: Parameters<typeof setReadOptions>[0]) => {
    setChosen(true); // stays open when the new reading leaves no doubt
    setReadOptions(options);
  };
  const comma = t("import.rule.comma");
  const titles = preview?.title_rows?.length ?? 0;
  const title = t("import.rules");
  return (
    <section aria-label={title} className="flex shrink-0 flex-col gap-1">
      <button
        type="button"
        aria-expanded={open}
        className={cn(
          "hover:bg-surface-2 -mx-2 flex min-h-8 w-fit cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-semibold",
          RING,
        )}
        onClick={() => {
          setChosen(!open);
        }}
      >
        <ChevronRight aria-hidden size={14} className={cn(open && "rotate-90")} />
        {title}
      </button>
      <div hidden={!open} className={cn(open && "flex flex-wrap items-center gap-x-4 gap-y-2")}>
        <div className="flex flex-wrap items-center gap-2">
          <Choice
            label={t("import.rule.orientation")}
            value={
              rules.orientation === "auto" ? (preview?.orientation ?? "rows") : rules.orientation
            }
            options={[
              ["rows", t("import.rule.rows")],
              ["columns", t("import.rule.in_columns")],
            ]}
            onChange={(orientation) => {
              change({ orientation });
            }}
          />
          {guessed && (
            <span className="text-muted-foreground text-xs">
              {t(`import.orientation_reason.${reason}`)}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5">
            {t("import.rule.header_row", { defaultValue: "Header row" })}
            <select
              className={cn(FIELD, "cursor-pointer")}
              value={rules.header_row === null ? "none" : rules.header_row === 1 ? "1" : "custom"}
              onChange={(event) => {
                const value = event.target.value;
                if (value === "none") change({ header_row: null });
                else if (value === "1") change({ header_row: 1 });
                else {
                  setCustomHeader(customHeader);
                  change({ header_row: customHeader });
                }
              }}
            >
              <option value="none">
                {t("import.rule.header_none", { defaultValue: "No header" })}
              </option>
              <option value="1">
                {t("import.rule.header_row_one", { defaultValue: "Row 1" })}
              </option>
              <option value="custom">
                {t("import.rule.header_custom", { defaultValue: "Custom row" })}
              </option>
            </select>
          </label>
          {rules.header_row !== null && rules.header_row > 1 && (
            <label className="inline-flex items-center gap-1.5">
              <input
                type="number"
                min={2}
                max={999}
                aria-label={t("import.rule.header_index", {
                  defaultValue: "Header row number",
                })}
                value={rules.header_row}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Number.isInteger(next) && next >= 2) {
                    setCustomHeader(next);
                    change({ header_row: next });
                  }
                }}
                className={cn(FIELD, "w-16 cursor-text tabular-nums")}
              />
            </label>
          )}
        </div>
        {(all || preview?.decimal != null) && (
          <RuleSelect
            label={t("import.rule.decimal")}
            chosen={rules.decimal}
            found={preview?.decimal ?? null}
            options={[
              [".", t("import.rule.point")],
              [",", comma],
            ]}
            onChange={(decimal) => {
              change({ decimal });
            }}
          />
        )}
        {(all || preview?.delimiter != null) && (
          <RuleSelect
            label={t("import.rule.delimiter")}
            chosen={rules.delimiter}
            found={preview?.delimiter ?? null}
            options={[
              [",", comma],
              [";", t("import.rule.semicolon")],
              ["\t", t("import.rule.tab")],
              [" ", t("import.rule.space")],
            ]}
            onChange={(delimiter) => {
              change({ delimiter });
            }}
          />
        )}
        {(all || preview?.encoding != null) && (
          <RuleSelect
            label={t("import.rule.encoding")}
            chosen={rules.encoding}
            found={encodingKey(preview?.encoding)}
            options={[
              ["utf-8", "UTF-8"],
              ["utf-16", "UTF-16"],
              ["shift_jis", "Shift-JIS"],
              ["cp1252", "CP1252"],
            ]}
            onChange={(encoding) => {
              change({ encoding });
            }}
          />
        )}
        {titles > 0 && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {t("import.title_rows", {
              count: titles,
            })}
          </span>
        )}
      </div>
    </section>
  );
}

/** Several files: other samples, or more columns of the same ones. */
function Combine({ pending, draft }: { pending: Pending; draft: Draft | undefined }) {
  const { t } = useTranslation();
  const rules = pending.readOptions;
  const names = (draft?.columns ?? [])
    .map((c) => c.name)
    .filter((name) => !Number.isFinite(Number(name)));
  if (rules.join_column !== null && !names.includes(rules.join_column))
    names.push(rules.join_column);
  return (
    <Strip title={t("import.combine.title")}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <Choice
          label={t("import.combine.title")}
          value={rules.combine}
          options={[
            ["stack", t("import.combine.stack")],
            ["join", t("import.combine.join")],
          ]}
          onChange={(combine) => {
            setReadOptions({ combine });
          }}
        />
        {rules.combine === "stack" && draft !== undefined && repeatedIds(draft) > 0 && (
          <Problem>{t("import.same_ids_in_files")}</Problem>
        )}
        {rules.combine === "join" && (
          <>
            <label className="inline-flex items-center gap-1.5">
              {t("import.combine.column")}
              <select
                className={cn(FIELD, "cursor-pointer")}
                value={rules.join_column ?? ""}
                onChange={(event) => {
                  const column = event.target.value;
                  setReadOptions({ join_column: column === "" ? null : column });
                }}
              >
                <option value="">{t("import.combine.suggested")}</option>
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
              {t("import.combine.normalize")}
            </label>
          </>
        )}
      </div>
    </Strip>
  );
}

function Sheets({ pending }: { pending: Pending }) {
  const { t } = useTranslation();
  const { sheets, ticked, active, drafts } = pending;
  const [applied, setApplied] = useState<number | null>(null);
  const several = sheets.length > 1;
  return (
    <Strip title={t("import.sheets.title")}>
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
                  aria-label={t("import.sheets.include", { sheet })}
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
                  "min-h-8 max-w-60 cursor-pointer truncate rounded-md px-1.5 text-xs font-medium tabular-nums",
                  sheet !== active && "text-muted-foreground hover:text-foreground",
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
      {several && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Button
            className="text-xs"
            onClick={() => {
              setApplied(applyToSheets());
            }}
          >
            {t("import.sheets.apply_matching", { defaultValue: "Apply to matching sheets" })}
          </Button>
          <span role="status" className="text-muted-foreground tabular-nums">
            {applied !== null &&
              (applied > 0
                ? t("import.sheets.applied", { count: applied })
                : t("import.sheets.applied_none", {
                    defaultValue: "No other sheet has the same columns.",
                  }))}
          </span>
        </div>
      )}
    </Strip>
  );
}

/** One range's first and last columns on a single track, with two thumbs. */
function DualRangeSlider({
  lo,
  hi,
  from,
  to,
  labelFrom,
  labelTo,
  valueText,
  onMove,
}: {
  lo: number;
  hi: number;
  from: number;
  to: number;
  labelFrom: string;
  labelTo: string;
  valueText: (index: number) => string;
  onMove: (end: "from" | "to", index: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<"from" | "to" | null>(null);
  const span = Math.max(1, hi - lo);
  const pct = (value: number) => ((Math.min(hi, Math.max(lo, value)) - lo) / span) * 100;
  const move = (end: "from" | "to", raw: number) => {
    const index = Math.min(hi, Math.max(lo, raw));
    onMove(end, end === "from" ? Math.min(index, to) : Math.max(index, from));
  };
  const indexAt = (clientX: number): number => {
    const box = track.current?.getBoundingClientRect();
    if (box === undefined || box.width <= 0) return lo;
    const share = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    return Math.round(lo + share * (hi - lo));
  };
  const onKey = (end: "from" | "to", event: KeyboardEvent<HTMLElement>) => {
    const current = end === "from" ? from : to;
    const step = event.shiftKey ? 10 : 1;
    const next =
      event.key === "ArrowLeft"
        ? current - step
        : event.key === "ArrowRight"
          ? current + step
          : event.key === "Home"
            ? lo
            : event.key === "End"
              ? hi
              : null;
    if (next === null) return;
    event.preventDefault();
    move(end, next);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const thumb = (event.target as HTMLElement).closest<HTMLElement>("[data-thumb]");
    const chosen = thumb?.dataset["thumb"] as "from" | "to" | undefined;
    const index = indexAt(event.clientX);
    const end = chosen ?? (Math.abs(index - from) <= Math.abs(index - to) ? "from" : "to");
    drag.current = end;
    if (chosen === undefined) move(end, index);
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current === null) return;
    move(drag.current, indexAt(event.clientX));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    drag.current = null;
    if (
      typeof event.currentTarget.hasPointerCapture === "function" &&
      event.currentTarget.hasPointerCapture(event.pointerId) &&
      typeof event.currentTarget.releasePointerCapture === "function"
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };
  const thumb = (end: "from" | "to", label: string, value: number) => (
    <div
      role="slider"
      tabIndex={0}
      data-thumb={end}
      aria-label={label}
      aria-valuemin={lo}
      aria-valuemax={hi}
      aria-valuenow={value}
      aria-valuetext={valueText(value)}
      style={{ left: `${String(pct(value))}%` }}
      className="focus-visible:outline-focus absolute top-1/2 flex size-8 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
      onKeyDown={(event) => {
        onKey(end, event);
      }}
    >
      <span
        aria-hidden
        className="border-primary bg-surface pointer-events-none block size-4 rounded-full border-2 shadow-sm"
      />
    </div>
  );
  return (
    <div className="flex h-8 min-w-24 flex-1 items-center px-2">
      <div
        ref={track}
        className="relative h-8 w-full touch-none select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <span
          aria-hidden
          className="bg-surface-2 absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full border"
        />
        <span
          aria-hidden
          className="bg-primary absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full"
          style={{
            left: `${String(pct(from))}%`,
            width: `${String(Math.max(0, pct(to) - pct(from)))}%`,
          }}
        />
        {thumb("from", labelFrom, from)}
        {thumb("to", labelTo, to)}
      </div>
    </div>
  );
}

/** One end of a range: a `-`/`+` stepper and an input that snaps a typed value. */
function RangeEnd({
  label,
  display,
  value,
  min,
  max,
  onStep,
  onSnap,
}: {
  label: string;
  display: string;
  value: number;
  min: number;
  max: number;
  onStep: (delta: number) => void;
  onSnap: (text: string) => string | null;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(display);
  const commit = () => {
    const snapped = onSnap(text);
    setText(snapped ?? display);
  };
  return (
    <div role="group" aria-label={label} className="inline-flex items-center gap-1 text-xs">
      <span className="shrink-0">{label}</span>
      <span className="inline-flex items-center">
        <button
          type="button"
          aria-label={t("import.ranges.decrease", {
            defaultValue: "Decrease {{label}}",
            label,
          })}
          title={t("import.ranges.decrease", { defaultValue: "Decrease {{label}}", label })}
          disabled={value <= min}
          className={cn(STEP, "rounded-l-md border-r-0")}
          onClick={() => {
            onStep(-1);
          }}
        >
          -
        </button>
        <input
          type="text"
          inputMode="decimal"
          aria-label={label}
          value={text}
          className={cn(
            "bg-surface text-foreground h-8 w-[9ch] min-w-0 rounded-md border px-1 text-center font-mono text-xs tabular-nums",
            RING,
          )}
          onChange={(event) => {
            setText(event.target.value);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit();
            } else if (event.key === "Escape") {
              setText(display);
              event.currentTarget.blur();
            }
          }}
        />
        <button
          type="button"
          aria-label={t("import.ranges.increase", {
            defaultValue: "Increase {{label}}",
            label,
          })}
          title={t("import.ranges.increase", { defaultValue: "Increase {{label}}", label })}
          disabled={value >= max}
          className={cn(STEP, "rounded-r-md border-l-0")}
          onClick={() => {
            onStep(1);
          }}
        >
          +
        </button>
      </span>
    </div>
  );
}

function Ranges({ draft }: { draft: Draft }) {
  const { t } = useTranslation();
  const { columns, ranges, preview } = draft;
  const problem = rangeProblem(draft);
  const several = ranges.length > 1;
  const unit = unitSymbol(preview.suggested_roles.spectral_columns?.axis_unit ?? "");
  // The name is that of the output on the block: one unnamed range needs none.
  const named = several || ranges[0]?.named === true;
  const nameAt = (index: number) => axisLabel(columns[index]?.name ?? "");
  return (
    <Strip title={t("import.ranges.title", { defaultValue: "Variable range" })}>
      {ranges.length > 0 && (
        <ul className="flex flex-col gap-2">
          {ranges.map((range, i) => {
            const [lo, hi] = featureRun(draft, range.from);
            const endLabel = (end: "from" | "to") => {
              const label = t(`import.ranges.${end === "from" ? "first" : "last"}`);
              return several ? `${label}, ${range.name}` : label;
            };
            const moveEnd = (end: "from" | "to", index: number) => {
              editDraft((d) => moveRange(d, range.id, end, index));
            };
            const snap = (end: "from" | "to", text: string): string | null => {
              const index = snapRangeIndex(columns, lo, hi, text);
              if (index === null) return null;
              const target =
                end === "from" ? Math.min(index, range.to) : Math.max(index, range.from);
              moveEnd(end, target);
              return nameAt(target);
            };
            return (
              <li key={range.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {named && (
                  <input
                    aria-label={t("import.ranges.name")}
                    title={t("import.ranges.name_tip")}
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
                )}
                <DualRangeSlider
                  lo={lo}
                  hi={hi}
                  from={range.from}
                  to={range.to}
                  labelFrom={endLabel("from")}
                  labelTo={endLabel("to")}
                  valueText={nameAt}
                  onMove={moveEnd}
                />
                <RangeEnd
                  key={`${String(range.id)}-from-${String(range.from)}`}
                  label={endLabel("from")}
                  display={nameAt(range.from)}
                  value={range.from}
                  min={lo}
                  max={range.to}
                  onStep={(delta) => {
                    moveEnd("from", range.from + delta);
                  }}
                  onSnap={(text) => snap("from", text)}
                />
                <RangeEnd
                  key={`${String(range.id)}-to-${String(range.to)}`}
                  label={endLabel("to")}
                  display={nameAt(range.to)}
                  value={range.to}
                  min={range.from}
                  max={hi}
                  onStep={(delta) => {
                    moveEnd("to", range.to + delta);
                  }}
                  onSnap={(text) => snap("to", text)}
                />
                {unit !== "" && <span>{unit}</span>}
                {several && (
                  <>
                    <span className="text-muted-foreground min-w-[12ch] whitespace-nowrap tabular-nums">
                      {t("import.ranges.variables", {
                        count: countColumns(preview, range.from, range.to),
                      })}
                    </span>
                    <button
                      type="button"
                      aria-label={t("import.ranges.remove", { name: range.name })}
                      title={t("import.ranges.remove", { name: range.name })}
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
                  </>
                )}
                {i === ranges.length - 1 && <AddRange />}
              </li>
            );
          })}
        </ul>
      )}
      {problem !== null && (
        <p role="alert" className="text-state-error flex min-h-8 items-center text-xs">
          {t(
            problem === "none" && preview.suggested_roles.spectral_columns === null
              ? "import.no_spectra"
              : `import.ranges.${problem}`,
          )}
        </p>
      )}
    </Strip>
  );
}

function AddRange() {
  const { t } = useTranslation();
  return (
    <Button
      className="text-xs"
      title={t("import.ranges.add_tip")}
      onClick={() => {
        editDraft(addRange);
      }}
    >
      <Plus aria-hidden size={14} />
      {t("import.ranges.add")}
    </Button>
  );
}

/** Names shown in the summary; the table has the rest. */
const NAMES_SHOWN = 4;

/** In one line, what the import brings in. */
function SummaryLine({ draft }: { draft: Draft }) {
  const { t, i18n } = useTranslation();
  const { samples, variables, span, ranges, y, classes, missing } = useMemo(
    () => summarize(draft),
    [draft],
  );
  const listed = (names: readonly string[]) => {
    const list = names.slice(0, NAMES_SHOWN);
    if (names.length > NAMES_SHOWN) {
      list.push(t("import.summary.more", { count: names.length - NAMES_SHOWN }));
    }
    return new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(list);
  };
  return (
    <p data-testid="import-summary" className="shrink-0 text-sm font-medium">
      {[
        variables === 0
          ? t("import.summary.samples", { count: samples })
          : span === null
            ? t("import.summary.ranges", { count: samples, variables, ranges })
            : t("import.summary.spectra", {
                count: samples,
                variables,
                from: span.from,
                to: `${span.to} ${span.unit}`.trim(),
              }),
        y.length > 0 && t("import.summary.y", { count: y.length, names: listed(y) }),
        classes.length > 0 && t("import.summary.class", { names: listed(classes) }),
        t("import.summary.missing", { count: missing, defaultValue: "{{count}} missing" }),
      ]
        .filter((part) => part !== false)
        .join(" ")}
    </p>
  );
}

/** How many sample IDs are in more than one row, for the column that has this role now. */
function repeatedIds({ preview, columns }: Draft): number {
  const id = columns.findIndex((c) => c.role === "sample_id");
  if (id < 0) return 0;
  const said = preview.warnings.find((w) => w.code === "IMPORT_DUPLICATE_SAMPLE_IDS");
  return preview.column_stats?.[id]?.duplicate_count ?? Number(said?.params["count"] ?? 0);
}

/** What the reader found wrong, each with what to do about it. */
function Problems({ pending, draft }: { pending: Pending; draft: Draft }) {
  const { t } = useTranslation();
  const { preview, columns, ranges } = draft;
  const gaps = useMemo(() => targetGaps(draft), [draft]);
  const id = columns.findIndex((c) => c.role === "sample_id");
  const repeated = repeatedIds(draft);
  // Two files with the same IDs, one under the other: said beside the choice that puts it right.
  const twins = repeated > 0 && pending.paths.length > 1 && pending.readOptions.combine === "stack";
  const empty = columns.flatMap(({ role }, i) =>
    role !== "features" &&
    role !== "skip" &&
    (preview.column_stats?.[i]?.n_missing ?? -1) >= preview.n_rows
      ? [i]
      : [],
  );
  const setRole = (index: number, role: ColumnRole, label: string) => (
    <Button
      className="text-xs"
      onClick={() => {
        editDraft((d) => setRoles(d, [index], role));
      }}
    >
      {label}
    </Button>
  );
  const leaveOut = (index: number) =>
    setRole(index, "skip", t("import.leave_out", { column: columns[index]?.name ?? "" }));
  return (
    <>
      {preview.warnings.map(({ code, params }) => {
        const index = columns.findIndex((c) => c.name === params["column"]);
        const text = t(`import.warnings.${code}`, { ...params, defaultValue: "" });
        if (code === "IMPORT_DUPLICATE_SAMPLE_IDS") return null; // said below, for the column in use
        if (code === "IMPORT_FILE_INVALID") {
          if (columns[index]?.role === "skip") return null;
          return (
            <Problem key={code} action={index < 0 ? undefined : leaveOut(index)}>
              {text}
            </Problem>
          );
        }
        // Leaving out a column inside a range would cut it in two: only its ends can go.
        const atEnd = ranges.some((r) => r.from !== r.to && (r.from === index || r.to === index));
        return (
          <Problem
            key={code}
            action={
              code === "IMPORT_NON_NUMERIC_VALUES" && atEnd && index >= 0
                ? leaveOut(index)
                : undefined
            }
          >
            {text}
          </Problem>
        );
      })}
      {repeated > 0 && !twins && (
        <Problem action={setRole(id, "group_id", t("import.use_as_replicate"))}>
          {t("import.warnings.IMPORT_DUPLICATE_SAMPLE_IDS", { count: repeated })}
        </Problem>
      )}
      {empty.map((i) => (
        <Problem key={`empty-${String(i)}`} action={leaveOut(i)}>
          {t("import.empty_column", { column: columns[i]?.name ?? "" })}
        </Problem>
      ))}
      {gaps.length > 0 && !twins && (
        <Problem>
          {[
            ...gaps.map(({ name, missing }) =>
              t("import.y_missing", { count: missing, rows: preview.n_rows, column: name }),
            ),
            t("import.y_missing_hint"),
          ].join(" ")}
        </Problem>
      )}
    </>
  );
}

export function ImportModal({ pending }: { pending: Pending }) {
  const { t } = useTranslation();
  const content = useRef<HTMLDivElement>(null);
  const gutter = useLibraryGutter();
  const queryClient = useQueryClient();
  const { drafts, ticked, sheets, status } = pending;
  const draft = drafts[pending.active];
  const [over, setOver] = useState(false);
  const [dropFailed, setDropFailed] = useState(false);
  useEffect(windowShown, []);
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    const dropped = droppedPaths(event.dataTransfer.files);
    setDropFailed(dropped.length === 0);
    if (dropped.length > 0) addPaths(dropped);
  };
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
        <Dialog.Overlay
          className="fixed inset-0 z-(--z-modal) grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center bg-black/40 p-4 pt-12 transition-opacity duration-200 ease-(--ease-out) motion-reduce:transition-none starting:opacity-0"
          style={gutter > 0 ? { paddingLeft: gutter } : undefined}
        >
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
            onDragOver={(event) => {
              event.preventDefault();
              if (event.dataTransfer !== undefined) event.dataTransfer.dropEffect = "copy";
              setOver(true);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
            }}
            onDrop={onDrop}
            className="bg-surface text-foreground shadow-float relative flex h-full max-h-[60rem] w-full max-w-[90rem] origin-center flex-col rounded-lg border transition-[opacity,scale] duration-200 ease-(--ease-out) outline-none motion-reduce:transition-none starting:scale-[0.96] starting:opacity-0"
          >
            {over && (
              <div
                data-drop-zone
                role="status"
                className="border-focus bg-focus/10 pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-lg border-2 border-dashed"
              >
                <span className="bg-surface text-foreground shadow-float rounded-md border px-3 py-2 text-sm font-medium">
                  {t("import.drop_here", { defaultValue: "Drop files to import" })}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between gap-3 border-b py-1.5 pr-1.5 pl-3">
              <Dialog.Title className="text-sm font-semibold">{t("import.title")}</Dialog.Title>
              <Dialog.Close
                aria-label={t("import.close")}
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
              <Files
                pending={pending}
                large={draft === undefined}
                over={over}
                dropFailed={dropFailed}
                onClearDropError={() => {
                  setDropFailed(false);
                }}
              />
              {pending.paths.length > 1 && <Combine pending={pending} draft={draft} />}
              {sheets.length > 1 && <Sheets pending={pending} />}
              {draft !== undefined && (
                <>
                  <SummaryLine draft={draft} />
                  <Problems pending={pending} draft={draft} />
                  {draft.remembered === true && (
                    <div className="flex shrink-0 flex-wrap items-center gap-3 text-xs">
                      <span role="status">{t("import.preset.found")}</span>
                      <Button className="text-xs" onClick={dropRemembered}>
                        {t("import.preset.drop")}
                      </Button>
                    </div>
                  )}
                </>
              )}
              {draft !== undefined && (
                <>
                  {/* Keyed by read: a table read again starts folded, with nothing ticked. */}
                  <ImportTableEditor
                    key={draft.preview.import_id}
                    draft={draft}
                    onChange={editDraft}
                  />
                  <Ranges draft={draft} />
                </>
              )}
              {(draft !== undefined || status === "failed") && (
                <ReadingRules pending={pending} draft={draft} />
              )}
            </div>
            <div className="flex flex-col gap-2 border-t p-3">
              {commit.error !== null && (
                <p role="alert" className="text-state-error text-xs tabular-nums">
                  {importErrorText(commit.error, t)}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  hidden={draft === undefined}
                  className={cn(
                    "min-w-0 flex-1 items-center gap-2 text-xs font-medium",
                    draft !== undefined && "flex",
                  )}
                >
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
                <div className="ml-auto flex gap-2">
                  <Button onClick={closeImport} disabled={commit.isPending}>
                    {t("import.cancel")}
                  </Button>
                  <Button
                    variant="data"
                    disabled={!ready || commit.isPending}
                    onClick={() => {
                      commit.mutate(pending);
                    }}
                  >
                    {ticked.length > 1
                      ? t("import.submit_sheets", { count: ticked.length })
                      : draft === undefined
                        ? t("import.submit")
                        : t("import.submit_samples", { count: draft.preview.n_rows })}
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
