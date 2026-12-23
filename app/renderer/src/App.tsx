// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/App.tsx — main window: accent TitleBar, streamlined TopBar, block library,
// morphing canvas tabs, canvas with the floating Right drawer and Block panel, bottom drawer
// (Spectra, Plots, Figure, Jobs).
import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "./api/errorText";
import { CanvasTabs } from "./canvas/CanvasTabs";
import { SkeletonCanvas } from "./canvas/SkeletonCanvas";
import { StartScreen } from "./canvas/StartScreen";
import { usePortTypes } from "./canvas/usePortTypes";
import {
  closeChangeDataSource,
  closeImport,
  importFile,
  openChangeDataSource,
  openImportModal,
  useDataSourceChange,
  useImport,
} from "./data/importData";
import { ImportPanel } from "./data/ImportPanel";
import { useDrawer } from "./drawer/drawerState";
import { blockName, useSelectedNode } from "./drawer/nodes";
import { RightDrawer } from "./drawer/RightDrawer";
import { ChangeDataSourceModal } from "./inspector/ChangeDataSourceModal";
import { JobsPanel } from "./jobs/JobsPanel";
import { useLearn } from "./learn/state";
import { BlockLibrary } from "./library/BlockLibrary";
import { LIBRARY_SEARCH_ID } from "./library/dragType";
import { useBlocks } from "./library/useBlocks";
import { BlockPanel } from "./panel/BlockPanel";
import { usePanel } from "./panel/panelState";
import { closePopOut, popOut, usePopoutHost } from "./panel/popoutLink";
import { RegionCard } from "./panel/RegionCard";
import { useJobSize } from "./panel/useJobSize";
import { FigureComposerTab } from "./plots/FigureComposerTab";
import { useFigureComposer } from "./plots/figureComposer";
import { PlotsTab } from "./plots/PlotsTab";
import { SpectraTab } from "./plots/SpectraTab";
import {
  EXPORTABLE_MODEL_BLOCKS,
  resetPredict,
  saveModelPackage,
  usePredict,
} from "./predict/predictData";
import { PredictPanel } from "./predict/PredictPanel";
import { useSettingsSync } from "./settings/appSettings";
import { useDiagnosticsContext } from "./settings/diagnosticsContext";
import { UpdateNotice } from "./settings/UpdateNotice";
import { useCanvasView } from "./state/canvasView";
import { registerCommandHandler, useMenuCommandBridge } from "./state/commands";
import { dismissEngineNotice, useEngineRecovery, useEngineStatus } from "./state/engineStatus";
import { useExecution } from "./state/execution";
import { addSmart, usePipeline } from "./state/pipeline";
import { useProject } from "./state/project";
import { useEngineEvents, useRun } from "./state/run";
import { syncTabs, useTabs } from "./state/tabs";
import { Button } from "./ui/Button";
import { TitleBar } from "./ui/shell/TitleBar";
import { TopBar } from "./ui/shell/TopBar";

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

/** The windows about data. They stay outside focus mode's rules: `Ctrl/⌘+I` works there too. */
function DataWindows({ projectId }: { projectId: string }) {
  const pending = useImport((s) => s.pending);
  const { nodeId, opener } = useDataSourceChange();
  const block = usePipeline((s) => s.nodes.find((n) => n.id === nodeId));
  return (
    <>
      {/* A file read for another project is not shown: its import id died with that project. */}
      {pending !== null && pending.projectId === projectId && (
        <ImportPanel key={pending.preview.import_id} pending={pending} />
      )}
      {block !== undefined && (
        <ChangeDataSourceModal
          open
          nodeId={block.id}
          currentDatasetId={String(block.data.params?.["dataset_id"] ?? "")}
          projectId={projectId}
          onClose={closeChangeDataSource}
          onImportNew={(targetNodeId) => {
            closeChangeDataSource();
            void openImportModal({ projectId, targetNodeId, opener });
          }}
        />
      )}
    </>
  );
}

/** Shows the docs of a block in the Right drawer. */
function openDocs(blockId: string): void {
  useLearn.getState().openLearn(blockId);
}

/** A canvas narrower than this (Tailwind's `@2xl`) has no room for the panel beside the drawer, rem. */
const BOTH_CARDS_REM = 42;

