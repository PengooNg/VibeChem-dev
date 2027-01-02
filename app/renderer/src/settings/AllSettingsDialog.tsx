// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/AllSettingsDialog.tsx — "All settings" (plan_phase7.md §3.2): every
// setting in one modal dialog, one category at a time beside the list of categories. Only what
// changes the app is here. Settings that are hard to guess have a "?" beside their name whose
// explanation floats over the dialog on hover or focus.
import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleHelp, Cpu, Hash, Palette, RefreshCw, User, Wrench, X } from "lucide-react";
import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { getEngineConnection, request } from "@/api/client";
import { errorText } from "@/api/errorText";
import { ProfileSettingsSection, ShowHintsAgain } from "@/hints/ProfileSettingsSection";
import {
  patchActiveProfile,
  type ProfileSettings,
  useActiveProfileSettings,
} from "@/hints/profilesState";
import { formatGb } from "@/jobs/format";
import { CoresSelect } from "@/jobs/JobsPanel";
import { JOURNAL_PRESETS } from "@/plots/figureComposer";
import { REPORT_TYPES } from "@/plots/reportExport";
import { useExecution } from "@/state/execution";
import { useProject } from "@/state/project";
import { Button } from "@/ui/Button";
import { Select as UiSelect } from "@/ui/Select";
import { Switch } from "@/ui/Switch";
import { cn } from "@/ui/utils";

import {
  type AutoRunLimit,
  canOpenLogsFolder,
  type EngineSettings,
  openLogsFolder,
  PREF_OPTIONS,
  type Prefs,
  resetAppSettings,
  restoreAppSettings,
  setPref,
  useAllSettings,
  useAppPrefs,
} from "./appSettings";
import { LanguageSelect } from "./LanguageSelect";
import { ThemeSelect } from "./ThemeSelect";
import { UpdateCheckSetting } from "./UpdateCheckSetting";

const GIB = 1024 ** 3;
/** Shares of the free memory a run may use, from 20 % to 90 %. */
const MEMORY_FRACTIONS = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
const CACHE_CAPS = [1, 2, 5, 10, 20, 50].map((gib) => gib * GIB);
const LIMITS: readonly AutoRunLimit[] = ["low", "medium", "high", "unlimited"];
const CONTROL =
  "bg-surface text-foreground focus-visible:outline-focus rounded-md border px-2 tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50";
const VALIDATION_SCHEMES = [
  "kfold",
  "venetian",
  "contiguous",
  "loo",
  "repeated_kfold",
  "group_kfold",
  "monte_carlo",
] as const;
const SCHEME_FALLBACK: Record<(typeof VALIDATION_SCHEMES)[number], string> = {
  kfold: "k-fold CV",
  venetian: "Venetian blinds",
  contiguous: "Contiguous blocks",
  loo: "Leave-one-out",
  repeated_kfold: "Repeated k-fold",
  group_kfold: "Group k-fold",
  monte_carlo: "Monte Carlo",
};
const FIGURE_FORMATS = ["tiff", "pdf", "eps", "svg", "png"] as const;
const FIGURE_TEMPLATES = ["single", "one_and_half", "double"] as const;
const AUTOSAVE_LABEL: Record<Prefs["autosave_interval_s"], string> = {
  0: "After each change",
  30: "Every 30 seconds",
  60: "Every minute",
  300: "Every 5 minutes",
};

export function AutoRunToggle() {
  const { t } = useTranslation();
  const autoRun = useExecution((s) => s.autoRun);
  const setAutoRunEnabled = useExecution((s) => s.setAutoRunEnabled);
  return (
    <label className="text-muted-foreground flex flex-wrap items-center justify-between gap-2">
      {t("toolbar.auto_run")}
      <Switch checked={autoRun} onCheckedChange={setAutoRunEnabled} />
    </label>
  );
}

/** A pointer that only passes a "?" opens nothing; one that leaves it has this long to come back. */
const HELP_OPEN_MS = 400;
const HELP_CLOSE_MS = 150;

/**
 * The "?" beside a name. Its explanation floats over the dialog: after a rest of the pointer, at
 * once on keyboard focus. A click keeps it open, and a second one closes it.
 */
