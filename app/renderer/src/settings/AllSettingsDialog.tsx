// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/AllSettingsDialog.tsx — "All settings" (plan_phase7.md §3.2): every
// setting in eleven sections of one modal dialog. Settings that are hard to guess have a round "?"
// with a tooltip; like every explanatory tooltip it goes when student tips are off (UI_GUIDE.md §7).
import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { type ReactNode, type Ref, useId, useRef } from "react";
import { useTranslation } from "react-i18next";

import { getEngineConnection, request } from "@/api/client";
import { errorText } from "@/api/errorText";
import { ProfileSettingsSection, ShowHintsAgain } from "@/hints/ProfileSettingsSection";
import { formatGb } from "@/jobs/format";
import { CoresControl } from "@/jobs/JobsPanel";
import { type CommandId, commandLabel, dispatchCommand } from "@/state/commands";
import { useExecution } from "@/state/execution";
import { useProject } from "@/state/project";
import { Button } from "@/ui/Button";
import { Switch } from "@/ui/Switch";

import {
  type AutoRunLimit,
  type EngineSettings,
  PREF_OPTIONS,
  type Prefs,
  setPref,
  useAllSettings,
  useAppPrefs,
  useShowTips,
} from "./appSettings";
import { LanguageSelect, TranslationFile } from "./LanguageSelect";
import { ThemeSelect } from "./ThemeSelect";
import { TipsToggle } from "./TipsToggle";
import { UpdateCheckSetting } from "./UpdateCheckSetting";

const GIB = 1024 ** 3;
const MEMORY_FRACTIONS = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
const CACHE_CAPS = [1, 2, 5, 10, 20, 50].map((gib) => gib * GIB);
const LIMITS: readonly AutoRunLimit[] = ["low", "medium", "high", "unlimited"];
const CONTROL =
  "bg-surface text-foreground focus-visible:outline-focus rounded-md border px-2 tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

export function AutoRunToggle() {
  const { t } = useTranslation();
  const autoRun = useExecution((s) => s.autoRun);
  const setAutoRunEnabled = useExecution((s) => s.setAutoRunEnabled);
  return (
    <label className="text-muted-foreground flex items-center justify-between gap-2">
      {t("toolbar.auto_run", { defaultValue: "Auto-run" })}
      <Switch checked={autoRun} onCheckedChange={setAutoRunEnabled} />
    </label>
  );
}

/** The round "?" after a setting: its explanation on hover and keyboard focus. */
function Help({ name, text }: { name: string; text: string }) {
  const { t } = useTranslation();
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          aria-label={t("settings.all.help_about", { name, defaultValue: "About {{name}}" })}
          className="focus-visible:outline-focus group inline-flex size-8 shrink-0 cursor-help items-center justify-center rounded-full focus-visible:outline-2"
        >
          <span
            aria-hidden
            className="group-hover:text-foreground inline-flex size-5 items-center justify-center rounded-full border"
          >
            ?
          </span>
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={4}
          collisionPadding={8}
          className="bg-surface text-foreground shadow-float z-(--z-modal) max-w-72 rounded-md border p-2 text-xs"
        >
          {text}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** One line: the control, then its "?" or the same empty room, so the controls line up. */
function Row({ help, children }: { help?: { name: string; text: string }; children: ReactNode }) {
  const tips = useShowTips((s) => s.showStudentTips);
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">{children}</div>
      {/* The empty room is as wide as the "?", also where compact density tightens spacing. */}
      {help !== undefined && tips ? <Help {...help} /> : <span className="w-[2rem] shrink-0" />}
    </div>
  );
}

interface SelectProps<T extends string | number> {
  label: string;
  value: T | undefined;
  options: readonly T[];
  text: (option: T) => string;
  onChange: (option: T) => void;
  disabled?: boolean;
}

function Select<T extends string | number>(props: SelectProps<T>) {
  const { label, value, options, text, onChange, disabled } = props;
  return (
    <label className="text-muted-foreground flex items-center justify-between gap-2">
      {label}
      <select
        value={value === undefined ? "" : String(value)}
        disabled={disabled}
        onChange={(event) => {
          const picked = options.find((o) => String(o) === event.target.value);
          if (picked !== undefined) onChange(picked);
        }}
        // Grows with its longest choice, so none is cut off at 200 % zoom.
        className={`${CONTROL} min-h-8 w-auto min-w-[9rem] cursor-pointer`}
      >
        {options.map((o) => (
          <option key={o} value={String(o)}>
            {text(o)}
          </option>
        ))}
      </select>
    </label>
  );
}

