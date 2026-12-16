// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/App.tsx — main window: top bar with New / Open project and the execution
// toolbar, block library, canvas, bottom drawer (Spectra, Jobs), Inspector dock.
import { useMutation } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, FilePlus2, FileUp, FlaskConical, FolderOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "./api/errorText";
import { CanvasTabs } from "./canvas/CanvasTabs";
import { SkeletonCanvas } from "./canvas/SkeletonCanvas";
import { closeImport, importErrorText, importFile, useImport } from "./data/importData";
import { ImportPanel } from "./data/ImportPanel";
import { InspectorDock } from "./inspector/InspectorDock";
import { ExecutionToolbar } from "./jobs/ExecutionToolbar";
import { JobsPanel } from "./jobs/JobsPanel";
import { ProgressPill } from "./jobs/ProgressPill";
import { ResourceMeter } from "./jobs/ResourceMeter";
import { useLearn } from "./learn/state";
import { BlockLibrary } from "./library/BlockLibrary";
import { PlotsTab } from "./plots/PlotsTab";
import { SpectraTab } from "./plots/SpectraTab";
import { resetPredict, togglePredict, usePredict } from "./predict/predictData";
import { PredictPanel } from "./predict/PredictPanel";
import { useDiagnosticsContext } from "./settings/diagnosticsContext";
import { SettingsMenu } from "./settings/SettingsMenu";
import { UpdateNotice } from "./settings/UpdateNotice";
import { dismissEngineNotice, useEngineRecovery, useEngineStatus } from "./state/engineStatus";
import { useExecution } from "./state/execution";
import { usePipeline } from "./state/pipeline";
import { newProject, openProject, useAutosave, useProject } from "./state/project";
import { useEngineEvents, useRun } from "./state/run";
import { syncTabs, useTabs } from "./state/tabs";
import { Button } from "./ui/Button";

