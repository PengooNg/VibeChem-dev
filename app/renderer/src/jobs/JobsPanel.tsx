// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/JobsPanel.tsx — bottom-drawer Jobs tab: live run progress, ETA, cancel,
// and "CPU cores to use" setting (TASKS.md T4.09; PRD F-83; UI_GUIDE.md §5).
import { Cpu, Square } from "lucide-react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { useProject } from "@/state/project";
import type { JobRun } from "@/state/run";
import { useTabs } from "@/state/tabs";
import { Button } from "@/ui/Button";

import { defaultCores, formatSeconds, jobPercent, runFailureText } from "./format";
import { useCancelRun, useCoresSetting, useRuns } from "./useJobs";

function isActive(status: JobRun["status"]): boolean {
  return status === "queued" || status === "running" || status === "cancelling";
}

/** "CPU cores to use", in the Jobs panel and in Settings. */
export function CoresControl() {
  const { t } = useTranslation();
  const { logicalCores, physicalCores, coresToUse, isLoading, isSaving, error, setCores } =
    useCoresSetting();
  const maxCores = logicalCores ?? coresToUse ?? 1;
  const recommended = defaultCores(physicalCores ?? maxCores);
  const value = coresToUse ?? recommended;
  const options = Array.from({ length: maxCores }, (_, i) => i + 1);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="text-muted-foreground flex grow items-center justify-between gap-1.5 text-xs">
        <span className="flex items-center gap-1.5">
          <Cpu aria-hidden size={14} />
          {t("jobs.cores_label")}
        </span>
        <select
          aria-label={t("jobs.cores_label")}
          value={value}
          disabled={isLoading || isSaving || coresToUse === undefined}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (Number.isInteger(next) && next >= 1) setCores(next);
          }}
          className="bg-surface text-foreground focus-visible:outline-focus h-8 w-36 cursor-pointer rounded-md border px-2 text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {options.map((n) => (
            <option key={n} value={n}>
              {n === recommended ? t("jobs.cores_default_option", { count: n }) : String(n)}
            </option>
          ))}
        </select>
      </label>
      {error !== null && (
        <span role="alert" className="text-state-error text-xs">
          {errorText(error, t)}
        </span>
      )}
    </div>
  );
}

interface JobRowProps {
  job: JobRun;
  pipelineName: string;
  onCancel: (runId: string) => void;
  cancellingId: string | undefined;
}