/**
 * The cards that float over the canvas: the Block panel at the bottom centre (or the settings of a
 * selected group or frame) and the Right drawer. They never move or resize the graph.
 */
function CanvasCards({ focusMode }: { focusMode: boolean }) {
  const hasProject = useProject((s) => s.project !== null);
  const node = useSelectedNode();
  const region = useCanvasView((s) => s.region);
  const noBlock = usePipeline((s) => !s.nodes.some((n) => n.selected === true));
  const drawerOpen = useDrawer((s) => s.open) && !focusMode;
  const showRegion = !focusMode && region !== null && noBlock;
  const jobSize = useJobSize(usePanel((s) => s.nodeId));
  const cards = useRef<HTMLDivElement>(null);
  usePopoutHost();

  const isNarrow = useEffectEvent(() => {
    const width = cards.current?.parentElement?.clientWidth ?? 0; // 0: not laid out
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return width > 0 && width < BOTH_CARDS_REM * rem;
  });
  // On a narrow canvas the card opened last takes the place of the other one.
  useEffect(() => {
    const stops = [
      usePanel.subscribe((now, before) => {
        if (now.open && !before.open && !now.poppedOut && isNarrow()) useDrawer.getState().close();
      }),
      useDrawer.subscribe((now, before) => {
        if (!now.open || before.open || usePanel.getState().poppedOut) return;
        if (isNarrow()) usePanel.getState().closePanel();
      }),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, []);

  // Every "Learn more" of the app asks through `useLearn`; the docs are a tab of the drawer.
  useEffect(
    () =>
      useLearn.subscribe((now, before) => {
        if (now.openSignal <= before.openSignal) return;
        useCanvasView.getState().setFocusMode(false);
        useDrawer.getState().openTab("docs");
      }),
    [],
  );
  // The region's settings take the panel's place; a panel in its own window stays.
  useEffect(() => {
    if (!showRegion) return;
    if (!usePanel.getState().poppedOut) usePanel.getState().closePanel();
    if (isNarrow()) useDrawer.getState().close();
  }, [showRegion]);

  const canPopOut = hasProject && window.vibechem?.openPopout !== undefined;
  return (
    <>
      {/* Beside the drawer (its 23.75rem and margins) or its icon strip, never under it. */}
      <div
        ref={cards}
        className={`pointer-events-none absolute inset-y-0 left-0 ${
          drawerOpen ? "right-[24.5rem] @max-2xl/canvas:hidden" : focusMode ? "right-0" : "right-14"
        }`}
      >
        {showRegion ? (
          <RegionCard region={region} />
        ) : (
          <BlockPanel
            jobSize={jobSize}
            onOpenDocs={openDocs}
            onPopOut={canPopOut ? (nodeId) => void popOut("panel", nodeId) : undefined}
          />
        )}
      </div>
      <RightDrawer
        hidden={focusMode}
        onPopOut={canPopOut ? (tab) => void popOut(tab, node?.id) : undefined}
        onBringBack={closePopOut}
      />
    </>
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
  const projectId = useProject((s) => s.project?.project_id);
  // The project's pipelines are the tabs; opening or creating a project loads them.
  useEffect(() => {
    void syncTabs();
    closeImport(); // the engine drops an unfinished import when its project closes
    closeChangeDataSource();
    resetPredict(); // predictions belong to the project that ran them
    useFigureComposer.getState().reset(); // figure panels belong to the project that made them
  }, [projectId]);
  const blocks = useBlocks().data;
  const compatibility = usePortTypes().data?.compatibility ?? [];
  const isEmpty = usePipeline((s) => s.nodes.length === 0 && s.execGroups.length === 0);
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
  const [showLibrary, setShowLibrary] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<"spectra" | "plots" | "figure" | "jobs">("spectra");
  const [drawerHeight, setDrawerHeight] = useState<number | null>(readDrawerHeight);
  const drawerPanelRef = useRef<HTMLDivElement>(null);
  const figureTab = useRef<HTMLButtonElement>(null);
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
  useMenuCommandBridge();
  useEffect(() => {
    const cleanups = [
      registerCommandHandler("view.toggle_library", () => {
        setShowLibrary((open) => !open);
      }),
      registerCommandHandler("view.toggle_drawer", () => {
        setDrawerOpen((open) => !open);
      }),
      registerCommandHandler("edit.find_block", () => {
        useCanvasView.getState().setFocusMode(false);
        setShowLibrary(true);
        window.requestAnimationFrame(() => {
          const input = document.getElementById(LIBRARY_SEARCH_ID);
          if (input instanceof HTMLInputElement) {
            input.focus();
            input.select();
          }
        });
      }),
      registerCommandHandler("edit.settings", () => {
        const button = document.querySelector<HTMLButtonElement>(
          `button[aria-label="${CSS.escape(t("settings.title"))}"]`,
        );
        button?.click();
        button?.focus();
      }),
    ];
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [t]);
  // File → Export: figures are put together in their tab.
  useEffect(
    () =>
      registerCommandHandler("file.export_figure", () => {
        useCanvasView.getState().setFocusMode(false);
        setDrawerTab("figure");
        setDrawerOpen(true);
        window.requestAnimationFrame(() => {
          figureTab.current?.focus();
        });
      }),
    [],
  );
  // A model is exported from its block, so the command is there while one is selected.
  const selected = useSelectedNode();
  const isExportable = selected !== undefined && EXPORTABLE_MODEL_BLOCKS.has(selected.data.blockId);
  const modelId = isExportable ? selected.id : undefined;
  const modelName = isExportable ? blockName(selected, t) : "";
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id);
  useEffect(() => {
    if (modelId === undefined || projectId === undefined || pipelineId === undefined) return;
    return registerCommandHandler("file.export_model", () => {
      saveModelPackage({
        projectId,
        pipelineId,
        nodeId: modelId,
        suggestedName: modelName,
        dialogTitle: t("predict.save_title"),
      }).catch((error: unknown) => {
        useExecution.setState({ error: error instanceof Error ? error : new Error(String(error)) });
      });
    });
  }, [modelId, modelName, projectId, pipelineId, t]);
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
      <header className="shrink-0">
        <TitleBar />
        <TopBar
          onOpenJobs={() => {
            setDrawerTab("jobs");
            setDrawerOpen(true);
          }}
        />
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
        {!focusMode && showLibrary && (
          <BlockLibrary
            onAdd={(blockId) => {
              addSmart(blockId, {
                blocks: blocks ?? [],
                compatibility,
                center: useCanvasView.getState().center?.(),
              });
            }}
          />
        )}
        <main className="flex min-w-0 flex-1 flex-col">
          <CanvasTabs />
          <div className="@container/canvas relative min-h-48 flex-1">
            <SkeletonCanvas
              onOpenChangeDataSource={projectId === undefined ? undefined : openChangeDataSource}
            />
            {pending === null && isEmpty && (
              <StartScreen
                projectId={projectId}
                importError={
                  emptyImportError?.projectId === projectId
                    ? (emptyImportError?.error ?? null)
                    : null
                }
                onImport={() => {
                  if (projectId !== undefined) doImport(projectId);
                }}
              />
            )}
            <CanvasCards focusMode={focusMode} />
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
              <div className="bg-surface flex min-h-10 shrink-0 items-center justify-between border-b px-2">
                <div
                  role="tablist"
                  aria-label={t("drawer.title")}
                  className="flex h-full items-center gap-1"
                >
                  {(["spectra", "plots", "figure"] as const).map((tab) => (
                    <button
                      key={tab}
                      ref={tab === "figure" ? figureTab : undefined}
                      type="button"
                      role="tab"
                      aria-selected={drawerTab === tab}
                      onClick={() => {
                        setDrawerTab(tab);
                        setDrawerOpen(true);
                      }}
                      className={`focus-visible:outline-focus -mb-px inline-flex h-full cursor-pointer items-center border-b-2 px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${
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
                    className={`focus-visible:outline-focus -mb-px inline-flex h-full cursor-pointer items-center gap-1.5 border-b-2 px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${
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
                  className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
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
                  // Until it is resized: as tall as its content, but the canvas keeps its room.
                  className={`overflow-y-auto ${drawerHeight === null ? "max-h-[35vh]" : ""}`}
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
        {/* Focus mode gives the canvas the whole workspace (TASKS.md T6.17a). */}
        {!focusMode && predictOpen && projectId !== undefined && (
          <PredictPanel projectId={projectId} />
        )}
      </div>
      {projectId !== undefined && <DataWindows projectId={projectId} />}
    </div>
  );
}
