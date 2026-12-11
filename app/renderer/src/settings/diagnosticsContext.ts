// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/diagnosticsContext.ts — tells the main process which runs and nodes are
// on screen, so Help → Copy diagnostics can name them (DATA_MODEL.md §1 "Diagnostics block").
import { useEffect } from "react";

import { usePipeline } from "@/state/pipeline";
import { type RunView, useRun } from "@/state/run";

/** The run in the progress pill and active runs; the running, failed and selected nodes. */
export function runContextOf(
  { hud, jobs, nodes }: RunView,
  selected: readonly string[],
): { run_ids: string[]; node_ids: string[] } {
  const active = Object.values(jobs)
    .filter((j) => j.status === "queued" || j.status === "running" || j.status === "cancelling")
    .map((j) => j.runId);
  const failed = Object.keys(nodes).filter((id) => nodes[id]?.state === "error");
  const unique = (ids: (string | null)[]) => [...new Set(ids.filter((id) => id !== null))];
  return {
    run_ids: unique([hud.runId, ...active]),
    node_ids: unique([hud.activeNodeId, hud.failedNodeId, ...failed, ...selected]),
  };
}

export function useDiagnosticsContext(): void {
  useEffect(() => {
    let sent = "";
    const report = (): void => {
      const selected = usePipeline
        .getState()
        .nodes.filter((n) => n.selected)
        .map((n) => n.id);
      const context = runContextOf(useRun.getState(), selected);
      const text = JSON.stringify(context);
      if (text === sent) return;
      sent = text;
      window.vibechem?.setRunContext?.(context);
    };
    report();
    const stopRun = useRun.subscribe(report);
    const stopPipeline = usePipeline.subscribe(report);
    return () => {
      stopRun();
      stopPipeline();
    };
  }, []);
}
