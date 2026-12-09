// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/App.tsx — walking-skeleton window: top bar with New / Open project and Run,
// block library, canvas, spectra previews.
import { useMutation } from "@tanstack/react-query";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Spectra } from "./api/client";
import { errorText } from "./api/errorText";
import { PREVIEW_WIDTH } from "./api/skeletonRun";
import type { RunState } from "./canvas/BlockNode";
import { CanvasTabs } from "./canvas/CanvasTabs";
import { SkeletonCanvas } from "./canvas/SkeletonCanvas";
import { InspectorDock } from "./inspector/InspectorDock";
import { ExecutionToolbar } from "./jobs/ExecutionToolbar";
import { JobsPanel } from "./jobs/JobsPanel";
import { ProgressPill } from "./jobs/ProgressPill";
import { ResourceMeter } from "./jobs/ResourceMeter";
import { useLearn } from "./learn/state";
import { BlockLibrary } from "./library/BlockLibrary";
import { SpectraPlot } from "./plots/SpectraPlot";
import { SpectraTab } from "./plots/SpectraTab";
import { ThemeSelect } from "./settings/ThemeSelect";
import { dismissEngineNotice, useEngineRecovery, useEngineStatus } from "./state/engineStatus";
import { useExecution } from "./state/execution";
import { usePipeline } from "./state/pipeline";
import { newProject, openProject, useAutosave, useProject } from "./state/project";
import { useEngineEvents, useRun } from "./state/run";
import { runKey, runShown, syncTabs, useTabs } from "./state/tabs";
import { Button } from "./ui/Button";

/** Project name, New / Open project and the autosave state (Decision by Quan, 2026-12-05: A). */
function ProjectBar() {
  const { t } = useTranslation();
  const { project, save, error } = useProject();
  const pick = useMutation({
    mutationFn: (kind: "new" | "open") =>
      kind === "new" ? newProject(t("project.pick_new")) : openProject(t("project.pick_open")),
  });
  useAutosave();
  const failure = (save === "failed" ? error : null) ?? pick.error;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="text-muted-foreground truncate">
        {project === null ? t("project.none") : project.name}
      </span>
      {save !== null && (
        <span
          role="status"
          className="text-muted-foreground text-xs whitespace-nowrap tabular-nums"
        >
          {t(`project.save.${save}`)}
        </span>
      )}
      {(["new", "open"] as const).map((kind) => (
        <Button
          key={kind}
          disabled={pick.isPending}
          onClick={() => {
            pick.mutate(kind);
          }}
        >
          {t(`project.${kind}`)}
        </Button>
      ))}
      {failure !== null && (
        <p role="alert" className="text-state-error truncate">
          {errorText(failure, t)}
        </p>
      )}
    </div>
  );
}

/** F-84: the engine crashed and is restarted; says what happened and what became of the run. */
function EngineNotice() {
  const { t } = useTranslation();
  const notice = useEngineStatus((s) => s.notice);
  if (notice === null) return null;
  const bad = notice === "failed" || notice === "reopen_failed";
  return (
    <div
      role={bad ? "alert" : "status"}
      className={`bg-surface flex shrink-0 items-center justify-between gap-3 border-b px-4 py-1.5 text-xs ${
        bad ? "text-state-error" : ""
      }`}
    >
      <span>{t(`engine.${notice}`)}</span>
      {notice !== "restarting" && (
        <Button onClick={dismissEngineNotice}>{t("engine.dismiss")}</Button>
      )}
    </div>
  );
}

interface PreviewProps {
  titleKey: string;
  yLabelKey: string;
  spectra: Spectra | undefined;
}

function Preview({ titleKey, yLabelKey, spectra }: PreviewProps) {
  const { t } = useTranslation();
  return (
    <section aria-label={t(titleKey)} className="bg-surface min-w-0 rounded-lg border p-2.5">
      <h2 className="mb-1.5 text-[13px] font-semibold">{t(titleKey)}</h2>
      {spectra === undefined ? (
        <p className="text-muted-foreground flex h-36 items-center justify-center text-center text-xs">
          {t("plots.empty")}
        </p>
      ) : (
        <SpectraPlot spectra={spectra} xLabel={t("plots.wavelength_nm")} yLabel={t(yLabelKey)} />
      )}
    </section>
  );
}

