// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/JobsPanel.tsx — the runs of this session, under the CPU and RAM button: what
// ran, how it ended or how far it is, and Stop (TASKS.md T4.09; PRD F-83; UI_GUIDE.md §5). Also the
// "CPU cores to use" setting, shown above them, in the settings menu and in All settings.
import { Square } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { useProject } from "@/state/project";
import type { JobRun } from "@/state/run";
import { useTabs } from "@/state/tabs";
import { Button } from "@/ui/Button";

import { defaultCores, doneText, formatSeconds, jobPercent, runFailureText } from "./format";
import { useCancelRun, useCoresSetting, useRuns } from "./useJobs";

function isActive(status: JobRun["status"]): boolean {
  return status === "queued" || status === "running" || status === "cancelling";
}

/** The choice of "CPU cores to use"; whoever shows it gives it a `<label htmlFor={id}>`. */
export function CoresSelect({ id }: { id: string }) {
  const { t } = useTranslation();
  const { logicalCores, physicalCores, coresToUse, isLoading, isSaving, error, setCores } =
    useCoresSetting();
  const maxCores = logicalCores ?? coresToUse ?? 1;
  const recommended = defaultCores(physicalCores ?? maxCores);
  const value = coresToUse ?? recommended;
  const options = Array.from({ length: maxCores }, (_, i) => i + 1);

  return (
    <>
      <select
        id={id}
        value={value}
        disabled={isLoading || isSaving || coresToUse === undefined}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isInteger(next) && next >= 1) setCores(next);
        }}
        className="bg-surface text-foreground focus-visible:outline-focus h-8 w-[13rem] max-w-full cursor-pointer justify-self-end rounded-md border px-2 text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {options.map((n) => (
          <option key={n} value={n}>
            {n === recommended ? t("jobs.cores_default_option", { count: n }) : String(n)}
          </option>
        ))}
      </select>
      {error !== null && (
        // A line of its own, in a grid and in a wrapping row.
        <span role="alert" className="text-state-error col-span-full basis-full text-xs">
          {errorText(error, t)}
        </span>
      )}
    </>
  );
}

/** "CPU cores to use" on one line: the name keeps its width, the choice takes what is left. */
export function CoresControl() {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-2">
      <label htmlFor={id} className="text-muted-foreground text-xs whitespace-nowrap">
        {t("jobs.cores_label")}
      </label>
      <CoresSelect id={id} />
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
  // Every counted step is done but the run is not: more follow, or it is saving (C16).
  const finishing = active && job.totalTasks > 0 && job.doneTasks >= job.totalTasks;
  const cancelling = job.status === "cancelling" || cancellingId === job.runId;
  const progress = [
    job.totalTasks > 0 ? t("jobs.progress", { done: job.doneTasks, total: job.totalTasks }) : null,
    job.etaS !== null && job.etaS > 0 ? t("jobs.eta", { time: formatSeconds(job.etaS) }) : null,
  ].filter((part) => part !== null);
  const statusLabel = t(`jobs.status.${job.status}`);
  const endedIn =
    job.durationS === null
      ? null
      : t("jobs.ended_in", {
          status: statusLabel,
          time: formatSeconds(job.durationS),
          defaultValue: "{{status}} in {{time}}",
        });
  const state = cancelling
    ? t("jobs.status.cancelling")
    : finishing
      ? t("jobs.finishing")
      : job.status === "succeeded"
        ? doneText(job.durationS, t)
        : job.status === "running"
          ? progress.length > 0
            ? progress.join(", ")
            : statusLabel
          : (endedIn ?? statusLabel);
  const cores =
    job.coresUsed === null
      ? null
      : t("jobs.cores_count", {
          count: job.coresUsed,
          defaultValue_one: "{{count}} core",
          defaultValue_other: "{{count}} cores",
        });

  return (
    <li className="flex min-h-10 items-center gap-3 py-1.5 text-xs">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 items-baseline gap-2">
            <span title={pipelineName} className="truncate font-medium">
              {pipelineName}
            </span>
            {cores !== null && (
              <span className="text-muted-foreground min-w-[7ch] shrink-0 tabular-nums">
                {cores}
              </span>
            )}
          </span>
          <span
            // "Done in 2 min 15 s" fits: a new time never moves the name beside it (C16).
            className={`min-w-[18ch] shrink-0 text-right tabular-nums ${job.status === "failed" ? "text-state-error" : active ? "" : "text-muted-foreground"}`}
          >
            {state}
          </span>
        </div>
        {active && (
          <div
            role="progressbar"
            aria-label={t("jobs.progress_label", { name: pipelineName })}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={finishing ? undefined : pct}
            className="bg-surface-2 h-1.5 overflow-hidden rounded-full"
          >
            {finishing ? (
              <div className="bg-primary/70 h-full w-1/3 motion-safe:animate-pulse" />
            ) : (
              <div
                className="bg-primary h-full transition-[width] duration-150 motion-reduce:transition-none"
                style={{ width: `${String(pct)}%` }}
              />
            )}
          </div>
        )}
        {job.status === "failed" && job.failure !== null && (
          <p className="text-state-error" data-testid="job-error">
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
          {t("toolbar.stop")}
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

  return (
    <section aria-label={t("jobs.title")} className="flex flex-col gap-1 p-2">
      <h3 className="text-xs font-semibold">{t("jobs.title")}</h3>
      {cancel.error !== null && (
        <p role="alert" className="text-state-error text-xs">
          {errorText(cancel.error, t)}
        </p>
      )}

      {projectId === undefined ? (
        <p className="text-muted-foreground py-1 text-xs">{t("jobs.no_project")}</p>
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
        <p className="text-muted-foreground py-1 text-xs">{t("jobs.loading")}</p>
      ) : jobs.length === 0 ? (
        <p className="text-muted-foreground py-1 text-xs">{t("jobs.empty")}</p>
      ) : (
        <ul className="max-h-60 overflow-y-auto">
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
