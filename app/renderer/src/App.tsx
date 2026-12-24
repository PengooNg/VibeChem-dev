// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/App.tsx — main window: accent TitleBar, streamlined TopBar, block library,
// morphing canvas tabs, canvas with the floating Right drawer and Block panel, and the figure
// composer's dialog.
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { EngineRequestError, getEngineConnection, request } from "./api/client";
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
import { HintPopup } from "./hints/HintPopup";
import { markUsed } from "./hints/hintsState";
import { loadProfiles, useActiveProfileSettings } from "./hints/profilesState";
import { ChangeDataSourceModal } from "./inspector/ChangeDataSourceModal";
import { useLearn } from "./learn/state";
import { BlockLibrary } from "./library/BlockLibrary";
import { LIBRARY_SEARCH_ID } from "./library/dragType";
import { useBlocks } from "./library/useBlocks";
import { BlockPanel } from "./panel/BlockPanel";
import { usePanel } from "./panel/panelState";
import { closePopOut, popOut, usePopoutHost } from "./panel/popoutLink";
import { RegionCard } from "./panel/RegionCard";
import { useJobSize } from "./panel/useJobSize";
import { addSelectedFigure } from "./plots/blockFigure";
import { FigureComposerModal } from "./plots/FigureComposerModal";
import { useFigureComposer } from "./plots/figureComposer";
import type { ReportType } from "./plots/reportExport";
import { ReportExportModal } from "./plots/ReportExportModal";
import {
  EXPORTABLE_MODEL_BLOCKS,
  resetPredict,
  saveModelPackage,
  usePredict,
} from "./predict/predictData";
import { PredictPanel } from "./predict/PredictPanel";
import { useAllSettings, useSettingsSync } from "./settings/appSettings";
import { useDiagnosticsContext } from "./settings/diagnosticsContext";
import {
  CrashRecoveryBanner,
  EngineCrashNotice,
  type RecoveryInfo,
} from "./shell/CrashRecoveryBanner";
import { ReportProblemModal } from "./shell/ReportProblemModal";
import { UpdateNotice } from "./settings/UpdateNotice";
import { useCanvasView } from "./state/canvasView";
import { dispatchCommand, registerCommandHandler, useMenuCommandBridge } from "./state/commands";
import { dismissEngineNotice, useEngineRecovery, useEngineStatus } from "./state/engineStatus";
import { startRun, useExecution } from "./state/execution";
import { addSmart, setValidationDefaults, usePipeline } from "./state/pipeline";
import { flush, markSaved, useProject, validate } from "./state/project";
import { useCrashes, useEngineEvents } from "./state/run";
import { activate, syncTabs, useTabs } from "./state/tabs";
import { Button } from "./ui/Button";
import { TitleBar } from "./ui/shell/TitleBar";
import { TopBar } from "./ui/shell/TopBar";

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

/** Help → Example data: the example is written to disk, then imported like any other file. */
async function openExample(projectId: string): Promise<void> {
  const path = await window.vibechem?.exampleData?.();
  if (path !== undefined) await openImportModal({ projectId, paths: [path] });
}

/** The Help menu's command, so the Import menu and the start screen do the same as it. */
function onExampleData(): void {
  dispatchCommand("help.example_data");
}

/** Shows the docs of a block in the Right drawer. */
function openDocs(blockId: string): void {
  useLearn.getState().openLearn(blockId);
}