function HelpTip({ name, text }: { name: string; text: string }) {
  const { t } = useTranslation();
  const [hovered, setHovered] = useState(false);
  const [kept, setKept] = useState(false);
  const leaving = useRef<number | undefined>(undefined);
  const button = useRef<HTMLButtonElement>(null);
  const stay = () => {
    window.clearTimeout(leaving.current);
  };
  const close = () => {
    stay();
    setHovered(false);
    setKept(false);
  };
  useEffect(
    () => () => {
      window.clearTimeout(leaving.current);
    },
    [],
  );
  return (
    <Tooltip.Root
      open={hovered || kept}
      onOpenChange={(next) => {
        stay();
        if (next) setHovered(true);
        else {
          leaving.current = window.setTimeout(() => {
            setHovered(false);
          }, HELP_CLOSE_MS);
        }
      }}
    >
      <Tooltip.Trigger asChild>
        <button
          ref={button}
          type="button"
          aria-label={t("settings.all.help_about", { name })}
          onPointerEnter={stay}
          onBlur={() => {
            setKept(false);
          }}
          onClick={(event) => {
            event.preventDefault(); // or the tooltip closes itself on a click
            if (kept) close();
            else {
              stay();
              setKept(true);
            }
          }}
          // Drawn 24 px, 32 px to hit (UI_GUIDE.md §0 C1).
          className={cn(
            "text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-focus relative inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md after:absolute after:-inset-1 focus-visible:outline-2",
            kept && "bg-hover text-foreground",
          )}
        >
          <CircleHelp aria-hidden size={14} />
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          onPointerEnter={stay}
          onEscapeKeyDown={close}
          onPointerDownOutside={(event) => {
            if (!button.current?.contains(event.target as Node)) close();
          }}
          // One step above the dialog: `--z-tooltip` alone would put it behind the overlay.
          className="bg-surface text-foreground shadow-float z-[calc(var(--z-modal)+1)] max-w-72 rounded-lg border px-3 py-2 text-xs leading-relaxed break-words"
        >
          {text}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/**
 * One setting: its name, a "?" beside it when it is hard to guess, and the control. The "?" is not
 * inside the label: a press on the name must reach the control.
 */
function SettingRow({
  label,
  help,
  children,
}: {
  label: string;
  help?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-1">
        <label htmlFor={id} className="text-muted-foreground min-w-0">
          {label}
        </label>
        {help !== undefined && <HelpTip name={label} text={help} />}
      </div>
      {children(id)}
    </div>
  );
}

interface SelectProps<T extends string | number> {
  label: string;
  help?: string;
  value: T | undefined;
  options: readonly T[];
  text: (option: T) => string;
  onChange: (option: T) => void;
  disabled?: boolean;
}

function Select<T extends string | number>(props: SelectProps<T>) {
  const { label, help, value, options, text, onChange, disabled } = props;
  return (
    <SettingRow label={label} help={help}>
      {(id) => (
        <UiSelect
          id={id}
          value={value === undefined ? "" : String(value)}
          disabled={disabled}
          onChange={(event) => {
            const picked = options.find((o) => String(o) === event.target.value);
            if (picked !== undefined) onChange(picked);
          }}
          // Grows with its longest choice, so none is cut off at 200 % zoom.
          wrapperClassName="w-auto max-w-full min-w-[13rem]"
          className="min-h-8 tabular-nums"
        >
          {options.map((o) => (
            <option key={o} value={String(o)}>
              {text(o)}
            </option>
          ))}
        </UiSelect>
      )}
    </SettingRow>
  );
}

/** A list of the engine's choices; a kept value outside it is listed too. */
const including = (options: readonly number[], value: number | undefined): number[] =>
  value === undefined || options.includes(value)
    ? [...options]
    : [...options, value].sort((a, b) => a - b);

function Computing() {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: async (): Promise<EngineSettings> =>
      request(await getEngineConnection(), "get", "/api/v1/settings"),
  });
  const update = useMutation({
    mutationFn: async (patch: Partial<EngineSettings>): Promise<EngineSettings | undefined> => {
      const current = queries.getQueryData<EngineSettings>(["settings"]);
      if (current === undefined) return undefined;
      const c = await getEngineConnection();
      return request(c, "put", "/api/v1/settings", { body: { ...current, ...patch } });
    },
    onSuccess: (updated) => {
      // A `manual` cache update: appSettings.keepComputingSettings saves what changed.
      if (updated !== undefined) queries.setQueryData(["settings"], updated);
    },
  });
  const data = settings.data;
  const busy = data === undefined || update.isPending;
  const autoRun = useExecution((s) => s.autoRun);
  const error = update.error ?? settings.error;

  return (
    <>
      <AutoRunToggle />
      <Select
        label={t("settings.all.auto_run_limit")}
        help={t("settings.all.auto_run_limit_help")}
        value={data?.auto_run_limit}
        options={LIMITS}
        text={(v) => t(`settings.all.limit_${v}`)}
        disabled={busy || !autoRun}
        onChange={(auto_run_limit) => {
          update.mutate({ auto_run_limit });
        }}
      />
      <SettingRow label={t("jobs.cores_label")} help={t("settings.all.cores_help")}>
        {(id) => <CoresSelect id={id} />}
      </SettingRow>
      <Select
        label={t("settings.all.memory")}
        help={t("settings.all.memory_help")}
        value={data?.memory_budget_fraction}
        options={including(MEMORY_FRACTIONS, data?.memory_budget_fraction)}
        text={(fraction) => `${String(Math.round(fraction * 100))} %`}
        disabled={busy}
        onChange={(memory_budget_fraction) => {
          update.mutate({ memory_budget_fraction });
        }}
      />
      <SettingRow label={t("settings.all.seed")} help={t("settings.all.seed_help")}>
        {(id) => (
          <input
            id={id}
            // A new value from the engine replaces what is typed.
            key={data?.default_seed}
            type="text"
            inputMode="numeric"
            role="spinbutton"
            aria-valuemin={0}
            aria-valuenow={data?.default_seed}
            defaultValue={data?.default_seed}
            disabled={data === undefined}
            onFocus={(event) => {
              event.currentTarget.select();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              else if (event.key === "Escape") {
                event.currentTarget.value = String(data?.default_seed ?? "");
                event.currentTarget.blur();
              }
            }}
            onBlur={(event) => {
              const input = event.currentTarget;
              const raw = input.value.trim();
              const next = raw === "" ? Number.NaN : Number(raw);
              if (!Number.isSafeInteger(next) || next < 0) {
                input.value = String(data?.default_seed ?? "");
              } else if (next !== data?.default_seed) update.mutate({ default_seed: next });
            }}
            className={`${CONTROL} h-8 w-[13rem]`}
          />
        )}
      </SettingRow>
      <Select
        label={t("settings.all.cache_size")}
        help={t("settings.all.cache_help")}
        value={data?.cache_cap_bytes}
        options={including(CACHE_CAPS, data?.cache_cap_bytes)}
        text={sizeText}
        disabled={busy}
        onChange={(cache_cap_bytes) => {
          update.mutate({ cache_cap_bytes });
        }}
      />
      <ClearCache />
      {error !== null && (
        <p role="alert" className="text-state-error">
          {errorText(error, t)}
        </p>
      )}
    </>
  );
}

