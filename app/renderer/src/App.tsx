// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/App.tsx — main window: accent TitleBar, streamlined TopBar, block library,
// morphing canvas tabs, canvas with the floating Right drawer and Block panel, and the figure
// composer's dialog.
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Toaster, toast } from "sonner";

import type { ExampleDatasetId } from "./api/client";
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
import { useDatasets } from "./drawer/useDatasets";
import { HintPopup } from "./hints/HintPopup";
import { markUsed } from "./hints/hintsState";
import {
  activeProfileSettings,
  loadProfiles,
  useActiveProfileSettings,
} from "./hints/profilesState";
import { ChangeDataSourceModal } from "./inspector/ChangeDataSourceModal";
import { ArchiveNotice } from "./jobs/ArchiveNotice";
import { useLearn } from "./learn/state";
import { BlockLibrary } from "./library/BlockLibrary";
import { LIBRARY_SEARCH_ID } from "./library/dragType";
import { testTypeOf } from "./library/hiddenBlocks";
import { useBlocks } from "./library/useBlocks";
import { BlockPanel } from "./panel/BlockPanel";
import { usePanel } from "./panel/panelState";
import { closePopOut, popOut, usePopoutHost } from "./panel/popoutLink";
import { RegionCard } from "./panel/RegionCard";
import { addSelectedFigure } from "./plots/blockFigure";
import { FigureComposerModal } from "./plots/FigureComposerModal";
import { useFigureComposer } from "./plots/figureComposer";
import { REPORT_TYPES, type ReportType } from "./plots/reportExport";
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
import { useTheme } from "./settings/theme";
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
import { openProjectAt } from "./state/openAt";
import {
  addSmart,
  freshTestId,
  setValidationDefaults,
  testsOf,
  usePills,
  usePipeline,
  VALIDATION_BLOCK,
} from "./state/pipeline";
import { ensureProject, saveProject, useProject } from "./state/project";
import { openRecent, useRecents } from "./state/recents";
import { useCrashes, useEngineEvents, useRun } from "./state/run";
import { activate, syncTabs, useTabs } from "./state/tabs";
import { Button } from "./ui/Button";
import { TitleBar } from "./ui/shell/TitleBar";
import { barRowTop, TopBar } from "./ui/shell/TopBar";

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

const EXAMPLE_AXIS_UNIT: Partial<Record<ExampleDatasetId, "index" | "nm" | "cm-1">> = {
  general_table: "index",
  olive_oil_ftir: "cm-1",
  wheat_nir: "nm",
  polymer_raman: "cm-1",
  nir_transfer: "nm",
};

/** Help → Example datasets: ensure a project (or scratch), write the example, then open Import. */
async function openExample(id?: ExampleDatasetId): Promise<void> {
  const project = await ensureProject();
  const prepare = window.vibechem?.example?.prepare ?? window.vibechem?.exampleData;
  const path = await prepare?.(id);
  const axisUnit = EXAMPLE_AXIS_UNIT[id ?? "general_table"];
  if (path !== undefined) {
    await openImportModal({ projectId: project.project_id, paths: [path], axisUnit });
  }
}

/** The Help menu's command, so the Import menu and the start screen do the same as it. */
function onExampleData(id?: ExampleDatasetId): void {
  dispatchCommand("help.example_data", id === undefined ? undefined : { example: id });
}

/** Shows the docs of a block in the Right drawer. */
function openDocs(blockId: string): void {
  useLearn.getState().openLearn(blockId);
}

/**
 * Adds a test of the library to the selected Validation block, else to the only one; without one, a
 * new Validation block with this test is added as `place` says (state/pipeline.ts `addSmart`).
 */
