// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/App.tsx — main window: top bar with New / Open project and the execution
// toolbar, block library, canvas, bottom drawer (Spectra, Jobs), Inspector dock.
import { useMutation } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronUp,
  FilePlus2,
  FileUp,
  FlaskConical,
  FolderOpen,
  ListOrdered,
  Maximize2,
  Minimize2,
  Workflow,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "./api/errorText";
import logoUrl from "./assets/logo.svg";
import { CanvasTabs } from "./canvas/CanvasTabs";
import { SkeletonCanvas } from "./canvas/SkeletonCanvas";
import { TemplateCards } from "./canvas/TemplateCards";
import { closeImport, importErrorText, importFile, useImport } from "./data/importData";
import { ImportPanel } from "./data/ImportPanel";
import { GuidedView } from "./guided/GuidedView";
import { InspectorDock } from "./inspector/InspectorDock";
import { ExecutionToolbar } from "./jobs/ExecutionToolbar";
import { JobsPanel } from "./jobs/JobsPanel";
import { ProgressPill } from "./jobs/ProgressPill";
import { ResourceMeter } from "./jobs/ResourceMeter";
import { useLearn } from "./learn/state";
import { BlockLibrary } from "./library/BlockLibrary";
import { FigureComposerTab } from "./plots/FigureComposerTab";
import { useFigureComposer } from "./plots/figureComposer";
import { PlotsTab } from "./plots/PlotsTab";
import { SpectraTab } from "./plots/SpectraTab";
import { resetPredict, togglePredict, usePredict } from "./predict/predictData";
import { PredictPanel } from "./predict/PredictPanel";
import { useSettingsSync } from "./settings/appSettings";
import { useDiagnosticsContext } from "./settings/diagnosticsContext";
import { SettingsMenu } from "./settings/SettingsMenu";
import { UpdateNotice } from "./settings/UpdateNotice";
import { useCanvasView } from "./state/canvasView";
import { dismissEngineNotice, useEngineRecovery, useEngineStatus } from "./state/engineStatus";
import { useExecution } from "./state/execution";
import { useLibraryPrefs } from "./state/libraryPrefs";
import { usePipeline } from "./state/pipeline";
import { newProject, openProject, useAutosave, useProject } from "./state/project";
import { useEngineEvents, useRun } from "./state/run";
import { syncTabs, useTabs } from "./state/tabs";
import { Button } from "./ui/Button";

/** Bottom-drawer height in px, remembered on this machine (R106 S4 (18)). */
const DRAWER_HEIGHT_KEY = "vibechem.drawerHeight";
const DRAWER_DEFAULT_HEIGHT = 240;
const DRAWER_MIN_HEIGHT = 140;

/** Upper bound for the drawer height (never below the minimum in a tiny window). */
function maxDrawerHeight(): number {
  return Math.max(DRAWER_MIN_HEIGHT, Math.round(window.innerHeight * 0.65));
}

/** Keep the drawer height between 140 px and 65 % of the window (R106 S4 (18)). */
function clampDrawerHeight(height: number): number {
  return Math.min(Math.max(height, DRAWER_MIN_HEIGHT), maxDrawerHeight());
}

/** The saved drawer height, or `null` to size naturally to the active tab's content. */
function readDrawerHeight(): number | null {
  try {
    const raw = window.localStorage.getItem(DRAWER_HEIGHT_KEY);
    if (raw === null) return null;
    const saved = Number.parseInt(raw, 10);
    return Number.isFinite(saved) ? clampDrawerHeight(saved) : null;
  } catch {
    return null;
  }
}