function Section({
  title,
  children,
  ref,
}: {
  title: string;
  children: ReactNode;
  ref?: Ref<HTMLElement>;
}) {
  const id = useId();
  return (
    <section ref={ref} aria-labelledby={id} className="flex flex-col gap-2 border-t pt-3">
      <h3 id={id} className="text-[13px] font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground">{children}</p>;
}

/** A preference that is kept already but that nothing in the app reads yet. */
function Later({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div>
      {children}
      <Note>
        {t("settings.all.not_applied", {
          defaultValue: "Saved now; it does not change the app yet.",
        })}
      </Note>
    </div>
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
  const error = update.error ?? settings.error;

  const memory = t("settings.all.memory", { defaultValue: "Memory limit" });
  const limit = t("settings.all.auto_run_limit", { defaultValue: "Auto-run limit" });
  const seed = t("settings.all.seed", { defaultValue: "Random seed" });
  const cache = t("settings.all.cache_size", { defaultValue: "Cache size" });
  const limitText: Record<AutoRunLimit, string> = {
    low: t("settings.all.limit_low", { defaultValue: "Low" }),
    medium: t("settings.all.limit_medium", { defaultValue: "Medium" }),
    high: t("settings.all.limit_high", { defaultValue: "High" }),
    unlimited: t("settings.all.limit_unlimited", { defaultValue: "Unlimited" }),
  };

  return (
    <>
      <Row
        help={{
          name: t("jobs.cores_label"),
          text: t("settings.all.cores_help", {
            defaultValue:
              "How many processor cores a run uses at the same time. More cores can be faster but leave less for other programs.",
          }),
        }}
      >
        <CoresControl />
      </Row>
      <Row
        help={{
          name: memory,
          text: t("settings.all.memory_help", {
            defaultValue: "The share of the free memory that a run may use.",
          }),
        }}
      >
        <Select
          label={memory}
          value={data?.memory_budget_fraction}
          options={including(MEMORY_FRACTIONS, data?.memory_budget_fraction)}
          text={(f) => `${String(Math.round(f * 100))} %`}
          disabled={busy}
          onChange={(memory_budget_fraction) => {
            update.mutate({ memory_budget_fraction });
          }}
        />
      </Row>
      <Row
        help={{
          name: limit,
          text: t("settings.all.auto_run_limit_help", {
            defaultValue:
              "A block with more work than this waits for Run. Low suits small computers; Unlimited still waits when memory is short.",
          }),
        }}
      >
        <Select
          label={limit}
          value={data?.auto_run_limit}
          options={LIMITS}
          text={(v) => limitText[v]}
          disabled={busy}
          onChange={(auto_run_limit) => {
            update.mutate({ auto_run_limit });
          }}
        />
      </Row>
      <Row
        help={{
          name: seed,
          text: t("settings.all.seed_help", {
            defaultValue:
              "The start number of every random choice. The same seed gives the same results again.",
          }),
        }}
      >
        <label className="text-muted-foreground flex items-center justify-between gap-2">
          {seed}
          <input
            // A new value from the engine replaces what is typed.
            key={data?.default_seed}
            type="number"
            min={0}
            step={1}
            defaultValue={data?.default_seed}
            disabled={data === undefined}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
            onBlur={(event) => {
              const input = event.currentTarget;
              const next = input.value === "" ? Number.NaN : Number(input.value);
              if (!Number.isSafeInteger(next) || next < 0) {
                input.value = String(data?.default_seed ?? "");
              } else if (next !== data?.default_seed) update.mutate({ default_seed: next });
            }}
            className={`${CONTROL} h-8 w-36`}
          />
        </label>
      </Row>
      <Row
        help={{
          name: cache,
          text: t("settings.all.cache_help", {
            defaultValue:
              "Disk space in a project for results that are kept, so that unchanged blocks do not run again.",
          }),
        }}
      >
        <Select
          label={cache}
          value={data?.cache_cap_bytes}
          options={including(CACHE_CAPS, data?.cache_cap_bytes)}
          text={(bytes) => `${formatGb(bytes)} GB`}
          disabled={busy}
          onChange={(cache_cap_bytes) => {
            update.mutate({ cache_cap_bytes });
          }}
        />
      </Row>
      <ClearCache />
      {error !== null && (
        <p role="alert" className="text-state-error">
          {errorText(error, t)}
        </p>
      )}
    </>
  );
}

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
  return (
    <Row>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted-foreground tabular-nums">
          {projectId === undefined
            ? t("settings.all.cache_no_project", {
                defaultValue: "Open a project to clear its cache.",
              })
            : info.data !== undefined &&
              t("settings.all.cache_used", {
                size: formatGb(info.data.size_bytes),
                defaultValue: "This project's cache: {{size}} GB",
              })}
        </span>
        <Button
          disabled={projectId === undefined || clear.isPending}
          onClick={() => {
            clear.mutate();
          }}
        >
          {t("settings.all.cache_clear", { defaultValue: "Clear unused cache" })}
        </Button>
      </div>
      {error !== null && (
        <p role="alert" className="text-state-error">
          {errorText(error, t)}
        </p>
      )}
    </Row>
  );
}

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
    <Note>
      {t("settings.all.versions", {
        engine: engine_version,
        python: python_version,
        memory: formatGb(memory_total_bytes),
        defaultValue: "Engine {{engine}} · Python {{python}} · {{memory}} GB memory",
      })}
    </Note>
  );
}