function addTest(type: string, place: Parameters<typeof addSmart>[1]): void {
  const blocks = usePipeline.getState().nodes.filter((n) => n.data.blockId === VALIDATION_BLOCK);
  const target =
    blocks.find((n) => n.selected === true) ?? (blocks.length === 1 ? blocks[0] : undefined);
  const nodeId = target?.id ?? addSmart(VALIDATION_BLOCK, place);
  const tests = target === undefined ? [] : testsOf(target.data);
  const id = freshTestId(tests);
  const params = type === "kfold" ? { params: { k: 5 } } : {};
  usePipeline.getState().setTests(nodeId, [...tests, { id, type, ...params }]);
  usePills.setState({ focus: { nodeId, pillId: id } });
}

/**
 * The main process asks before the window closes on an untitled project with something in it; its
 * "Save" is done here.
 */
function useUnsavedScratchGuard(): void {
  const isScratch = useProject((s) => s.isScratch);
  const hasBlocks = usePipeline(
    (s) => s.nodes.length + s.execGroups.length + s.annotations.length > 0,
  );
  const moreTabs = useTabs((s) => s.all.length > 1);
  const hasData = (useDatasets().data?.length ?? 0) > 0;
  const unsaved = isScratch && (hasBlocks || moreTabs || hasData);
  useEffect(() => {
    window.vibechem?.project?.setUnsavedScratch?.(unsaved).catch((error: unknown) => {
      console.error("[project] the window does not know about the unsaved project", error);
    });
  }, [unsaved]);
  const { t } = useTranslation();
  useEffect(
    () =>
      window.vibechem?.project?.onSaveBeforeClose?.(async () => {
        try {
          await saveProject(t("project.pick_new"));
        } catch (error) {
          useExecution.setState({
            error: error instanceof Error ? error : new Error(String(error)),
          });
          return false;
        }
        const { project, isScratch: still } = useProject.getState();
        return project !== null && !still;
      }),
    [t],
  );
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
      {!focusMode && (
        <div
          ref={cards}
          className={`pointer-events-none absolute inset-y-0 left-0 ${
            drawerOpen
              ? "right-[24.5rem] lg:right-[29.75rem] @max-2xl/canvas:hidden"
              : "right-[3.5rem]"
          }`}
        >
          {showRegion ? (
            <RegionCard region={region} />
          ) : (
            <BlockPanel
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
      )}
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
async function restoreWork({ lastProjectPath, lastPipelineId }: RecoveryInfo): Promise<void> {
  if (lastProjectPath === null) return;
  if (!(await openProjectAt(lastProjectPath, { pipelineId: lastPipelineId }))) {
    throw new Error("kept the untitled project"); // the offer to restore stays
  }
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
  const compatibility = usePortTypes().data?.compatibility;
  const isEmpty = usePipeline((s) => s.nodes.length === 0 && s.execGroups.length === 0);
  const pending = useImport((s) => s.pending);
  const [emptyImportError, setEmptyImportError] = useState<{
    projectId: string;
    error: Error;
  } | null>(null);
  const theme = useTheme((s) => s.theme);
  const doImport = async () => {
    setEmptyImportError(null);
    try {
      const target = await ensureProject();
      await importFile(
        target.project_id,
        t("import.pick_title"),
        t("import.pick_filter"),
        "canvas",
        t("import.pick_all_files"),
      );
    } catch (error: unknown) {
      setEmptyImportError({
        projectId: useProject.getState().project?.project_id ?? "",
        error: error instanceof Error ? error : new Error(String(error)),
      });
    }
  };
  /**
   * Adds an entry of the library: a block, or a test of a Validation block. Always the same function
   * for the same blocks: a new one draws every row of the library again.
   */
  const onAdd = useCallback(
    (entryId: string) => {
      const addEntry = () => {
        const place = {
          blocks: blocks ?? [],
          compatibility: compatibility ?? [],
          center: useCanvasView.getState().center?.(),
        };
        const test = testTypeOf(entryId);
        if (test === null) addSmart(entryId, place);
        else addTest(test, place);
      };
      if (projectId !== undefined || window.vibechem?.project?.createScratch === undefined) {
        addEntry();
        return;
      }
      // The project comes first: made after the block, it would replace the canvas.
      ensureProject().then(addEntry, (error: unknown) => {
        useExecution.setState({ error: error instanceof Error ? error : new Error(String(error)) });
      });
    },
    [blocks, compatibility, projectId],
  );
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
  useUnsavedScratchGuard();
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
        useAllSettings.setState({ open: "top" });
      }),
      registerCommandHandler("file.switch_profile", () => {
        useAllSettings.setState({ open: "profile" });
      }),
      registerCommandHandler("file.open_recent", (context) => {
        const path = context?.path ?? useRecents.getState().projects[0];
        if (path !== undefined) return openRecent(path);
      }),
      registerCommandHandler("help.report_problem", () => {
        setProblemOpen(true);
      }),
    ];
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [t]);
  // Help → Example datasets works immediately, creating a scratch project if needed.
  useEffect(
    () =>
      registerCommandHandler("help.example_data", (context) => {
        void openExample(context?.example).catch((error: unknown) => {
          useExecution.setState({
            error: error instanceof Error ? error : new Error(String(error)),
          });
        });
      }),
    [],
  );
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
  // File → Export → Report: opens the report dialog with the profile's default file type.
  useEffect(
    () =>
      registerCommandHandler("file.export_report_html", () => {
        const preferred = activeProfileSettings()?.reports.choices["type"];
        setReportType(REPORT_TYPES.find((type) => type === preferred) ?? "html");
      }),
    [],
  );
  // A model is exported from its block once it has a stored result.
  const selected = useSelectedNode();
  const isExportable = selected !== undefined && EXPORTABLE_MODEL_BLOCKS.has(selected.data.blockId);
  const modelId = isExportable ? selected.id : undefined;
  const modelStored = useRun((s) =>
    modelId === undefined ? false : s.nodes[modelId]?.stored === true,
  );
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
    if (
      modelId === undefined ||
      !modelStored ||
      projectId === undefined ||
      pipelineId === undefined
    )
      return;
    return registerCommandHandler("file.export_model", () => {
      saveModelPackage({
        projectId,
        pipelineId,
        nodeId: modelId,
        suggestedName: modelName,
        dialogTitle: t("predict.save_title"),
      })
        .then((savedPath) => {
          if (savedPath !== null) toast.success(t("predict.saved_model", { file: savedPath }));
        })
        .catch((error: unknown) => {
          useExecution.setState({
            error: error instanceof Error ? error : new Error(String(error)),
          });
        });
    });
  }, [modelId, modelStored, modelName, projectId, pipelineId, t]);
  // R101 (h): the alert bar also carries the visible reason a Run did nothing.
  const banner =
    headerError !== null ? errorText(headerError, t) : refusalKey !== null ? t(refusalKey) : null;

  return (
    <div className="flex h-screen flex-col">
      <header className="relative shrink-0">
        <TitleBar />
        <TopBar
          onOpenJobs={openJobs}
          onExampleData={onExampleData}
          notices={
            <>
              <EngineNotice />
              <ArchiveNotice />
              <CrashRecoveryBanner onRestore={restoreWork} />
              <CrashedBlockNotice />
              {banner !== null && (
                <div
                  role="alert"
                  className="bg-surface text-state-error flex items-center justify-between gap-3 px-3 py-1"
                >
                  <span className="min-w-0 break-words">{banner}</span>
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
            </>
          }
        />
      </header>
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {!focusMode && showLibrary && <BlockLibrary onAdd={onAdd} />}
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
                  emptyImportError?.projectId === (projectId ?? "")
                    ? (emptyImportError?.error ?? null)
                    : null
                }
                onImport={() => {
                  void doImport();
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
      <Toaster
        position="top-center"
        offset={{ top: barRowTop() }}
        mobileOffset={{ top: barRowTop() }}
        theme={theme === "moonlight" ? "dark" : "light"}
        closeButton
      />
    </div>
  );
}
