// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/AllSettingsDialog.tsx — "All settings" (plan_phase7.md §3.2): every
// setting in one modal dialog, grouped by what the user wants. Only what changes the app is here.
// Settings that are hard to guess have a round "?" with a tooltip, also while student tips are off:
// the user asks for this one.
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
} from "./appSettings";
import { LanguageSelect } from "./LanguageSelect";
import { ThemeSelect } from "./ThemeSelect";
import { TipsToggle } from "./TipsToggle";
import { UpdateCheckSetting } from "./UpdateCheckSetting";

const GIB = 1024 ** 3;
/** Shares of the free memory a run may use, from 20 % to 90 %. */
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
    <label className="text-muted-foreground flex flex-wrap items-center justify-between gap-2">
      {t("toolbar.auto_run")}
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
          aria-label={t("settings.all.help_about", { name })}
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
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1">{children}</div>
      {/* The empty room is as wide as the "?", also where compact density tightens spacing. */}
      {help !== undefined ? <Help {...help} /> : <span className="w-[2rem] shrink-0" />}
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
    <label className="text-muted-foreground flex flex-wrap items-center justify-between gap-2">
      {label}
      <select
        value={value === undefined ? "" : String(value)}
        disabled={disabled}
        onChange={(event) => {
          const picked = options.find((o) => String(o) === event.target.value);
          if (picked !== undefined) onChange(picked);
        }}
        // Grows with its longest choice, so none is cut off at 200 % zoom.
        className={`${CONTROL} min-h-8 w-auto min-w-[13rem] cursor-pointer`}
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
    <section
      ref={ref}
      aria-labelledby={id}
      className="flex flex-col gap-2 border-t pt-3 first:border-t-0 first:pt-0"
    >
      <h3 id={id} className="text-[13px] font-semibold">
        {title}
      </h3>
      {children}
    </section>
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

  const memory = t("settings.all.memory");
  const limit = t("settings.all.auto_run_limit");
  const seed = t("settings.all.seed");
  const cache = t("settings.all.cache_size");

  return (
    <>
      <Row>
        <AutoRunToggle />
      </Row>
      <Row
        help={{
          name: limit,
          text: t("settings.all.auto_run_limit_help"),
        }}
      >
        <Select
          label={limit}
          value={data?.auto_run_limit}
          options={LIMITS}
          text={(v) => t(`settings.all.limit_${v}`)}
          disabled={busy || !autoRun}
          onChange={(auto_run_limit) => {
            update.mutate({ auto_run_limit });
          }}
        />
      </Row>
      <Row
        help={{
          name: t("jobs.cores_label"),
          text: t("settings.all.cores_help"),
        }}
      >
        <CoresControl />
      </Row>
      <Row
        help={{
          name: memory,
          text: t("settings.all.memory_help"),
        }}
      >
        <Select
          label={memory}
          value={data?.memory_budget_fraction}
          options={including(MEMORY_FRACTIONS, data?.memory_budget_fraction)}
          text={(fraction) => `${String(Math.round(fraction * 100))} %`}
          disabled={busy}
          onChange={(memory_budget_fraction) => {
            update.mutate({ memory_budget_fraction });
          }}
        />
      </Row>
      <Row
        help={{
          name: seed,
          text: t("settings.all.seed_help"),
        }}
      >
        <label className="text-muted-foreground flex flex-wrap items-center justify-between gap-2">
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
            className={`${CONTROL} h-8 w-[13rem]`}
          />
        </label>
      </Row>
      <Row
        help={{
          name: cache,
          text: t("settings.all.cache_help"),
        }}
      >
        <Select
          label={cache}
          value={data?.cache_cap_bytes}
          options={including(CACHE_CAPS, data?.cache_cap_bytes)}
          text={sizeText}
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
  return (
    <Row>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted-foreground tabular-nums">
          {info.data !== undefined &&
            t("settings.all.cache_used", { size: sizeText(info.data.size_bytes) })}
        </span>
        <Button
          disabled={clear.isPending}
          onClick={() => {
            clear.mutate();
          }}
        >
          {t("settings.all.cache_clear")}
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

/** What the numbers of a result look like with these settings. */
const SAMPLE = 12.3456789;

function Sections({ profileRef }: { profileRef: Ref<HTMLElement> }) {
  const { t } = useTranslation();
  const prefs = useAppPrefs();
  const choice = <K extends "font_size" | "density" | "motion" | "decimal_sign">(
    name: K,
    texts: string,
  ) => (
    <Row>
      <Select<Prefs[K]>
        label={t(`settings.all.${name}`)}
        value={prefs[name]}
        options={PREF_OPTIONS[name] as unknown as readonly Prefs[K][]}
        text={(v) => t(`settings.all.${texts}_${v}`)}
        onChange={(v) => {
          setPref(name, v);
        }}
      />
    </Row>
  );

  return (
    <>
      <Section title={t("settings.all.appearance")}>
        <Row>
          <LanguageSelect />
        </Row>
        <Row>
          <ThemeSelect />
        </Row>
        {choice("font_size", "font")}
        {choice("density", "density")}
        {choice("motion", "motion")}
      </Section>
      <Section title={t("settings.all.numbers")}>
        {choice("decimal_sign", "decimal")}
        <Row>
          <Select
            label={t("settings.all.sig_figs")}
            value={prefs.sig_figs}
            options={PREF_OPTIONS.sig_figs}
            text={(digits) => {
              const shown = SAMPLE.toPrecision(digits);
              return prefs.decimal_sign === "comma" ? shown.replace(".", ",") : shown;
            }}
            onChange={(v) => {
              setPref("sig_figs", v);
            }}
          />
        </Row>
      </Section>
      <Section title={t("settings.all.help")}>
        <Row>
          <TipsToggle />
        </Row>
        <ShowHintsAgain />
      </Section>
      <Section title={t("settings.all.computing")}>
        <Computing />
      </Section>
      <Section ref={profileRef} title={t("settings.all.profile")}>
        <Row>
          <ProfileSettingsSection />
        </Row>
      </Section>
      <Section title={t("settings.all.updates")}>
        <Row>
          <UpdateCheckSetting />
        </Row>
        <p className="text-muted-foreground">{t("settings.all.privacy_note")}</p>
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
  /** Where the focus goes when what had it before the dialog is gone. */
  returnFocus: () => void;
}) {
  const { t } = useTranslation();
  const opener = useRef<Element | null>(null);
  const profile = useRef<HTMLElement>(null);
  const title = t("settings.all.title");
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
              opener.current = document.activeElement; // the dialog has not taken it yet
              const list = profile.current?.querySelector<HTMLElement>("select, input");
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
              if (before instanceof HTMLElement && before !== document.body && before.isConnected) {
                before.focus({ preventScroll: true });
              }
              if (document.activeElement !== before || before === document.body) returnFocus();
            }}
            className="bg-surface text-foreground shadow-float flex max-h-full w-full max-w-xl origin-center flex-col gap-3 rounded-lg border p-4 text-xs transition-[opacity,scale] duration-200 ease-(--ease-out) outline-none motion-reduce:transition-none starting:scale-[0.96] starting:opacity-0"
          >
            <div className="flex items-center justify-between gap-2">
              <Dialog.Title className="text-sm font-semibold">{title}</Dialog.Title>
              <Dialog.Close
                aria-label={t("settings.all.close")}
                className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2"
              >
                <X aria-hidden size={16} />
              </Dialog.Close>
            </div>
            <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-1">
              <Tooltip.Provider delayDuration={400}>
                <Sections profileRef={profile} />
              </Tooltip.Provider>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