/** The switch of low memory mode. Hidden where there is no main process to keep it. */
function LowMemoryMode() {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const bridge = window.vibechem;
  const { data } = useQuery({
    queryKey: ["low-memory-mode"],
    enabled: bridge?.getLowMemoryMode !== undefined,
    queryFn: async () => (await bridge?.getLowMemoryMode?.()) ?? null,
  });
  const update = useMutation({
    mutationFn: async (enabled: boolean) => bridge?.setLowMemoryMode?.(enabled),
    onSuccess: (now) => {
      if (now !== undefined) queries.setQueryData(["low-memory-mode"], now);
    },
  });
  if (data == null) return null;
  return (
    <>
      <SettingRow
        label={t("settings.low_memory_mode.label", { defaultValue: "Low memory mode" })}
        help={t("settings.low_memory_mode.help", {
          defaultValue:
            "Turn off GPU acceleration to save roughly 75–100 MB of memory. Canvas panning may be less smooth. Restart VibeChem to apply.",
        })}
      >
        {(id) => (
          <Switch
            id={id}
            checked={data.enabled}
            disabled={update.isPending}
            onCheckedChange={(enabled) => {
              update.mutate(enabled);
            }}
          />
        )}
      </SettingRow>
      {data.enabled !== data.active && (
        <p role="status" className="text-muted-foreground">
          {t("settings.low_memory_mode.restart_note", {
            defaultValue: "Restart VibeChem to apply this change.",
          })}
        </p>
      )}
      {update.isError && (
        <p role="alert" className="text-state-error">
          {t("settings.update_not_saved")}
        </p>
      )}
    </>
  );
}

/** `120 MB` or `1.4 GB`: whole megabytes below a gigabyte, never "0 GB". */
const sizeText = (bytes: number): string =>
  bytes < GIB ? `${String(Math.ceil(bytes / 1024 ** 2))} MB` : `${formatGb(bytes)} GB`;

