// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ExecutionToolbar.tsx — Auto | Run, two segments in a recessed tray (Run B1,
// UI_GUIDE.md §5): Auto switches Auto-run, the other one is Run or Stop (DC-14, plan_phase7.md §6.5).
// A raised card marks the one in charge. Run is solid, with their number, only while nodes wait for
// it. Tooltips after 400 ms, also on the disabled button.
import * as Tooltip from "@radix-ui/react-tooltip";
import { Play, RefreshCw, Square } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useCallback, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import { blockFacts, checkByNode, engineErrors, failedNodes } from "@/canvas/blockFacts";
import { type BlockSummary, useBlocks } from "@/library/useBlocks";
import { useShowTips } from "@/settings/appSettings";
import { cancelActiveRun, startRun, useExecution } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { runsByItself, useProject } from "@/state/project";
import { type JobRun, useRun } from "@/state/run";
import { INSTANT_TRANSITION, SPRING_SWAP } from "@/ui/motion";
import { cn } from "@/ui/utils";

/** Always semibold with a border, so no state changes the width; 36 px to hit (C1). */
const SEGMENT =
  "relative inline-flex cursor-pointer items-center justify-center gap-1.5 self-stretch rounded-[6px] border px-2.5 text-sm font-semibold whitespace-nowrap transition-[background-color,border-color,color] duration-(--dur-1) ease-(--ease-out) after:absolute after:inset-x-0 after:-inset-y-[3px] motion-reduce:transition-none in-data-[motion=reduced]:transition-none focus-visible:outline-2 focus-visible:-outline-offset-3";
const CARD =
  "border-(--run-card-border) bg-(--run-card) text-(--run-active-fg) shadow-[0_1px_2px_rgb(15_23_42/0.14)] focus-visible:outline-focus";
const QUIET =
  "border-transparent bg-transparent text-foreground enabled:hover:bg-[color-mix(in_srgb,var(--text)_7%,transparent)] focus-visible:outline-focus";
// The ring of a filled segment has the colour of its text: `--focus` is the colour of the fill.
const WAITING =
  "border-transparent bg-primary text-primary-foreground enabled:hover:bg-[color-mix(in_oklab,var(--primary)_88%,var(--foreground))] focus-visible:outline-current";
/** Ink, not red: red is for errors, and Auto-run shows Stop after every edit (C6). */
const STOP =
  "border-transparent bg-foreground text-surface enabled:hover:bg-[color-mix(in_oklab,var(--foreground)_88%,var(--background))] focus-visible:outline-current";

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

/**
 * How many nodes only a click on Run computes: never run or out of date, and not locked. Auto-run
 * leaves a node that waits and all that is built from it (`_auto_filter` of runs.py). 0 until the
 * engine has checked the pipeline.
 */
function countWaiting(blocks: readonly BlockSummary[] | undefined): number {
  const { project, checked } = useProject.getState();
  if (project === null || checked === null) return 0;
  const { nodes, edges, execGroups } = usePipeline.getState();
  const runs = useRun.getState().nodes;
  const { autoRun } = useExecution.getState();
  const { issues, stale } = checkByNode(checked);
  const facts = blockFacts(nodes, edges, execGroups, blocks, checked, failedNodes(runs));
  // "light": a node the check does not know yet is about to be taken by Auto-run, not waiting.
  const left = new Set(
    nodes
      .filter((n) => !autoRun || !runsByItself(n.data.autoRun, checked.limits?.[n.id], "light"))
      .map((n) => n.id),
  );
  // A set visits what is added to it.
  if (autoRun) {
    for (const id of left) for (const e of edges) if (e.source === id) left.add(e.target);
  }
  return nodes.filter(({ id, data }) => {
    const state = runs[id]?.state ?? "idle";
    const busy = state === "queued" || state === "running";
    const fact = facts.get(id);
    return (
      left.has(id) &&
      data.blockId !== "data.dataset" &&
      (state === "idle" || state === "stale" || (stale.has(id) && !busy)) &&
      fact?.missing.length === 0 &&
      fact.blockedBy === undefined &&
      engineErrors(issues.get(id) ?? []).length === 0
    );
  }).length;
}

function onWaitingChange(listener: () => void): () => void {
  const stops = [usePipeline, useProject, useRun, useExecution].map((s) => s.subscribe(listener));
  return () => {
    for (const stop of stops) stop();
  };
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
  const blocks = useBlocks().data;
  const waitingCount = useSyncExternalStore(
    onWaitingChange,
    useCallback(() => countWaiting(blocks), [blocks]),
  );
  const waiting = !running && !disabled && waitingCount > 0;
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
          "min-w-20 disabled:cursor-not-allowed disabled:opacity-45",
          running ? STOP : waiting ? WAITING : autoRun ? QUIET : CARD,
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
            {waiting && (
              <span className="min-w-[17px] rounded-full bg-(--run-badge) px-1 text-[11px] leading-[17px] font-semibold tabular-nums">
                {waitingCount}
              </span>
            )}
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
        className={cn(SEGMENT, autoRun ? CARD : QUIET)}
      >
        <RefreshCw aria-hidden size={14} />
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
          // `min-h`: 36 px in Compact density too, where `h-9` is less.
          className="inline-flex h-9 min-h-[36px] items-stretch gap-[2px] rounded-[8px] border border-(--run-tray-border) bg-(--run-tray) p-[2px]"
        >
          <AutoButton />
          <RunStopButton />
        </div>
      </div>
    </Tooltip.Provider>
  );
}