/** Project name, New / Open project, Import data and the autosave state (Decision by Quan, 2026-12-05: A). */
function ProjectBar() {
  const { t } = useTranslation();
  const { project, save, error } = useProject();
  const predictOpen = usePredict((s) => s.open);
  const pick = useMutation({
    mutationFn: (kind: "new" | "open") =>
      kind === "new" ? newProject(t("project.pick_new")) : openProject(t("project.pick_open")),
  });
  const read = useMutation({
    mutationFn: (projectId: string) =>
      importFile(
        projectId,
        t("import.pick_title"),
        t("import.pick_filter"),
        "canvas",
        t("import.pick_all_files"),
      ),
  });
  useAutosave();
  const failure = (save === "failed" ? error : null) ?? pick.error;
  // The file just picked comes first: an older save error would hide why nothing opened.
  const message =
    read.error !== null
      ? importErrorText(read.error, t)
      : failure !== null
        ? errorText(failure, t)
        : null;
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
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
          aria-label={t(`project.${kind}`)}
          title={t(`project.${kind}`)}
          disabled={pick.isPending}
          onClick={() => {
            pick.mutate(kind);
          }}
          className="w-8 justify-center px-0"
        >
          {kind === "new" ? (
            <FilePlus2 aria-hidden size={16} />
          ) : (
            <FolderOpen aria-hidden size={16} />
          )}
        </Button>
      ))}
      <Button
        aria-label={t("import.button")}
        title={t(project === null ? "import.button_disabled" : "import.button")}
        disabled={project === null || read.isPending}
        onClick={() => {
          if (project !== null) read.mutate(project.project_id);
        }}
        className="w-8 justify-center px-0"
      >
        <FileUp aria-hidden size={16} />
      </Button>
      <Button
        aria-label={t("predict.button")}
        aria-pressed={predictOpen}
        title={t(project === null ? "predict.button_disabled" : "predict.button")}
        disabled={project === null}
        onClick={togglePredict}
        className={`w-8 justify-center px-0 ${
          predictOpen ? "border-primary bg-surface-2 text-foreground" : ""
        }`}
      >
        <FlaskConical aria-hidden size={16} />
      </Button>
      {message !== null && (
        <p role="alert" title={message} className="text-state-error truncate">
          {message}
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

export function App() {
  const { t } = useTranslation();
  const tabError = useTabs((s) => s.error);
  const execError = useExecution((s) => s.error);
  const headerError = tabError ?? execError;
  const requestFocusNode = useExecution((s) => s.requestFocusNode);
  const projectId = useProject((s) => s.project?.project_id);
  // The project's pipelines are the tabs; opening or creating a project loads them.
  useEffect(() => {
    void syncTabs();
    closeImport(); // the engine drops an unfinished import when its project closes
    resetPredict(); // predictions belong to the project that ran them
  }, [projectId]);
  const add = usePipeline((s) => s.add);
  const nodeCount = usePipeline((s) => s.nodes.length);
  const pending = useImport((s) => s.pending);
  const [emptyImportError, setEmptyImportError] = useState<{
    projectId: string;
    error: Error;
  } | null>(null);
  const doImport = (id: string) => {
    setEmptyImportError(null);
    void importFile(
      id,
      t("import.pick_title"),
      t("import.pick_filter"),
      "canvas",
      t("import.pick_all_files"),
    ).catch((error: unknown) => {
      setEmptyImportError({
        projectId: id,
        error: error instanceof Error ? error : new Error(String(error)),
      });
    });
  };
  const predictOpen = usePredict((s) => s.open);
  const [focusInspector, setFocusInspector] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<"spectra" | "plots" | "jobs">("spectra");
  useEngineEvents();
  useEngineRecovery();
  useDiagnosticsContext();
  const activeJobs = useRun(
    (s) =>
      Object.values(s.jobs).filter(
        (j) => j.status === "queued" || j.status === "running" || j.status === "cancelling",
      ).length,
  );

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
        <div className="flex flex-1 shrink-0 items-center justify-end gap-3">
          <ExecutionToolbar />
          <span aria-hidden className="bg-border h-5 w-px" />
          <ResourceMeter />
          <SettingsMenu />
        </div>
      </header>
      <EngineNotice />
      {headerError !== null && (
        <div
          role="alert"
          className="bg-surface text-state-error flex shrink-0 items-center justify-between gap-3 border-b px-4 py-1.5 text-xs"
        >
          <span>{errorText(headerError, t)}</span>
          <Button
            onClick={() => {
              // Only the message shown; one hidden behind it comes next.
              if (tabError === null) useExecution.getState().clearError();
              else useTabs.setState({ error: null });
            }}
          >
            {t("engine.dismiss")}
          </Button>
        </div>
      )}
      <UpdateNotice />
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <BlockLibrary
          onAdd={(blockId) => {
            add(blockId);
          }}
        />
        <main className="flex min-w-0 flex-1 flex-col">
          <CanvasTabs />
          <div className="relative min-h-48 flex-1">
            <SkeletonCanvas
              onInspect={() => {
                useLearn.getState().openInspector();
                setFocusInspector((n) => n + 1);
              }}
            />
            {projectId !== undefined && nodeCount === 0 && pending === null && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                <div className="bg-surface/90 pointer-events-auto flex flex-col items-center gap-3 rounded-lg border p-6 text-center">
                  <p className="text-muted-foreground text-sm">{t("import.empty_hint")}</p>
                  {emptyImportError?.projectId === projectId && (
                    <p role="alert" className="text-state-error text-xs">
                      {importErrorText(emptyImportError.error, t)}
                    </p>
                  )}
                  <Button
                    variant="primary"
                    onClick={() => {
                      doImport(projectId);
                    }}
                  >
                    {t("import.button")}
                  </Button>
                </div>
              </div>
            )}
          </div>
          {/* Bottom drawer (UI_GUIDE §5): Spectra, exploration Plots (T6.11a) and Jobs. */}
          <div className="bg-background flex shrink-0 flex-col border-t">
            <div className="bg-surface flex h-8 items-center justify-between border-b px-2">
              <div
                role="tablist"
                aria-label={t("drawer.title")}
                className="flex h-full items-center gap-1"
              >
                {(["spectra", "plots"] as const).map((tab) => (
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
                {drawerTab === "spectra" ? (
                  <SpectraTab />
                ) : drawerTab === "plots" ? (
                  <PlotsTab />
                ) : (
                  <JobsPanel />
                )}
              </div>
            )}
          </div>
        </main>
        {/* A file read for another project is not shown: its import id died with that project. */}
        {pending !== null && pending.projectId === projectId ? (
          <ImportPanel key={pending.preview.import_id} pending={pending} />
        ) : predictOpen && projectId !== undefined ? (
          <PredictPanel projectId={projectId} />
        ) : (
          <InspectorDock focusSignal={focusInspector} />
        )}
      </div>
    </div>
  );
}