/** The disk space of the open project's kept results; nothing without a project. */
function ClearCache() {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const projectId = useProject((s) => s.project?.project_id);
  const path = { project_id: projectId ?? "" };
  const info = useQuery({
    queryKey: ["cache", projectId],
    enabled: projectId !== undefined,
    staleTime: 0,
    queryFn: async () =>
      request(await getEngineConnection(), "get", "/api/v1/projects/{project_id}/cache", { path }),
  });
  const clear = useMutation({
    mutationFn: async () =>
      request(await getEngineConnection(), "post", "/api/v1/projects/{project_id}/cache/clear", {
        path,
        body: { scope: "unused" },
      }),
    onSettled: () => queries.invalidateQueries({ queryKey: ["cache", projectId] }),
  });
  const error = clear.error ?? info.error;
  if (projectId === undefined || info.data?.size_bytes === 0) return null;
  const clearName = t("settings.all.cache_clear_unused", { defaultValue: "Clear unused cache" });
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted-foreground tabular-nums">
          {info.data !== undefined &&
            t("settings.all.cached_results", {
              size: sizeText(info.data.size_bytes),
              defaultValue: "Cached results: {{size}}",
            })}
        </span>
        <div className="flex items-center gap-1">
          <HelpTip
            name={clearName}
            text={t("settings.all.cache_clear_unused_help", {
              defaultValue:
                "Deletes saved outputs that no run has used since you opened this project, such as those of deleted or changed nodes. Datasets and saved pipelines are not touched.",
            })}
          />
          <Button
            disabled={clear.isPending}
            onClick={() => {
              clear.mutate();
            }}
          >
            {clearName}
          </Button>
        </div>
      </div>
      {error !== null && (
        <p role="alert" className="text-state-error">
          {errorText(error, t)}
        </p>
      )}
    </>
  );
}

/** The engine, Python and computer memory, read from the engine. */
function About() {
  const { t } = useTranslation();
  const system = useQuery({
    queryKey: ["system"],
    staleTime: Infinity,
    queryFn: async () => request(await getEngineConnection(), "get", "/api/v1/system"),
  });
  if (system.data === undefined) return null;
  const { engine_version, python_version, memory_total_bytes } = system.data;
  return (
    <p className="text-muted-foreground">
      {t("settings.all.versions", {
        engine: engine_version,
        python: python_version,
        memory: formatGb(memory_total_bytes),
        defaultValue: "Engine {{engine}} · Python {{python}} · {{memory}} GB memory",
      })}
    </p>
  );
}

/** The words of a settings text field: comma- or newline-separated, trimmed, case-insensitively unique. */
function parseWords(text: string): string[] {
  const words: string[] = [];
  const seen = new Set<string>();
  for (const part of text.split(/[,\n]/)) {
    const word = part.trim();
    const key = word.toLowerCase();
    if (word === "" || seen.has(key)) continue;
    seen.add(key);
    words.push(word);
  }
  return words;
}

/**
 * An optional whole number: genuinely empty removes the value; invalid text such as `"5e"`
 * reverts cleanly to the previous saved value instead of deleting it. Uses `type="text"` with
 * `role="spinbutton"` so the browser never swallows invalid text into an empty string.
 */
function OptionalNumberInput({
  label,
  value,
  min,
  onChange,
}: {
  label: string;
  value: number | undefined;
  min: number;
  onChange: (value: number | undefined) => void;
}) {
  const [draft, setDraft] = useState<{ text: string; over: number | undefined } | null>(null);
  const shown =
    draft !== null && Object.is(draft.over, value)
      ? draft.text
      : value === undefined
        ? ""
        : String(value);

  const commit = () => {
    if (draft === null || !Object.is(draft.over, value)) return;
    const raw = draft.text.trim();
    setDraft(null);
    if (raw === "") {
      if (value !== undefined) onChange(undefined);
      return;
    }
    const next = Number(raw);
    if (!Number.isSafeInteger(next) || next < min) {
      // Bounce back cleanly to the previous saved value without deleting it.
      return;
    }
    if (next !== value) onChange(next);
  };

  return (
    <label className="text-muted-foreground flex flex-wrap items-center justify-between gap-2">
      {label}
      <input
        type="text"
        inputMode="numeric"
        role="spinbutton"
        aria-valuemin={min}
        aria-valuenow={value}
        value={shown}
        onFocus={(event) => {
          event.currentTarget.select();
        }}
        onChange={(event) => {
          setDraft({ text: event.target.value, over: value });
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
            event.currentTarget.blur();
          } else if (event.key === "Escape" && draft !== null) {
            event.preventDefault();
            setDraft(null);
          }
        }}
        onBlur={commit}
        className={`${CONTROL} h-8 w-[13rem]`}
      />
    </label>
  );
}

