// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ProgressPill.tsx — top-centre Run HUD pill (TASKS.md T4.09b; UI_GUIDE.md
// §0 C16, §5, §8): the running block and its place in the run, with the block's bar; a click goes to
// that block, a second one opens the runs. "Done in 5 s" stays 4 s; a failure goes to its block.
import { AlertCircle, Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useBlocks } from "@/library/useBlocks";
import { usePipeline } from "@/state/pipeline";
import { useRun } from "@/state/run";

import { formatClock, formatSeconds, pillText, runFailureText } from "./format";

const DONE_VISIBLE_MS = 4000;
const SEARCH_BLOCKS = new Set(["validate.grid_search", "validate.nested_cv"]);

interface ProgressPillProps {
  onFocusNode: (nodeId: string) => void;
  onOpenJobs: () => void;
}

export function ProgressPill({ onFocusNode, onOpenJobs }: ProgressPillProps) {
  const { t } = useTranslation();
  const hud = useRun((s) => s.hud);
  const nodes = usePipeline((s) => s.nodes);
  const runNodes = useRun((s) => s.nodes);
  const blocks = useBlocks().data;
  const [elapsedS, setElapsedS] = useState(0);
  const [hiddenDoneRunId, setHiddenDoneRunId] = useState<string | null>(null);
  const clickedRunRef = useRef<string | null>(null);

  // Live elapsed clock while running (fixed-width tabular-nums, C16 CLS 0).
  useEffect(() => {
    if (hud.kind !== "running" || hud.startedAtMs === null) return;
    const start = hud.startedAtMs;
    const tick = () => {
      setElapsedS(Math.max(0, (Date.now() - start) / 1000));
    };
    tick();
    const id = window.setInterval(tick, 100);
    return () => {
      window.clearInterval(id);
    };
  }, [hud.kind, hud.startedAtMs]);

  // Done summary disappears after 4 s (TASKS.md T4.09b).
  useEffect(() => {
    if (hud.kind !== "done") return;
    const runId = hud.runId ?? "__done__";
    const id = window.setTimeout(() => {
      setHiddenDoneRunId(runId);
    }, DONE_VISIBLE_MS);
    return () => {
      window.clearTimeout(id);
    };
  }, [hud.kind, hud.runId]);

  // Reset second-click tracker when a new run begins.
  useEffect(() => {
    if (hud.kind === "running") {
      clickedRunRef.current = null;
    }
  }, [hud.kind, hud.runId]);

  // A running search names the run: the blocks that run meanwhile are its candidates' work.
  const search =
    hud.kind === "running"
      ? nodes.find((n) => SEARCH_BLOCKS.has(n.data.blockId) && runNodes[n.id]?.state === "running")
      : undefined;
  const targetNodeId = hud.kind === "error" ? hud.failedNodeId : (search?.id ?? hud.activeNodeId);
  // The bar is one node's share; a full one would read as a finished run (C16).
  const share =
    (search === undefined || search.id === hud.activeNodeId) && (hud.activeNodeProgress ?? 1) < 1
      ? hud.activeNodeProgress
      : null;
  const targetNode = nodes.find((n) => n.id === targetNodeId);
  const targetBlock = blocks?.find((b) => b.block_id === targetNode?.data.blockId);
  const nodeTitle =
    targetNode?.data.label ?? (targetBlock !== undefined ? t(targetBlock.title_key) : null);

  const isDoneHidden = hud.kind === "done" && hiddenDoneRunId === (hud.runId ?? "__done__");
  const text = isDoneHidden ? null : pillText(hud, nodeTitle, t);
  // The pill truncates; hovering it shows the whole reason, or the time left.
  const detail =
    hud.kind === "error" && hud.failure !== null
      ? runFailureText(hud.failure, hud.failedNodeId !== null, t)
      : hud.kind === "running" && hud.etaS !== null && hud.etaS > 0 // 0 s: one stage ends, not the run
        ? t("jobs.eta", { time: formatSeconds(hud.etaS) })
        : (text ?? undefined);

  return (
    // Never `shrink-0`: the pill truncates in its own flex slot and never covers the top bar
    // buttons in a small window (R101 (i)).
    <div className="relative flex h-8 max-w-full min-w-0 shrink items-center justify-center overflow-hidden">
      {/* Read out: the start and the end of a run, not every tick of its clock (R127 (e)). */}
      <span data-testid="run-announce" aria-live="polite" aria-atomic="true" className="sr-only">
        {hud.kind === "running" ? t("tabs.run.running") : text}
      </span>
      {text !== null && (
        <button
          type="button"
          data-testid="progress-pill"
          title={detail}
          onClick={() => {
            if (hud.kind === "running") {
              const runKey = hud.runId ?? "__running__";
              if (clickedRunRef.current === runKey) {
                onOpenJobs();
              } else {
                clickedRunRef.current = runKey;
                if (targetNodeId !== null) onFocusNode(targetNodeId);
              }
            } else if (hud.kind === "error" && targetNodeId !== null) {
              onFocusNode(targetNodeId);
            } else {
              onOpenJobs();
            }
          }}
          className={`bg-surface-2 hover:bg-surface focus-visible:outline-focus relative flex h-8 max-w-full cursor-pointer items-center gap-1.5 overflow-hidden rounded-full border px-2.5 text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 ${
            hud.kind === "error"
              ? "border-state-error text-state-error"
              : "border-border text-foreground"
          }`}
        >
          {hud.kind === "done" && <Check aria-hidden size={13} className="text-primary shrink-0" />}
          {hud.kind === "error" && (
            <AlertCircle aria-hidden size={13} className="text-state-error shrink-0" />
          )}
          <span className="truncate">{text}</span>
          {hud.kind === "running" && (
            <span
              data-testid="pill-elapsed"
              className="text-muted-foreground min-w-[6ch] shrink-0 text-right font-mono whitespace-nowrap tabular-nums"
            >
              {formatClock(elapsedS)}
            </span>
          )}
          {hud.kind === "running" && (
            <span
              aria-hidden
              className="bg-border absolute inset-x-0 bottom-0 h-0.5 overflow-hidden"
            >
              {share !== null ? (
                <span
                  className="bg-primary block h-full transition-[width] duration-150 motion-reduce:transition-none"
                  style={{
                    width: `${String(Math.floor(Math.max(0, share) * 100))}%`,
                  }}
                />
              ) : (
                <span className="bg-primary/70 block h-full w-1/3 motion-safe:animate-pulse" />
              )}
            </span>
          )}
        </button>
      )}
    </div>
  );
}
