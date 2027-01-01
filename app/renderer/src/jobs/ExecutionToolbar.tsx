// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ExecutionToolbar.tsx — one pill of two halves, Auto | Run (UI_GUIDE.md §5):
// Auto switches Auto-run, the other half is Run or Stop (DC-14, plan_phase7.md §6.5). The filled half
// is the one that is at work: Auto while it is on, else Run. Tooltips after 400 ms, also on the
// disabled button.
import * as Tooltip from "@radix-ui/react-tooltip";
import { Play, Square, Zap } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useShowTips } from "@/settings/appSettings";
import { cancelActiveRun, startRun, useExecution } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { type JobRun, useRun } from "@/state/run";
import { INSTANT_TRANSITION, SPRING_SWAP } from "@/ui/motion";
import { cn } from "@/ui/utils";

/** Half of the pill: as tall as the pill inside its line, 32 px to hit (C1). */
const SEGMENT =
  "relative inline-flex cursor-pointer items-center justify-center gap-1.5 self-stretch px-3 whitespace-nowrap transition-[background-color,color] duration-(--dur-1) ease-(--ease-out) after:absolute after:inset-x-0 after:-inset-y-px motion-reduce:transition-none in-data-[motion=reduced]:transition-none focus-visible:outline-2 focus-visible:-outline-offset-3";
// The ring of a filled half has the colour of its text: `--focus` is the colour of the fill.
const FILLED =
  "bg-primary text-primary-foreground font-semibold enabled:hover:bg-[color-mix(in_oklab,var(--primary)_88%,var(--foreground))] focus-visible:outline-current";
const PLAIN =
  "bg-surface text-foreground font-medium enabled:hover:bg-hover focus-visible:outline-focus";
const RECESSED =
  "bg-surface-2 text-muted-foreground font-medium hover:text-foreground focus-visible:outline-focus";
/** Ink, not red: red is for errors, and Auto-run shows Stop after every edit (C6). */
const STOP =
  "bg-foreground text-background font-semibold enabled:hover:bg-[color-mix(in_oklab,var(--foreground)_88%,var(--background))] focus-visible:outline-current";

const ACTIVE = new Set<JobRun["status"]>(["queued", "running", "cancelling"]);

function Tipped({
  tip,
  children,
  always = false,
}: {
  tip: string;
  children: ReactNode;
  /** Shown even with student tips off, e.g. why the button cannot run. */
  always?: boolean;
}) {
  // The tip explains the button (shortcut or disabled reason); with tips off only a disabled
  // button keeps its explanation, since nothing else on screen says why it is off.
  // `key`: the root flips between uncontrolled and controlled, which Radix only accepts on a remount.
  const tips = useShowTips((s) => s.showStudentTips);
  const shown = tips || always;
  return (
    <Tooltip.Root key={String(shown)} {...(shown ? {} : { open: false })}>
      <Tooltip.Trigger asChild>
        {/* Wrapper span ensures hover still opens the tooltip when the inner button is disabled. */}
        <span className="inline-flex self-stretch">{children}</span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={6}
          className="bg-surface text-foreground border-border z-(--z-tooltip) rounded-md border px-2 py-1 text-xs shadow-float"
        >
          {tip}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** One button element in both states, so the keyboard focus stays on it through the change. */
function RunStopButton() {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const canRun = useProject((s) => s.project !== null);
  const hasBlocks = usePipeline((s) => s.nodes.length > 0);
  const autoRun = useExecution((s) => s.autoRun);
  const manualRunId = useExecution((s) => s.manualRunId);
  // Auto-run and manual runs both show Stop while any job is queued, running or stopping.
  const anyRun = useRun((s) => Object.values(s.jobs).some((job) => ACTIVE.has(job.status)));
  const runHud = useRun((s) => s.hud.kind === "running");
  const running = manualRunId !== null || anyRun || runHud;
  const disabled = !running && !(canRun && hasBlocks);
  const label = t(running ? "toolbar.stop" : "toolbar.run");
  const Icon = running ? Square : Play;
  return (
    <Tipped
      always={disabled}
      tip={t(
        running ? "toolbar.tip.stop" : disabled ? "toolbar.tip.run_disabled" : "toolbar.tip.run",
      )}
    >
      <button
        type="button"
        aria-label={label}
        disabled={disabled}
        onClick={(event) => {
          // Ignore the second click of a double-click on Run or Stop (REVIEW-S3 S5).
          if (event.detail > 1) return;
          if (!running) void startRun({ targets: [], lane: "manual" });
          else void cancelActiveRun();
        }}
        className={cn(
          SEGMENT,
          "min-w-20 rounded-r-full disabled:cursor-not-allowed disabled:opacity-45",
          running ? STOP : autoRun ? PLAIN : FILLED,
        )}
      >
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={running ? "stop" : "run"}
            className="inline-flex items-center gap-1.5"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={reduced === true ? INSTANT_TRANSITION : SPRING_SWAP}
          >
            <Icon aria-hidden size={16} className={running ? "fill-current" : "translate-x-px"} />
            {label}
          </motion.span>
        </AnimatePresence>
      </button>
    </Tipped>
  );
}

function AutoButton() {
  const { t } = useTranslation();
  const autoRun = useExecution((s) => s.autoRun);
  const setAutoRunEnabled = useExecution((s) => s.setAutoRunEnabled);
  return (
    <Tipped tip={t("toolbar.tip.auto_run")}>
      <button
        type="button"
        aria-pressed={autoRun}
        aria-label={
          autoRun
            ? t("execution.auto_on_label", { defaultValue: "Auto-run is on" })
            : t("execution.auto_off_label", { defaultValue: "Auto-run is off" })
        }
        onClick={() => {
          setAutoRunEnabled(!autoRun);
        }}
        className={cn(SEGMENT, "rounded-l-full", autoRun ? FILLED : RECESSED)}
      >
        <Zap aria-hidden size={14} className={autoRun ? "fill-current" : undefined} />
        {t("execution.auto_short", { defaultValue: "Auto" })}
      </button>
    </Tipped>
  );
}

export function ExecutionToolbar() {
  const { t } = useTranslation();
  return (
    <Tooltip.Provider delayDuration={400} skipDelayDuration={150}>
      <div role="toolbar" aria-label={t("toolbar.label")}>
        <div
          role="group"
          aria-label={t("toolbar.run")}
          // `min-h`: 32 px to hit in Compact density too, where `h-8` is 28 px.
          className="bg-surface inline-flex h-8 min-h-[32px] items-center rounded-full border border-(--chrome-divider) shadow-(--shadow-control)"
        >
          <AutoButton />
          <span aria-hidden className="w-px self-stretch bg-(--chrome-divider)" />
          <RunStopButton />
        </div>
      </div>
    </Tooltip.Provider>
  );
}