/** The active profile's import words for missing cells; stored in `importSetups.missingValueWords`. */
function MissingValueWords({ settings }: { settings: ProfileSettings }) {
  const { t } = useTranslation();
  const importSetups = settings.importSetups ?? {
    columnPresets: {},
    missingValueWords: [],
    decimal: null,
  };
  const words = importSetups.missingValueWords ?? [];
  const saved = words.join("\n");
  const commit = (input: HTMLInputElement) => {
    const next = parseWords(input.value);
    input.value = next.join(", ");
    const same = next.length === words.length && next.every((word, index) => word === words[index]);
    if (!same) patchActiveProfile({ importSetups: { ...importSetups, missingValueWords: next } });
  };
  return (
    <>
      <label className="text-muted-foreground flex flex-wrap items-center justify-between gap-2">
        {t("settings.all.missing_value_words", { defaultValue: "Missing value words" })}
        <input
          key={saved}
          type="text"
          defaultValue={words.join(", ")}
          onBlur={(event) => {
            commit(event.currentTarget);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          className={`${CONTROL} h-8 w-[13rem] text-left`}
        />
      </label>
      <p className="text-muted-foreground text-xs">
        {t("settings.all.missing_value_words_help", {
          defaultValue:
            "Words that mean an empty cell when reading data files, separated by commas.",
        })}
      </p>
    </>
  );
}

/** The defaults of the active profile: import rules, validation, figures and reports. */
function ProfileDefaultsForm({ settings }: { settings: ProfileSettings }) {
  const { t } = useTranslation();
  const validation = settings.validation ?? {};
  const figureStyle = settings.figureStyle ?? {};
  const reports = settings.reports ?? { choices: {}, templates: [] };
  const savedReportType = reports.choices["type"];
  const reportTypeValue = typeof savedReportType === "string" ? savedReportType : "";
  const defaultText = t("settings.all.app_default", { defaultValue: "App default" });
  const desktopOnly = t("settings.all.only_desktop", {
    defaultValue: "Only available in the desktop app.",
  });
  const updateValidation = (patch: ProfileSettings["validation"]) => {
    const scheme = "scheme" in patch ? patch.scheme : validation.scheme;
    const folds = "folds" in patch ? patch.folds : validation.folds;
    const seed = "seed" in patch ? patch.seed : validation.seed;
    patchActiveProfile({
      validation: {
        ...(scheme === undefined ? {} : { scheme }),
        ...(folds === undefined ? {} : { folds }),
        ...(seed === undefined ? {} : { seed }),
      },
    });
  };
  const updateFigure = (patch: ProfileSettings["figureStyle"]) => {
    const journalSize = "journalSize" in patch ? patch.journalSize : figureStyle.journalSize;
    const font = "font" in patch ? patch.font : figureStyle.font;
    const palette = "palette" in patch ? patch.palette : figureStyle.palette;
    const dpi = "dpi" in patch ? patch.dpi : figureStyle.dpi;
    const fileType = "fileType" in patch ? patch.fileType : figureStyle.fileType;
    patchActiveProfile({
      figureStyle: {
        ...(journalSize === undefined ? {} : { journalSize }),
        ...(font === undefined ? {} : { font }),
        ...(palette === undefined ? {} : { palette }),
        ...(dpi === undefined ? {} : { dpi }),
        ...(fileType === undefined ? {} : { fileType }),
      },
    });
  };
  const updateReportType = (type: string) => {
    const choices = { ...reports.choices };
    if (type === "") delete choices["type"];
    else choices["type"] = type;
    patchActiveProfile({ reports: { ...reports, choices } });
  };
  const pickDefaultFolder = async () => {
    try {
      const picked = await window.vibechem?.pickFolder(
        t("settings.all.default_folder_pick", { defaultValue: "Choose default folder" }),
      );
      if (picked != null) patchActiveProfile({ defaultFolder: picked });
    } catch (error) {
      console.error("[settings] default folder not chosen", error);
    }
  };

  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <h4 className="text-sm font-semibold">
        {t("settings.all.profile_defaults", { defaultValue: "Profile defaults" })}
      </h4>
      <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2">
        <span>{t("settings.all.default_folder", { defaultValue: "Default folder" })}</span>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          <span className="max-w-48 truncate" title={settings.defaultFolder ?? undefined}>
            {settings.defaultFolder ?? t("settings.all.not_set", { defaultValue: "Not set" })}
          </span>
          <Button
            aria-label={t("settings.all.default_folder_choose", {
              defaultValue: "Choose default folder",
            })}
            disabled={window.vibechem?.pickFolder === undefined}
            title={window.vibechem?.pickFolder === undefined ? desktopOnly : undefined}
            onClick={() => {
              void pickDefaultFolder();
            }}
          >
            {t("settings.all.choose", { defaultValue: "Choose…" })}
          </Button>
          {settings.defaultFolder !== null && (
            <Button
              aria-label={t("settings.all.default_folder_clear", {
                defaultValue: "Clear default folder",
              })}
              onClick={() => {
                patchActiveProfile({ defaultFolder: null });
              }}
            >
              {t("settings.all.clear", { defaultValue: "Clear" })}
            </Button>
          )}
        </div>
      </div>
      <MissingValueWords settings={settings} />
      <Select<string>
        label={t("settings.all.validation_scheme", { defaultValue: "Default validation" })}
        value={validation.scheme ?? ""}
        options={["", ...VALIDATION_SCHEMES]}
        text={(value) =>
          value === ""
            ? defaultText
            : t(`panel.validation.kind.${value}`, {
                defaultValue: SCHEME_FALLBACK[value as keyof typeof SCHEME_FALLBACK] ?? value,
              })
        }
        onChange={(value) => {
          const next = { ...validation };
          if (value === "") delete next.scheme;
          else next.scheme = value;
          patchActiveProfile({ validation: next });
        }}
      />
      <OptionalNumberInput
        label={t("settings.all.validation_folds", { defaultValue: "Default folds" })}
        value={validation.folds}
        min={2}
        onChange={(folds) => {
          updateValidation({ folds });
        }}
      />
      <OptionalNumberInput
        label={t("settings.all.validation_seed", { defaultValue: "Default seed" })}
        value={validation.seed}
        min={0}
        onChange={(seed) => {
          updateValidation({ seed });
        }}
      />
      <Select<string>
        label={t("settings.all.figure_journal", { defaultValue: "Default figure size" })}
        value={figureStyle.journalSize ?? ""}
        options={["", ...FIGURE_TEMPLATES, ...Object.keys(JOURNAL_PRESETS)]}
        text={(value) => {
          if (value === "") return defaultText;
          if (value === "single") {
            return t("plots.figure.size.one", { defaultValue: "Single column" });
          }
          if (value === "one_and_half") {
            return t("plots.figure.size.middle", { defaultValue: "1.5 columns" });
          }
          if (value === "double")
            return t("plots.figure.size.two", { defaultValue: "Two columns" });
          return JOURNAL_PRESETS[value]?.label ?? value;
        }}
        onChange={(value) => {
          updateFigure({ journalSize: value === "" ? undefined : value });
        }}
      />
      <OptionalNumberInput
        label={t("settings.all.figure_dpi", {
          defaultValue: "Default figure resolution (DPI)",
        })}
        value={figureStyle.dpi}
        min={1}
        onChange={(dpi) => {
          updateFigure({ dpi });
        }}
      />
      <Select<string>
        label={t("settings.all.figure_file_type", { defaultValue: "Default figure file type" })}
        value={figureStyle.fileType ?? ""}
        options={["", ...FIGURE_FORMATS]}
        text={(value) => (value === "" ? defaultText : value.toUpperCase())}
        onChange={(value) => {
          updateFigure({ fileType: value === "" ? undefined : value });
        }}
      />
      <Select<string>
        label={t("settings.all.report_type", { defaultValue: "Default report file type" })}
        value={reportTypeValue}
        options={["", ...REPORT_TYPES]}
        text={(value) =>
          value === ""
            ? defaultText
            : t(`report_export.type_${value}`, { defaultValue: value.toUpperCase() })
        }
        onChange={updateReportType}
      />
    </div>
  );
}

function ProfileDefaults() {
  const { t } = useTranslation();
  const settings = useActiveProfileSettings();
  if (settings === null) {
    return (
      <p className="text-muted-foreground">
        {t("settings.all.profile_defaults_hint", {
          defaultValue: "Switch to or create a profile to set its defaults.",
        })}
      </p>
    );
  }
  return <ProfileDefaultsForm settings={settings} />;
}

/** Opens the engine log folder through the desktop bridge; says why when that is absent. */
function OpenLogsButton() {
  const { t } = useTranslation();
  const available = canOpenLogsFolder();
  const reason = t("settings.all.open_logs_unavailable", {
    defaultValue: "Logs are not available in this build.",
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        disabled={!available}
        title={available ? undefined : reason}
        onClick={() => {
          void openLogsFolder().then(
            (opened) => {
              if (!opened) toast.error(reason);
            },
            (error: unknown) => {
              console.error("[settings] logs folder not opened", error);
              toast.error(
                t("settings.all.open_logs_failed", {
                  defaultValue: "Could not open the logs folder.",
                }),
              );
            },
          );
        }}
      >
        {t("settings.all.open_logs", { defaultValue: "Open logs" })}
      </Button>
      {!available && <span className="text-muted-foreground text-xs">{reason}</span>}
    </div>
  );
}

/** Resets the app-owned settings after a confirmation, with an Undo that puts them all back. */
function ResetSettings() {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <Button
        className="self-start"
        onClick={() => {
          setConfirming(true);
        }}
      >
        {t("settings.all.reset", { defaultValue: "Reset settings…" })}
      </Button>
    );
  }
  return (
    <div
      role="group"
      aria-label={t("settings.all.reset", { defaultValue: "Reset settings…" })}
      className="flex flex-col gap-2 rounded-md border p-2"
    >
      <p className="text-muted-foreground">
        {t("settings.all.reset_confirm", {
          defaultValue:
            "Reset appearance, numbers, language, theme, hints and autosave to their defaults?",
        })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          className="text-state-error"
          onClick={() => {
            const before = resetAppSettings();
            setConfirming(false);
            toast.success(
              t("settings.all.reset_done", { defaultValue: "Settings reset to defaults." }),
              {
                action: {
                  label: t("settings.all.reset_undo", { defaultValue: "Undo" }),
                  onClick: () => {
                    restoreAppSettings(before);
                  },
                },
              },
            );
          }}
        >
          {t("settings.all.reset_button", { defaultValue: "Reset" })}
        </Button>
        <Button
          onClick={() => {
            setConfirming(false);
          }}
        >
          {t("settings.all.cancel", { defaultValue: "Cancel" })}
        </Button>
      </div>
    </div>
  );
}

/** What the numbers of a result look like with these settings. */
const SAMPLE = 12.3456789;
const SIG_FIGS: readonly Prefs["sig_figs"][] = [2, 3, 4, 5, 6];

const CATEGORIES = [
  { id: "appearance", Icon: Palette },
  { id: "numbers", Icon: Hash },
  { id: "computing", Icon: Cpu },
  { id: "profile", Icon: User },
  { id: "updates", Icon: RefreshCw },
  { id: "advanced", Icon: Wrench },
] as const;
type Category = (typeof CATEGORIES)[number]["id"];

/** The settings of one category. */
function CategorySettings({ category }: { category: Category }) {
  const { t } = useTranslation();
  const prefs = useAppPrefs();
  const example = SAMPLE.toPrecision(prefs.sig_figs);
  const choice = <K extends "font_size" | "density" | "decimal_sign">(name: K, texts: string) => (
    <Select<Prefs[K]>
      label={t(`settings.all.${name}`)}
      value={prefs[name]}
      options={PREF_OPTIONS[name] as unknown as readonly Prefs[K][]}
      text={(v) => t(`settings.all.${texts}_${v}`)}
      onChange={(v) => {
        setPref(name, v);
      }}
    />
  );

  switch (category) {
    case "appearance":
      return (
        <>
          <LanguageSelect />
          <ThemeSelect />
          {choice("font_size", "font")}
          {choice("density", "density")}
          <ShowHintsAgain />
        </>
      );
    case "numbers":
      return (
        <>
          {choice("decimal_sign", "decimal")}
          <SettingRow label={t("settings.all.sig_figs")}>
            {(id) => (
              <div className="flex items-center gap-2">
                <span
                  data-testid="sig-figs-example"
                  className="text-muted-foreground font-mono tabular-nums"
                >
                  {prefs.decimal_sign === "comma" ? example.replace(".", ",") : example}
                </span>
                <UiSelect
                  id={id}
                  value={String(prefs.sig_figs)}
                  onChange={(event) => {
                    setPref("sig_figs", Number(event.target.value) as Prefs["sig_figs"]);
                  }}
                  wrapperClassName="w-16"
                  className="min-h-8 tabular-nums"
                >
                  {/* A kept value outside the list is listed too. */}
                  {including(SIG_FIGS, prefs.sig_figs).map((digits) => (
                    <option key={digits} value={digits}>
                      {digits}
                    </option>
                  ))}
                </UiSelect>
              </div>
            )}
          </SettingRow>
        </>
      );
    case "computing":
      return (
        <>
          <Computing />
          <LowMemoryMode />
          <Select<Prefs["autosave_interval_s"]>
            label={t("settings.all.autosave_interval", { defaultValue: "Autosave" })}
            value={prefs.autosave_interval_s}
            options={PREF_OPTIONS.autosave_interval_s}
            text={(value) =>
              t(`settings.all.autosave_${String(value)}`, {
                defaultValue: AUTOSAVE_LABEL[value],
              })
            }
            onChange={(value) => {
              setPref("autosave_interval_s", value);
            }}
          />
        </>
      );
    case "profile":
      return (
        <>
          <ProfileSettingsSection />
          <ProfileDefaults />
        </>
      );
    case "updates":
      return (
        <>
          <UpdateCheckSetting />
          <p className="text-muted-foreground">{t("settings.all.privacy_note")}</p>
        </>
      );
    case "advanced":
      return (
        <>
          <About />
          <OpenLogsButton />
          <ResetSettings />
        </>
      );
  }
}

/** The categories, and the settings of the chosen one beside them (below them when narrow). */
function Panes({ start, paneRef }: { start: Category; paneRef: Ref<HTMLElement> }) {
  const { t } = useTranslation();
  const [category, setCategory] = useState(start);
  const headingId = useId();
  return (
    <div className="border-border grid h-[min(450px,72vh)] min-h-0 grid-cols-[172px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] border-t max-[600px]:grid-cols-[minmax(0,1fr)] max-[600px]:grid-rows-[auto_minmax(0,1fr)]">
      <nav
        aria-label={t("settings.all.categories", { defaultValue: "Settings categories" })}
        className="bg-surface-2 border-border flex flex-col gap-0.5 overflow-y-auto border-r p-2 max-[600px]:flex-row max-[600px]:flex-wrap max-[600px]:overflow-y-visible max-[600px]:border-r-0 max-[600px]:border-b"
      >
        {CATEGORIES.map(({ id, Icon }) => (
          <button
            key={id}
            type="button"
            aria-current={id === category ? "page" : undefined}
            onClick={() => {
              setCategory(id);
            }}
            className={cn(
              "focus-visible:outline-focus flex min-h-[34px] shrink-0 cursor-pointer items-center gap-2 rounded px-2.5 text-left text-sm focus-visible:outline-2 max-[600px]:whitespace-nowrap",
              id === category
                ? "bg-selected text-foreground font-semibold"
                : "text-muted-foreground hover:bg-hover hover:text-foreground",
            )}
          >
            <Icon aria-hidden size={16} className="shrink-0" />
            {id === "updates"
              ? t("settings.all.updates_nav", { defaultValue: "Updates" })
              : t(`settings.all.${id}`)}
          </button>
        ))}
      </nav>
      <section
        key={category} // a new category starts at its top
        ref={paneRef}
        aria-labelledby={headingId}
        className="flex flex-col gap-2 overflow-y-auto scroll-smooth p-4 motion-reduce:scroll-auto"
      >
        <h3 id={headingId} className="text-sm font-semibold">
          {t(`settings.all.${category}`)}
        </h3>
        <CategorySettings category={category} />
      </section>
    </div>
  );
}

export function AllSettingsDialog({
  open,
  onClose,
  returnFocus,
}: {
  open: boolean;
  onClose: () => void;
  /** Where the focus goes when what had it before the dialog is gone. */
  returnFocus: () => void;
}) {
  const { t } = useTranslation();
  const opener = useRef<Element | null>(null);
  const pane = useRef<HTMLElement>(null);
  const start = useAllSettings((s) => (s.open === "profile" ? "profile" : "appearance"));
  const title = t("settings.all.title");
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Tooltip.Provider delayDuration={HELP_OPEN_MS} skipDelayDuration={HELP_CLOSE_MS}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-(--z-modal) grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center bg-black/40 p-4 transition-opacity duration-200 ease-(--ease-out) motion-reduce:transition-none starting:opacity-0">
            <Dialog.Content
              aria-modal="true"
              aria-describedby={undefined}
              // File → Switch profile opens the dialog at its profile list.
              onOpenAutoFocus={(event) => {
                opener.current = document.activeElement; // the dialog has not taken it yet
                const list = pane.current?.querySelector<HTMLElement>("select, input");
                if (useAllSettings.getState().open !== "profile" || !list) return;
                event.preventDefault();
                list.focus();
              }}
              onKeyDown={(event) => {
                event.stopPropagation(); // no canvas shortcut from inside the dialog
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault(); // there is no Dialog.Trigger to go back to
                const before = opener.current;
                if (
                  before instanceof HTMLElement &&
                  before !== document.body &&
                  before.isConnected
                ) {
                  before.focus({ preventScroll: true });
                }
                if (document.activeElement !== before || before === document.body) returnFocus();
              }}
              className="bg-surface text-foreground shadow-float flex max-h-full w-[min(660px,calc(100vw-2rem))] max-w-full origin-center flex-col overflow-hidden rounded-lg border text-xs transition-[opacity,scale] duration-200 ease-(--ease-out) outline-none motion-reduce:transition-none starting:scale-[0.96] starting:opacity-0"
            >
              <div className="flex shrink-0 items-center justify-between gap-2 py-2 pr-2 pl-4">
                <Dialog.Title className="text-sm font-semibold">{title}</Dialog.Title>
                <Dialog.Close
                  aria-label={t("settings.all.close")}
                  className="text-muted-foreground hover:text-foreground hover:bg-hover focus-visible:outline-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2"
                >
                  <X aria-hidden size={16} />
                </Dialog.Close>
              </div>
              {/* File → Switch profile, asked for while the dialog is open, goes to Profile too. */}
              <Panes key={start} start={start} paneRef={pane} />
            </Dialog.Content>
          </Dialog.Overlay>
        </Dialog.Portal>
      </Tooltip.Provider>
    </Dialog.Root>
  );
}