function Sections({
  run,
  profileRef,
}: {
  run: (command: CommandId) => void;
  profileRef: Ref<HTMLElement>;
}) {
  const { t } = useTranslation();
  const prefs = useAppPrefs();

  const densityText: Record<Prefs["density"], string> = {
    comfortable: t("settings.all.density_comfortable", { defaultValue: "Comfortable" }),
    compact: t("settings.all.density_compact", { defaultValue: "Compact" }),
  };
  const sizeText: Record<Prefs["font_size"], string> = {
    small: t("settings.all.font_small", { defaultValue: "Small" }),
    medium: t("settings.all.font_medium", { defaultValue: "Medium" }),
    large: t("settings.all.font_large", { defaultValue: "Large" }),
  };
  const motionText: Record<Prefs["motion"], string> = {
    system: t("settings.all.motion_system", { defaultValue: "As the computer" }),
    reduced: t("settings.all.motion_reduced", { defaultValue: "Reduced" }),
  };
  const decimalText: Record<Prefs["decimal_sign"], string> = {
    point: t("settings.all.decimal_point", { defaultValue: "Point (1.5)" }),
    comma: t("settings.all.decimal_comma", { defaultValue: "Comma (1,5)" }),
  };
  const figures = t("settings.all.sig_figs", { defaultValue: "Significant figures" });

  return (
    <>
      <Section title={t("settings.all.general", { defaultValue: "General" })}>
        <Row>
          <AutoRunToggle />
        </Row>
        <Row>
          <TipsToggle />
        </Row>
        <Row>
          <ShowHintsAgain />
        </Row>
      </Section>
      <Section ref={profileRef} title={t("settings.all.profile", { defaultValue: "Profile" })}>
        <ProfileSettingsSection />
      </Section>
      <Section title={t("settings.all.appearance", { defaultValue: "Appearance" })}>
        <Row>
          <ThemeSelect />
        </Row>
        <Row>
          <Select
            label={t("settings.all.font_size", { defaultValue: "Text size" })}
            value={prefs.font_size}
            options={PREF_OPTIONS.font_size}
            text={(v) => sizeText[v]}
            onChange={(v) => {
              setPref("font_size", v);
            }}
          />
        </Row>
        <Row>
          <Select
            label={t("settings.all.density", { defaultValue: "Density" })}
            value={prefs.density}
            options={PREF_OPTIONS.density}
            text={(v) => densityText[v]}
            onChange={(v) => {
              setPref("density", v);
            }}
          />
        </Row>
        <Row>
          <Select
            label={t("settings.all.motion", { defaultValue: "Motion" })}
            value={prefs.motion}
            options={PREF_OPTIONS.motion}
            text={(v) => motionText[v]}
            onChange={(v) => {
              setPref("motion", v);
            }}
          />
        </Row>
      </Section>
      <Section title={t("settings.all.language", { defaultValue: "Language & numbers" })}>
        <Row>
          <LanguageSelect />
        </Row>
        <Row>
          <TranslationFile />
        </Row>
        <Row>
          <Select
            label={t("settings.all.decimal_sign", { defaultValue: "Decimal sign" })}
            value={prefs.decimal_sign}
            options={PREF_OPTIONS.decimal_sign}
            text={(v) => decimalText[v]}
            onChange={(v) => {
              setPref("decimal_sign", v);
            }}
          />
        </Row>
        <Row
          help={{
            name: figures,
            text: t("settings.all.sig_figs_help", {
              defaultValue:
                "How many digits a number shows, counted from the first one that is not zero.",
            }),
          }}
        >
          <Select
            label={figures}
            value={prefs.sig_figs}
            options={PREF_OPTIONS.sig_figs}
            text={String}
            onChange={(v) => {
              setPref("sig_figs", v);
            }}
          />
        </Row>
      </Section>
      <Section title={t("settings.all.computing", { defaultValue: "Computing" })}>
        <Computing />
      </Section>
      <Section title={t("settings.all.projects", { defaultValue: "Projects" })}>
        <Row>
          <Later>
            <Select
              label={t("settings.all.autosave", { defaultValue: "Autosave" })}
              value={prefs.autosave_interval_s}
              options={PREF_OPTIONS.autosave_interval_s}
              text={(seconds) =>
                seconds === 0
                  ? t("settings.all.autosave_change", { defaultValue: "After each change" })
                  : t("settings.all.autosave_seconds", {
                      seconds,
                      defaultValue: "Every {{seconds}} s",
                    })
              }
              onChange={(v) => {
                setPref("autosave_interval_s", v);
              }}
            />
          </Later>
        </Row>
        <Note>
          {t("settings.all.projects_note", {
            defaultValue:
              "A new project in a folder that already has files goes into a new folder inside it.",
          })}
        </Note>
      </Section>
      <Section title={t("settings.all.import", { defaultValue: "Import" })}>
        <Note>
          {t("settings.all.import_note", {
            defaultValue: "You choose how to read each file in the import window.",
          })}
        </Note>
      </Section>
      <Section title={t("settings.all.plots", { defaultValue: "Plots & figures" })}>
        <Note>
          {t("settings.all.plots_note", {
            defaultValue: "You choose the size and format of a figure when you export it.",
          })}
        </Note>
      </Section>
      <Section title={t("settings.all.help", { defaultValue: "Help" })}>
        <div className="flex flex-wrap gap-2">
          {(["help.docs", "help.shortcuts", "help.report_problem"] as const).map((id) => (
            <Button
              key={id}
              onClick={() => {
                run(id);
              }}
            >
              {commandLabel(id)}
            </Button>
          ))}
        </div>
      </Section>
      <Section title={t("settings.all.updates", { defaultValue: "Updates & privacy" })}>
        <Row>
          <UpdateCheckSetting />
        </Row>
        <Note>
          {t("settings.all.privacy_note", {
            defaultValue:
              "Your data stays on this computer. The app uses the network only to check for updates.",
          })}
        </Note>
      </Section>
      <Section title={t("settings.all.advanced", { defaultValue: "Advanced" })}>
        <About />
      </Section>
    </>
  );
}

