// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ExecutionToolbar.tsx — the Auto-run switch and the one button that is Run
// or Stop (DC-14, plan_phase7.md §6.5). Tooltips after 400 ms, also on the disabled button.
import * as Tooltip from "@radix-ui/react-tooltip";
import { Play, Square } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useShowTips } from "@/settings/appSettings";
import { cancelActiveRun, startRun, useExecution } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { type JobRun, useRun } from "@/state/run";
import { Button } from "@/ui/Button";
import { INSTANT_TRANSITION, SPRING_SWAP } from "@/ui/motion";
import { Switch } from "@/ui/Switch";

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
        <span className="inline-flex">{children}</span>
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
function RunStopButton({ filled }: { filled: boolean }) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const canRun = useProject((s) => s.project !== null);
  const hasBlocks = usePipeline((s) => s.nodes.length > 0);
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
      <Button
        variant={filled || running ? "primary" : "outline"}
        aria-label={label}
        disabled={disabled}
        onClick={(event) => {
          // Ignore the second click of a double-click on Run or Stop (REVIEW-S3 S5).
          if (event.detail > 1) return;
          if (!running) void startRun({ targets: [], lane: "manual" });
          else void cancelActiveRun();
        }}
        // `text-primary-foreground` is white by day; at night the red is light and needs dark text.
        className={`relative min-w-20 justify-center overflow-hidden ${running ? "bg-state-error" : ""}`}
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
            <Icon aria-hidden size={16} className={running ? "" : "translate-x-px"} />
            {label}
          </motion.span>
        </AnimatePresence>
      </Button>
    </Tipped>
  );
}

/** `filled`: Run is the main action of the window. */
export function ExecutionToolbar({ filled = true }: { filled?: boolean }) {
  const { t } = useTranslation();
  const autoRun = useExecution((s) => s.autoRun);
  const setAutoRunEnabled = useExecution((s) => s.setAutoRunEnabled);
  return (
    <Tooltip.Provider delayDuration={400} skipDelayDuration={150}>
      <div role="toolbar" aria-label={t("toolbar.label")} className="flex items-center gap-1.5">
        <Tipped tip={t("toolbar.tip.auto_run")}>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium whitespace-nowrap">
            <Switch checked={autoRun} onCheckedChange={setAutoRunEnabled} />
            {t("toolbar.auto_run", { defaultValue: "Auto-run" })}
          </label>
        </Tipped>
        <RunStopButton filled={filled} />
      </div>
    </Tooltip.Provider>
  );
}