/** The runs are listed under the CPU · RAM button of the top bar: open it. */
function openJobs(): void {
  document
    .querySelector<HTMLButtonElement>(
      '[data-testid="resource-meter"] button[aria-expanded="false"]',
    )
    ?.click();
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
      {/* Beside the drawer (its 23.75rem, 29rem on wide screens, and margins) or its icon strip, never under it. */}
      <div
        ref={cards}
        className={`pointer-events-none absolute inset-y-0 left-0 ${
          drawerOpen
            ? "right-[24.5rem] lg:right-[29.75rem] @max-2xl/canvas:hidden"
            : focusMode
              ? "right-0"
              : "right-14"
        }`}
      >
        {showRegion ? (
          <RegionCard region={region} />
        ) : (
          <BlockPanel
            jobSize={jobSize}
            onOpenDocs={openDocs}
            onPopOut={
              canPopOut
                ? (nodeId) => {
                    markUsed("drag_plot_out");
                    void popOut("panel", nodeId);
                  }
                : undefined
            }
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

/** Opens the project and pipeline of a crashed session again (main/crashRecovery.ts). */
async function restoreWork({ lastProjectPath: path, lastPipelineId }: RecoveryInfo): Promise<void> {
  if (path === null) return;
  const c = await getEngineConnection();
  if (useProject.getState().project !== null) await flush(); // keep what was drawn meanwhile
  useProject.setState({ project: null, save: null, error: null, checked: null });
  const open = () => request(c, "post", "/api/v1/projects/open", { body: { path } });
  const project = await open().catch(async (error: unknown) => {
    const problem = error instanceof EngineRequestError ? error.problem : undefined;
    const id = problem?.code === "PROJECT_ALREADY_OPEN" ? problem.params["project_id"] : undefined;
    if (typeof id !== "string") throw error;
    const at = { path: { project_id: id } };
    // After a reload of the window the engine still holds the project; closing it would cancel
    // its runs.
    const held = await request(c, "get", "/api/v1/projects/{project_id}", at);
    if (held.path === path) return held;
    await request(c, "post", "/api/v1/projects/{project_id}/close", at);
    return open();
  });
  const at = { project_id: project.project_id };
  const { pipelines } = await request(c, "get", "/api/v1/projects/{project_id}/pipelines", {
    path: at,
  });
  const last = pipelines.find((p) => p.pipeline_id === lastPipelineId) ?? pipelines[0];
  if (last !== undefined) {
    const doc = await request(c, "get", "/api/v1/projects/{project_id}/pipelines/{pipeline_id}", {
      path: { ...at, pipeline_id: last.pipeline_id },
    });
    usePipeline.getState().load(doc);
    markSaved();
  }
  useProject.setState({ project, save: "saved" });
  await validate();
}

/** The block that was running when the engine stopped, and the way to run it again. */
function CrashedBlockNotice() {
  const crash = useCrashes((s) => s.crash);
  const dismiss = () => {
    useCrashes.setState({ crash: null });
  };
  const runAgain = async (nodeId: string, pipelineId: string) => {
    // Node ids repeat between pipelines: show the block's own one first.
    if (useTabs.getState().all.some((tab) => tab.pipeline_id === pipelineId)) {
      await activate(pipelineId);
    }
    if (usePipeline.getState().meta?.pipeline_id === pipelineId) {
      await startRun({ targets: [nodeId], lane: "manual" });
    }
  };
  return (
    <EngineCrashNotice
      crash={crash}
      onDismiss={dismiss}
      onRunAgain={(nodeId) => {
        dismiss();
        if (crash !== null) void runAgain(nodeId, crash.pipelineId);
      }}
    />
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
  const [figureOpen, setFigureOpen] = useState(false);
  const [problemOpen, setProblemOpen] = useState(false);
  /** The report dialog, open with this file type chosen. */
  const [reportType, setReportType] = useState<ReportType | null>(null);
  // At start, so the active profile's settings apply, and its hints before the first one could show.
  useEffect(() => {
    void loadProfiles();
  }, []);
  // A new Validation block starts with the active profile's folds.
  const validationDefaults = useActiveProfileSettings()?.validation;
  useEffect(() => {
    setValidationDefaults(validationDefaults);
  }, [validationDefaults]);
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
        const { tab, toggleTab } = useDrawer.getState();
        toggleTab(tab); // the floating Right drawer is the only drawer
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
      registerCommandHandler("file.switch_profile", () => {
        useAllSettings.setState({ open: "profile" });
      }),
      registerCommandHandler("help.report_problem", () => {
        setProblemOpen(true);
      }),
    ];
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [t]);
  // Help → Example data needs a project to import into.
  useEffect(() => {
    if (projectId === undefined) return;
    return registerCommandHandler("help.example_data", () => openExample(projectId));
  }, [projectId]);
  // File → Export: figures are put together in their dialog, starting with the selected plot.
  const queries = useQueryClient();
  useEffect(
    () =>
      registerCommandHandler("file.export_figure", () => {
        setFigureOpen(true);
        return addSelectedFigure(queries, t);
      }),
    [queries, t],
  );
  // File → Export → Report: both entries open the report dialog, with their file type chosen.
  useEffect(() => {
    const cleanups = (["html", "pdf"] as const).map((type) =>
      registerCommandHandler(`file.export_report_${type}`, () => {
        setReportType(type);
      }),
    );
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, []);
  // A model is exported from its block, so the command is there while one is selected.
  const selected = useSelectedNode();
  const isExportable = selected !== undefined && EXPORTABLE_MODEL_BLOCKS.has(selected.data.blockId);
  const modelId = isExportable ? selected.id : undefined;
  const modelName = isExportable ? blockName(selected, t) : "";
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id);
  // Where the user is, for the offer to restore after a crash.
  const projectPath = useProject((s) => s.project?.path ?? null);
  useEffect(() => {
    window.vibechem
      ?.setRecoveryPlace?.({
        lastProjectPath: projectPath,
        lastPipelineId: projectPath === null ? null : (pipelineId ?? null),
      })
      ?.catch((error: unknown) => {
        console.error("[recovery] place not saved", error);
      });
  }, [projectPath, pipelineId]);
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
  // R101 (h): the alert bar also carries the visible reason a Run did nothing.
  const banner =
    headerError !== null ? errorText(headerError, t) : refusalKey !== null ? t(refusalKey) : null;

  return (
    <div className="flex h-screen flex-col">
      <header className="shrink-0">
        <TitleBar />
        <TopBar onOpenJobs={openJobs} onExampleData={onExampleData} />
      </header>
      <EngineNotice />
      <CrashRecoveryBanner onRestore={restoreWork} />
      <CrashedBlockNotice />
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
                onExampleData={onExampleData}
              />
            )}
            <CanvasCards focusMode={focusMode} />
          </div>
        </main>
        {/* Focus mode gives the canvas the whole workspace (TASKS.md T6.17a). */}
        {!focusMode && predictOpen && projectId !== undefined && (
          <PredictPanel projectId={projectId} />
        )}
      </div>
      {projectId !== undefined && <DataWindows projectId={projectId} />}
      <FigureComposerModal
        open={figureOpen}
        onClose={() => {
          setFigureOpen(false);
        }}
      />
      <ReportProblemModal
        open={problemOpen}
        onClose={() => {
          setProblemOpen(false);
        }}
      />
      <ReportExportModal
        open={reportType !== null}
        initialType={reportType ?? "html"}
        onClose={() => {
          setReportType(null);
        }}
        text={{
          title: t("report_export.title"),
          scope: t("report_export.scope"),
          project: t("report_export.project"),
          selected: t("report_export.selected"),
          form: t("report_export.form"),
          full: t("report_export.full"),
          methods: t("report_export.methods"),
          warnings: t("report_export.warnings"),
          tables: t("report_export.tables"),
          figures: t("report_export.figures"),
        }}
      />
      <HintPopup />
    </div>
  );
}