export function App() {
  const { t } = useTranslation();
  const run = useTabs((s) => s.runs[runKey(s)]);
  const tabError = useTabs((s) => s.error);
  const execError = useExecution((s) => s.error);
  const headerError = tabError ?? execError;
  const requestFocusNode = useExecution((s) => s.requestFocusNode);
  const projectId = useProject((s) => s.project?.project_id);
  // The project's pipelines are the tabs; opening or creating a project loads them.
  useEffect(() => {
    void syncTabs();
  }, [projectId]);
  const add = usePipeline((s) => s.add);
  const [focusInspector, setFocusInspector] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<"preview" | "spectra" | "jobs">("preview");
  useEngineEvents();
  useEngineRecovery();
  const activeJobs = useRun(
    (s) =>
      Object.values(s.jobs).filter(
        (j) => j.status === "queued" || j.status === "running" || j.status === "cancelling",
      ).length,
  );
  const running = run?.state === "running";
  const state: RunState = run?.state ?? "idle";
  const snv = run?.data?.snv;
  // The preview has the true number of points only when it was not decimated.
  const shape =
    snv !== undefined && snv.x.length < PREVIEW_WIDTH
      ? { rows: snv.y.length, cols: snv.x.length }
      : undefined;

  return (
    <div className="flex h-screen flex-col">
      <header className="bg-surface flex h-12 shrink-0 items-center gap-3 border-b px-4">
        <h1 className="text-base font-semibold">{t("app.name")}</h1>
        <ProjectBar />
        <ProgressPill
          onFocusNode={(nodeId) => {
            requestFocusNode(nodeId);
          }}
          onOpenJobs={() => {
            setDrawerTab("jobs");
            setDrawerOpen(true);
          }}
        />
        <div className="flex shrink-0 items-center gap-3">
          <ThemeSelect />
          {headerError !== null && (
            <p role="alert" className="text-state-error max-w-56 truncate text-xs">
              {errorText(headerError, t)}
            </p>
          )}
          <ExecutionToolbar onFallbackRun={() => void runShown()} fallbackRunning={running} />
          <span aria-hidden className="bg-border h-5 w-px" />
          <ResourceMeter />
        </div>
      </header>
      <EngineNotice />
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <BlockLibrary
          onAdd={(blockId) => {
            add(blockId);
          }}
        />
        <main className="flex min-w-0 flex-1 flex-col">
          <CanvasTabs />
          <div className="min-h-48 flex-1">
            <SkeletonCanvas
              state={state}
              {...(shape === undefined ? {} : { shape })}
              onRun={() => void runShown()}
              onInspect={() => {
                useLearn.getState().openInspector();
                setFocusInspector((n) => n + 1);
              }}
            />
          </div>
          {/* Bottom drawer (UI_GUIDE §5): Preview, Spectra (T4.08a) and Jobs (T4.09). */}
          <div className="bg-background flex shrink-0 flex-col border-t">
            <div className="bg-surface flex h-8 items-center justify-between border-b px-2">
              <div
                role="tablist"
                aria-label={t("drawer.title")}
                className="flex h-full items-center gap-1"
              >
                {(["preview", "spectra"] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={drawerTab === tab}
                    onClick={() => {
                      setDrawerTab(tab);
                      setDrawerOpen(true);
                    }}
                    className={`focus-visible:outline-focus -mb-px inline-flex h-full cursor-default items-center border-b-2 px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${
                      drawerTab === tab
                        ? "text-foreground border-primary"
                        : "text-muted-foreground hover:text-foreground border-transparent"
                    }`}
                  >
                    {t(`drawer.${tab}`)}
                  </button>
                ))}
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === "jobs"}
                  onClick={() => {
                    setDrawerTab("jobs");
                    setDrawerOpen(true);
                  }}
                  className={`focus-visible:outline-focus -mb-px inline-flex h-full cursor-default items-center gap-1.5 border-b-2 px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${
                    drawerTab === "jobs"
                      ? "text-foreground border-primary"
                      : "text-muted-foreground hover:text-foreground border-transparent"
                  }`}
                >
                  <span>{t("drawer.jobs")}</span>
                  {activeJobs > 0 && (
                    <span className="bg-primary text-primary-foreground rounded-full px-1.5 text-[11px] leading-4 tabular-nums">
                      {activeJobs}
                    </span>
                  )}
                </button>
              </div>
              <button
                type="button"
                aria-label={drawerOpen ? t("drawer.collapse") : t("drawer.expand")}
                aria-expanded={drawerOpen}
                onClick={() => {
                  setDrawerOpen((open) => !open);
                }}
                className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 cursor-default items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                {drawerOpen ? (
                  <ChevronDown aria-hidden size={14} />
                ) : (
                  <ChevronUp aria-hidden size={14} />
                )}
              </button>
            </div>
            {drawerOpen && (
              <div role="tabpanel">
                {drawerTab === "preview" ? (
                  <div className="grid grid-cols-1 gap-2 p-2 lg:grid-cols-2">
                    <Preview
                      titleKey="plots.raw"
                      yLabelKey="plots.log_inv_r"
                      spectra={run?.data?.raw}
                    />
                    <Preview titleKey="plots.snv" yLabelKey="plots.snv_value" spectra={snv} />
                  </div>
                ) : drawerTab === "spectra" ? (
                  <SpectraTab />
                ) : (
                  <JobsPanel />
                )}
              </div>
            )}
          </div>
        </main>
        <InspectorDock focusSignal={focusInspector} />
      </div>
    </div>
  );
}