function JobRow({ job, pipelineName, onCancel, cancellingId }: JobRowProps) {
  const { t } = useTranslation();
  const active = isActive(job.status);
  const pct = jobPercent(job.status, job.doneTasks, job.totalTasks);
  const counted =
    job.totalTasks > 0 && (job.status !== "succeeded" || job.doneTasks >= job.totalTasks);
  // Every counted task is done but the run is not: more tasks follow, or it is saving (C16).
  const finishing = active && job.totalTasks > 0 && job.doneTasks >= job.totalTasks;
  const cancelling = job.status === "cancelling" || cancellingId === job.runId;
  const barColor =
    job.status === "failed"
      ? "bg-state-error"
      : job.status === "cancelled"
        ? "bg-muted-foreground"
        : "bg-primary";
  const statusColor =
    job.status === "failed"
      ? "text-state-error font-medium"
      : active
        ? "text-foreground font-medium"
        : "text-muted-foreground";

  return (
    <li className="flex flex-wrap items-center gap-3 py-2 text-xs">
      <div className="min-w-36 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-foreground truncate font-medium">{pipelineName}</span>
          <span className={statusColor}>{t(`jobs.status.${job.status}`)}</span>
          {job.coresUsed !== null && (
            <span className="text-muted-foreground tabular-nums">
              {t("jobs.cores_count", {
                count: job.coresUsed,
                defaultValue_one: "{{count}} core",
                defaultValue_other: "{{count}} cores",
              })}
            </span>
          )}
        </div>
        <div className="mt-1 flex items-center gap-2">
          <div
            role="progressbar"
            aria-label={t("jobs.progress_label", { name: pipelineName })}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={finishing ? undefined : pct}
            className="bg-surface-2 h-1.5 min-w-28 flex-1 overflow-hidden rounded-full"
          >
            {finishing ? (
              <div className="bg-primary/70 h-full w-1/3 motion-safe:animate-pulse" />
            ) : (
              <div
                className={`${barColor} h-full transition-[width] duration-150 motion-reduce:transition-none`}
                style={{ width: `${String(pct)}%` }}
              />
            )}
          </div>
          <span className="text-muted-foreground w-24 shrink-0 text-right tabular-nums">
            {finishing
              ? "—"
              : counted
                ? `${String(job.doneTasks)} / ${String(job.totalTasks)}`
                : `${String(pct)} %`}
          </span>
          <span className="text-muted-foreground w-24 shrink-0 text-right tabular-nums">
            {active
              ? t("jobs.eta", {
                  time: formatSeconds(finishing || job.etaS === 0 ? null : job.etaS),
                })
              : formatSeconds(job.durationS)}
          </span>
        </div>
        {job.status === "failed" && job.failure !== null && (
          <p className="text-state-error mt-1" data-testid="job-error">
            {runFailureText(job.failure, job.failedNodes.length > 0, t)}
          </p>
        )}
      </div>
      {active && (
        <Button
          disabled={cancelling}
          onClick={() => {
            onCancel(job.runId);
          }}
        >
          <Square aria-hidden size={12} />
          {cancelling ? t("jobs.cancelling") : t("jobs.cancel")}
        </Button>
      )}
    </li>
  );
}

export function JobsPanel() {
  const { t } = useTranslation();
  const project = useProject((s) => s.project);
  const allPipelines = useTabs((s) => s.all);
  const projectId = project?.project_id;
  const { jobs, isLoading, error, refetch } = useRuns(projectId);
  const cancel = useCancelRun(projectId);

  const pipelineNames = new Map<string, string>();
  for (const tab of allPipelines) pipelineNames.set(tab.pipeline_id, tab.name);

  const activeCount = jobs.filter((j) => isActive(j.status)).length;

  return (
    <section aria-label={t("jobs.title")} className="flex flex-col gap-2 p-2">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
        <span className="text-muted-foreground text-xs tabular-nums">
          {activeCount > 0
            ? t("jobs.active_count", { count: activeCount })
            : t("jobs.summary", { count: jobs.length })}
        </span>
        <CoresControl />
      </div>

      {cancel.error !== null && (
        <p role="alert" className="text-state-error text-xs">
          {errorText(cancel.error, t)}
        </p>
      )}

      {projectId === undefined ? (
        <p className="text-muted-foreground py-4 text-center text-xs">{t("jobs.no_project")}</p>
      ) : error !== null ? (
        <div className="flex items-center justify-between gap-2 py-2 text-xs">
          <p role="alert" className="text-state-error">
            {errorText(error, t)}
          </p>
          <Button
            onClick={() => {
              void refetch();
            }}
          >
            {t("library.retry")}
          </Button>
        </div>
      ) : isLoading && jobs.length === 0 ? (
        <p className="text-muted-foreground py-4 text-center text-xs">{t("jobs.loading")}</p>
      ) : jobs.length === 0 ? (
        <p className="text-muted-foreground py-4 text-center text-xs">{t("jobs.empty")}</p>
      ) : (
        <ul className="max-h-44 divide-y overflow-y-auto">
          {jobs.map((job) => (
            <JobRow
              key={job.runId}
              job={job}
              pipelineName={pipelineNames.get(job.pipelineId) ?? t("hud.pipeline")}
              onCancel={(id) => {
                cancel.mutate(id);
              }}
              cancellingId={cancel.isPending ? cancel.variables : undefined}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