export function AllSettingsDialog({
  open,
  onClose,
  returnFocus,
}: {
  open: boolean;
  onClose: () => void;
  returnFocus: () => void;
}) {
  const { t } = useTranslation();
  // A Help command runs once the dialog is gone, so that what it opens keeps the focus.
  const then = useRef<CommandId | null>(null);
  const profile = useRef<HTMLElement>(null);
  const title = t("settings.all.title", { defaultValue: "All settings" });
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
            // File → Switch profile opens the dialog at its profile list.
            onOpenAutoFocus={(event) => {
              const list = profile.current?.querySelector("select");
              if (useAllSettings.getState().open !== "profile" || !list) return;
              event.preventDefault();
              list.focus();
            }}
            onKeyDown={(event) => {
              event.stopPropagation(); // no canvas shortcut from inside the dialog
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault(); // there is no Dialog.Trigger to go back to
              const command = then.current;
              then.current = null;
              // The report dialog gives the focus back to where it was opened from.
              if (command === null || command === "help.report_problem") returnFocus();
              if (command !== null) dispatchCommand(command);
            }}
            className="bg-surface text-foreground shadow-float flex max-h-full w-full max-w-xl flex-col gap-3 rounded-lg border p-4 text-xs outline-none"
          >
            <div className="flex items-center justify-between gap-2">
              <Dialog.Title className="text-sm font-semibold">{title}</Dialog.Title>
              <Dialog.Close
                aria-label={t("settings.all.close", { defaultValue: "Close" })}
                className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2"
              >
                <X aria-hidden size={16} />
              </Dialog.Close>
            </div>
            <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-1">
              <Tooltip.Provider delayDuration={400}>
                <Sections
                  profileRef={profile}
                  run={(command) => {
                    then.current = command;
                    onClose();
                  }}
                />
              </Tooltip.Provider>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
