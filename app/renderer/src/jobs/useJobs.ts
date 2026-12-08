// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/useJobs.ts — TanStack Query hooks for runs, cancellation, and CPU core
// settings (TASKS.md T4.09; DATA_MODEL.md §2.2, §2.7, §3).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getEngineConnection, request, type Schemas } from "@/api/client";
import { type JobRun, type JobStatus, markCancelling, useRun } from "@/state/run";

const TERMINAL: ReadonlySet<JobStatus> = new Set(["succeeded", "failed", "cancelled"]);

function fromSnapshot(s: Schemas["RunSnapshot"]): JobRun {
  return {
    runId: s.run_id,
    pipelineId: s.pipeline_id,
    status: s.status,
    doneTasks: s.progress.done_tasks,
    totalTasks: s.progress.total_tasks,
    etaS: s.progress.eta_s,
    coresUsed: s.cores_used,
    startedAt: s.started_at,
    finishedAt: s.finished_at,
    durationS:
      s.started_at !== null && s.finished_at !== null
        ? Math.max(0, (Date.parse(s.finished_at) - Date.parse(s.started_at)) / 1000)
        : null,
    cachedTasks: null,
    failedNodes: s.nodes.filter((n) => n.state === "error").map((n) => n.node_id),
  };
}

/** Merge REST run snapshots with live WebSocket job state, active runs first then newest first. */
export function mergeRuns(
  snapshots: readonly Schemas["RunSnapshot"][],
  live: Readonly<Record<string, JobRun>>,
): JobRun[] {
  const merged = new Map<string, JobRun>();
  const order = new Map<string, number>();

  snapshots.forEach((snap, idx) => {
    merged.set(snap.run_id, fromSnapshot(snap));
    order.set(snap.run_id, idx);
  });

  for (const [runId, job] of Object.entries(live)) {
    const base = merged.get(runId);
    if (base === undefined) {
      merged.set(runId, job);
      continue;
    }
    const baseTerminal = TERMINAL.has(base.status);
    const liveTerminal = TERMINAL.has(job.status);
    const status: JobStatus = liveTerminal || !baseTerminal ? job.status : base.status;
    merged.set(runId, {
      ...base,
      ...job,
      pipelineId: job.pipelineId || base.pipelineId,
      status,
      coresUsed: job.coresUsed ?? base.coresUsed,
      startedAt: job.startedAt ?? base.startedAt,
      finishedAt: job.finishedAt ?? base.finishedAt,
      durationS: job.durationS ?? base.durationS,
      totalTasks: job.totalTasks > 0 ? job.totalTasks : base.totalTasks,
      doneTasks: Math.max(job.doneTasks, base.doneTasks),
      etaS: TERMINAL.has(status) ? null : (job.etaS ?? base.etaS),
    });
  }

  return [...merged.values()].sort((a, b) => {
    const aActive = !TERMINAL.has(a.status);
    const bActive = !TERMINAL.has(b.status);
    if (aActive !== bActive) return aActive ? -1 : 1;
    const aTime = a.startedAt !== null ? Date.parse(a.startedAt) : 0;
    const bTime = b.startedAt !== null ? Date.parse(b.startedAt) : 0;
    if (aTime !== bTime) return bTime - aTime;
    return (order.get(a.runId) ?? -1) - (order.get(b.runId) ?? -1);
  });
}

export function useRuns(projectId: string | undefined) {
  const live = useRun((s) => s.jobs);
  const query = useQuery({
    queryKey: ["runs", projectId],
    enabled: projectId !== undefined,
    queryFn: async () => {
      if (projectId === undefined) return [];
      const c = await getEngineConnection();
      const res = await request(c, "get", "/api/v1/projects/{project_id}/runs", {
        path: { project_id: projectId },
      });
      return res.runs;
    },
  });
  return {
    ...query,
    jobs: projectId === undefined ? [] : mergeRuns(query.data ?? [], live),
  };
}

export function useCancelRun(projectId: string | undefined) {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (runId: string) => {
      if (projectId === undefined) return;
      markCancelling(runId);
      const c = await getEngineConnection();
      await request(c, "delete", "/api/v1/projects/{project_id}/runs/{run_id}", {
        path: { project_id: projectId, run_id: runId },
      });
    },
    onSettled: () => {
      if (projectId !== undefined) {
        void queries.invalidateQueries({ queryKey: ["runs", projectId] });
      }
    },
  });
}

export function useCoresSetting() {
  const queries = useQueryClient();
  const system = useQuery({
    queryKey: ["system"],
    staleTime: Infinity,
    queryFn: async () => {
      const c = await getEngineConnection();
      return request(c, "get", "/api/v1/system");
    },
  });
  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: async () => {
      const c = await getEngineConnection();
      return request(c, "get", "/api/v1/settings");
    },
  });
  const update = useMutation({
    mutationFn: async (cores: number) => {
      const current = settings.data;
      if (current === undefined) return;
      const c = await getEngineConnection();
      return request(c, "put", "/api/v1/settings", {
        body: { ...current, cores_to_use: cores },
      });
    },
    onSuccess: (updated) => {
      if (updated !== undefined) {
        queries.setQueryData(["settings"], updated);
      }
    },
  });

  return {
    logicalCores: system.data?.cpu_cores_logical,
    physicalCores: system.data?.cpu_cores_physical,
    coresToUse: settings.data?.cores_to_use,
    isLoading: system.isLoading || settings.isLoading,
    isSaving: update.isPending,
    error: update.error ?? settings.error ?? system.error,
    setCores: (cores: number) => {
      update.mutate(cores);
    },
  };
}