/** Remember the drawer height; storage failures never throw (as in `settings/theme.ts`). */
function saveDrawerHeight(height: number): void {
  try {
    window.localStorage.setItem(DRAWER_HEIGHT_KEY, String(height));
  } catch {
    // Private or broken storage: keep the in-memory value and carry on.
  }
}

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
  // R127 (a): the import/open error is dismissible and clears when a new action starts or the
  // project changes. A later save failure sits next to it, never hidden behind it, and both are
  // rendered in the language of the moment.
  const openErrorText =
    read.error !== null
      ? importErrorText(read.error, t)
      : pick.error !== null
        ? errorText(pick.error, t)
        : null;
  const saveErrorText = save === "failed" && error !== null ? errorText(error, t) : null;
  // `reset` of a mutation is stable: the callback changes identity only if the hook remounts.
  const { reset: resetRead } = read;
  const { reset: resetPick } = pick;
  const clearErrors = useCallback(() => {
    resetRead();
    resetPick();
  }, [resetRead, resetPick]);
  useEffect(() => {
    clearErrors(); // the errors of the old project are not this project's (R127 (a))
  }, [project?.project_id, clearErrors]);
  return (
    <div className="flex min-w-[11rem] flex-1 items-center gap-2">
      <span className="text-muted-foreground min-w-0 truncate">
        {project === null ? t("project.none") : project.name}
      </span>
      {save !== null && (
        <span role="status" className="text-muted-foreground text-xs truncate tabular-nums">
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
            clearErrors();
            pick.mutate(kind);
          }}
          className="w-8 shrink-0 justify-center px-0"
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
          if (project !== null) {
            clearErrors();
            read.mutate(project.project_id);
          }
        }}
        className="w-8 shrink-0 justify-center px-0"
      >
        <FileUp aria-hidden size={16} />
      </Button>
      <Button
        aria-label={t("predict.button")}
        aria-pressed={predictOpen}
        title={t(project === null ? "predict.button_disabled" : "predict.button")}
        disabled={project === null}
        onClick={togglePredict}
        className={`w-8 shrink-0 justify-center px-0 ${
          predictOpen ? "border-primary bg-surface-2 text-foreground" : ""
        }`}
      >
        <FlaskConical aria-hidden size={16} />
      </Button>
      {openErrorText !== null && (
        <p
          role="alert"
          title={openErrorText}
          className="text-state-error flex min-w-0 items-center"
        >
          <span className="truncate">{openErrorText}</span>
          <Button onClick={clearErrors} className="shrink-0 px-2">
            {t("engine.dismiss")}
          </Button>
        </p>
      )}
      {saveErrorText !== null && (
        <p role="alert" title={saveErrorText} className="text-state-error truncate">
          {saveErrorText}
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
  const refusalKey = useExecution((s) => s.refusalKey);
  const requestFocusNode = useExecution((s) => s.requestFocusNode);
  const projectId = useProject((s) => s.project?.project_id);
  // The project's pipelines are the tabs; opening or creating a project loads them.
  useEffect(() => {
    void syncTabs();
    closeImport(); // the engine drops an unfinished import when its project closes
    resetPredict(); // predictions belong to the project that ran them
    useFigureComposer.getState().reset(); // figure panels belong to the project that made them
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
  const focusMode = useCanvasView((s) => s.focusMode);
  const mode = useCanvasView((s) => s.mode);
  const guided = mode === "guided";
  const [focusInspector, setFocusInspector] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<"spectra" | "plots" | "figure" | "jobs">("spectra");
  const [drawerHeight, setDrawerHeight] = useState<number | null>(readDrawerHeight);
  const drawerPanelRef = useRef<HTMLDivElement>(null);
  const drawerDrag = useRef<{ startY: number; startHeight: number } | null>(null);
  useEffect(() => {
    if (drawerHeight !== null) saveDrawerHeight(drawerHeight);
  }, [drawerHeight]);
  const currentDrawerHeight = () =>
    drawerHeight ??
    (drawerPanelRef.current !== null && drawerPanelRef.current.offsetHeight > 0
      ? drawerPanelRef.current.offsetHeight
      : DRAWER_DEFAULT_HEIGHT);
  useEngineEvents();
  useEngineRecovery();
  useSettingsSync(); // the saved theme and tips reach the engine at start and after restarts
  useDiagnosticsContext();
  const activeJobs = useRun(
    (s) =>
      Object.values(s.jobs).filter(
        (j) => j.status === "queued" || j.status === "running" || j.status === "cancelling",
      ).length,
  );
  // R101 (h): the alert bar also carries the visible reason a Run did nothing.
  const banner =
    headerError !== null ? errorText(headerError, t) : refusalKey !== null ? t(refusalKey) : null;

  return (
    <div className="flex h-screen flex-col">
      {/* `gap-2 px-3` and the truncating slots keep every top-bar control inside 800 px (R101 (i)).
          At 640 CSS px (200 % zoom) the bar wraps to a second row instead of overlapping and
          hides the secondary meters below 960 px (R127 (c)). */}
      <header className="bg-surface flex h-auto min-h-12 shrink-0 flex-wrap items-center gap-2 border-b px-3">
        <h1 className="flex shrink-0 items-center gap-1.5 text-sm font-semibold">
          <img src={logoUrl} alt="" aria-hidden className="h-5 w-5 shrink-0" />
          {t("app.name")}
        </h1>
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
        <div className="ml-auto flex shrink-0 items-center justify-end gap-2">
          <ExecutionToolbar />
          <span aria-hidden className="bg-border hidden h-5 w-px min-[960px]:block" />
          <div className="hidden min-[960px]:flex">
            <ResourceMeter />
          </div>
          <div
            role="group"
            aria-label={t("guided.mode_label")}
            className="flex shrink-0 items-center gap-1"
          >
            <Button
              aria-pressed={mode === "canvas"}
              aria-label={t("guided.canvas")}
              title={t("guided.canvas")}
              onClick={() => {
                useCanvasView.getState().setMode("canvas");
              }}
              className={`size-8 justify-center px-0 ${
                mode === "canvas" ? "border-primary bg-surface-2 text-foreground" : ""
              }`}
            >
              <Workflow aria-hidden size={16} />
            </Button>
            <Button
              aria-pressed={mode === "guided"}
              aria-label={t("guided.guided")}
              title={t("guided.guided")}
              onClick={() => {
                useCanvasView.getState().setMode("guided");
              }}
              className={`size-8 justify-center px-0 ${
                mode === "guided" ? "border-primary bg-surface-2 text-foreground" : ""
              }`}
            >
              <ListOrdered aria-hidden size={16} />
            </Button>
          </div>
          <Button
            aria-pressed={focusMode}
            aria-label={t(focusMode ? "toolbar.focus_mode_exit" : "toolbar.focus_mode")}
            title={t(focusMode ? "toolbar.focus_mode_exit" : "toolbar.focus_mode")}
            onClick={() => {
              useCanvasView.getState().toggleFocusMode();
            }}
            className={`size-8 shrink-0 justify-center px-0 ${
              focusMode ? "border-primary bg-surface-2 text-foreground" : ""
            }`}
          >
            {focusMode ? <Minimize2 aria-hidden size={16} /> : <Maximize2 aria-hidden size={16} />}
          </Button>
          <SettingsMenu />
        </div>
      </header>
      <EngineNotice />
      {banner !== null && (
        <div
          role="alert"
          className="bg-surface text-state-error flex shrink-0 items-center justify-between gap-3 border-b px-4 py-1.5 text-xs"
        >
          <span>{banner}</span>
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
        {!focusMode && (
          <BlockLibrary
            onAdd={(blockId) => {
              add(blockId);
              useLibraryPrefs.getState().recordRecent(blockId);
            }}
          />
        )}
        <main className="flex min-w-0 flex-1 flex-col">
          <CanvasTabs />
          <div className="relative min-h-48 flex-1">
            {/* The canvas stays mounted in Guided mode (its window shortcuts keep working) but is
                hidden and inert; the mode is view state only (TASKS.md T6.16). */}
            <div className={guided ? "hidden" : "contents"} inert={guided}>
              <SkeletonCanvas
                onInspect={() => {
                  useLearn.getState().openInspector();
                  setFocusInspector((n) => n + 1);
                }}
              />
            </div>
            {guided && <GuidedView />}
            {projectId !== undefined && pending === null && nodeCount === 0 && (
              // Cards only on a canvas with no block at all: nothing can sit over a block.
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                <div className="pointer-events-auto flex max-h-full w-full max-w-3xl flex-col gap-4 overflow-y-auto">
                  <div className="bg-surface/90 flex flex-col items-center gap-3 rounded-lg border p-6 text-center">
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
                  <TemplateCards key={projectId} />
                </div>
              </div>
            )}
          </div>
          {/* Bottom drawer (UI_GUIDE §5): Spectra, exploration Plots (T6.11a), the Figure
              composer (T6.12b) and Jobs.
              Focus mode hides it; its height is remembered (R106 S4 (18)). */}
          {!focusMode && (
            <div className="bg-background relative flex shrink-0 flex-col border-t">
              {drawerOpen && (
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label={t("drawer.resize")}
                  aria-valuemin={DRAWER_MIN_HEIGHT}
                  aria-valuemax={maxDrawerHeight()}
                  aria-valuenow={drawerHeight ?? DRAWER_DEFAULT_HEIGHT}
                  tabIndex={0}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    // jsdom has no pointer capture; the drag still tracks on this element.
                    event.currentTarget.setPointerCapture?.(event.pointerId);
                    drawerDrag.current = {
                      startY: event.clientY,
                      startHeight: currentDrawerHeight(),
                    };
                  }}
                  onPointerMove={(event) => {
                    const drag = drawerDrag.current;
                    if (drag === null) return;
                    setDrawerHeight(
                      clampDrawerHeight(drag.startHeight + (drag.startY - event.clientY)),
                    );
                  }}
                  onPointerUp={(event) => {
                    drawerDrag.current = null;
                    event.currentTarget.releasePointerCapture?.(event.pointerId);
                  }}
                  onPointerCancel={(event) => {
                    drawerDrag.current = null;
                    event.currentTarget.releasePointerCapture?.(event.pointerId);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowUp") {
                      event.preventDefault();
                      setDrawerHeight(clampDrawerHeight(currentDrawerHeight() + 16));
                    } else if (event.key === "ArrowDown") {
                      event.preventDefault();
                      setDrawerHeight(clampDrawerHeight(currentDrawerHeight() - 16));
                    }
                  }}
                  className="hover:bg-focus/30 focus-visible:outline-focus absolute inset-x-0 -top-1.5 h-2 cursor-ns-resize focus-visible:outline-2 focus-visible:outline-offset-0"
                />
              )}
              <div className="bg-surface flex h-9 shrink-0 items-center justify-between border-b px-2">
                <div
                  role="tablist"
                  aria-label={t("drawer.title")}
                  className="flex h-full items-center gap-1"
                >
                  {(["spectra", "plots", "figure"] as const).map((tab) => (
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
                <div
                  ref={drawerPanelRef}
                  role="tabpanel"
                  className={drawerHeight === null ? undefined : "overflow-y-auto"}
                  style={
                    drawerHeight === null
                      ? undefined
                      : { height: `clamp(8.75rem, ${String(drawerHeight)}px, 65vh)` }
                  }
                >
                  {drawerTab === "spectra" ? (
                    <SpectraTab />
                  ) : drawerTab === "plots" ? (
                    <PlotsTab />
                  ) : drawerTab === "figure" ? (
                    <FigureComposerTab />
                  ) : (
                    <JobsPanel />
                  )}
                </div>
              )}
            </div>
          )}
        </main>
        {/* Focus mode gives the canvas the whole workspace (TASKS.md T6.17a). A file read for
            another project is not shown: its import id died with that project. */}
        {!focusMode &&
          (pending !== null && pending.projectId === projectId ? (
            <ImportPanel key={pending.preview.import_id} pending={pending} />
          ) : predictOpen && projectId !== undefined ? (
            <PredictPanel projectId={projectId} />
          ) : (
            <InspectorDock focusSignal={focusInspector} />
          ))}
      </div>
    </div>
  );
}
