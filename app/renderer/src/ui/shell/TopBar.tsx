// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/shell/TopBar.tsx — the bar under the title bar (DC-14, plan_phase7.md §2.2):
// Import data, Open, Save & Export; the progress pill; Auto-run, Run/Stop, CPU · RAM, Settings.
// It also autosaves the canvas and shows what went wrong with a project or import action.
import { useMutation } from "@tanstack/react-query";
import { FileUp, FolderOpen, Save } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { importErrorText, importFile } from "@/data/importData";
import { useStopAutoRunHint } from "@/hints/useHintTriggers";
import { ExecutionToolbar } from "@/jobs/ExecutionToolbar";
import { ProgressPill } from "@/jobs/ProgressPill";
import { ResourceMeter } from "@/jobs/ResourceMeter";
import { togglePredict, usePredict } from "@/predict/predictData";
import { SettingsMenu } from "@/settings/SettingsMenu";
import { selectedTargets, useCanvasView } from "@/state/canvasView";
import { type CommandId, COMMANDS, dispatchCommand, useCommandHandled } from "@/state/commands";
import { useExecution } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { flush, newProject, openProject, useAutosave, useProject } from "@/state/project";
import { useRun } from "@/state/run";
import { Button } from "@/ui/Button";
import { SplitButton } from "@/ui/SplitButton";

/** "Stopped. Auto-run is now off.", until it is dismissed or Auto-run is on again. */
export function AutoRunStoppedBanner() {
  const { t } = useTranslation();
  const shown = useExecution((s) => s.stoppedAutoRunNotice);
  if (!shown) return null;
  const { setAutoRunEnabled, dismissStoppedNotice } = useExecution.getState();
  return (
    <div
      role="status"
      className="bg-surface flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1 text-xs"
    >
      <span className="mr-auto">
        {t("execution.stopped_notice", { defaultValue: "Stopped. Auto-run is now off." })}
      </span>
      <Button
        onClick={() => {
          setAutoRunEnabled(true);
        }}
      >
        {t("execution.turn_back_on", { defaultValue: "Turn back on" })}
      </Button>
      <Button onClick={dismissStoppedNotice}>{t("engine.dismiss")}</Button>
    </div>
  );
}

export interface TopBarProps {
  /** Show the Jobs list (a click on the progress pill). */
  onOpenJobs: () => void;
  /** Open the example data; the menu item is disabled without it. */
  onExampleData?: () => void;
}

/** A menu item that cannot run now says why. */
const blocked = (reason: string | null) =>
  reason === null ? {} : { disabled: true, disabledReason: reason };

const shortcutOf = (id: CommandId) => {
  const shortcut = COMMANDS[id].shortcut?.display;
  return shortcut === undefined ? {} : { shortcut };
};

export function TopBar({ onOpenJobs, onExampleData }: TopBarProps) {
  const { t } = useTranslation();
  const { project, save, error: saveError } = useProject();
  const meta = usePipeline((s) => s.meta);
  const nodes = usePipeline((s) => s.nodes);
  const groups = usePipeline((s) => s.groups);
  const frames = usePipeline((s) => s.frames);
  const region = useCanvasView((s) => s.region);
  const nodeStates = useRun((s) => s.nodes);
  const predictOpen = usePredict((s) => s.open);
  const requestFocusNode = useExecution((s) => s.requestFocusNode);
  const importButton = useRef<HTMLButtonElement>(null);
  const runTools = useRef<HTMLDivElement>(null);
  useStopAutoRunHint(runTools);
  useAutosave();
  // App gives these two their action: a model only while a model block is selected.
  const canExportModel = useCommandHandled("file.export_model");
  const canExportFigure = useCommandHandled("file.export_figure");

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
  const write = useMutation({ mutationFn: flush });

  // R127 (a): the error of an action is dismissible and clears when a new one starts or the project
  // changes. A save failure sits next to it, never hidden behind it.
  const { reset: resetPick } = pick;
  const { reset: resetRead } = read;
  const { reset: resetWrite } = write;
  const clearErrors = useCallback(() => {
    resetPick();
    resetRead();
    resetWrite();
  }, [resetPick, resetRead, resetWrite]);
  const projectId = project?.project_id;
  useEffect(() => {
    clearErrors();
  }, [projectId, clearErrors]);
  const saveErrorText = save === "failed" && saveError !== null ? errorText(saveError, t) : null;
  const actionError = pick.error ?? (saveErrorText === null ? write.error : null);
  const actionErrorText =
    read.error !== null
      ? importErrorText(read.error, t)
      : actionError !== null
        ? errorText(actionError, t)
        : null;

  const pickProject = (kind: "new" | "open") => {
    clearErrors();
    pick.mutate(kind);
  };
  const importData = () => {
    if (projectId === undefined) return;
    clearErrors();
    // Cancelling the import gives the focus back to what has it now: never a closing menu's item.
    importButton.current?.focus();
    read.mutate(projectId);
  };
  const savePipeline = () => {
    clearErrors();
    write.mutate();
  };

  const targets = selectedTargets(nodes, groups, frames, region);
  const [target] = targets;
  const reportReady =
    targets.length === 1 && target !== undefined && nodeStates[target]?.state === "done";
  const noProject = project === null ? t("execution.refuse.no_project") : null;
  const noPipeline = meta === null ? t("execution.refuse.no_project") : noProject;
  const noBlocks = noPipeline ?? (nodes.length === 0 ? t("execution.refuse.empty_pipeline") : null);
  const noReport = noPipeline ?? (reportReady ? null : t("toolbar.report_disabled"));

  return (
    <>
      {/* The bar wraps to a second row rather than clip a button (R101 (i), R127 (c)). */}
      <div className="bg-surface flex min-h-11 shrink-0 flex-wrap items-center gap-1.5 border-b px-2 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <SplitButton
            ref={importButton}
            variant="primary"
            title={project === null ? t("import.button_disabled") : undefined}
            disabled={project === null || read.isPending}
            onClick={importData}
            menuLabel={t("topbar.import_menu", { defaultValue: "More ways to bring in data" })}
            items={[
              {
                label: t("topbar.import_files", { defaultValue: "Import files…" }),
                ...shortcutOf("file.import_data"),
                ...blocked(noProject),
                onSelect: importData,
              },
              {
                label: predictOpen
                  ? t("predict.close")
                  : t("topbar.apply_model", { defaultValue: "Apply a saved model (.vcm)" }),
                ...blocked(noProject),
                onSelect: togglePredict,
              },
              {
                label: t("app_menu.example_data", { defaultValue: "Example data" }),
                separator: true,
                ...blocked(
                  onExampleData === undefined
                    ? t("topbar.not_available", { defaultValue: "Not available yet" })
                    : null,
                ),
                onSelect: () => onExampleData?.(),
              },
            ]}
          >
            <FileUp aria-hidden size={16} />
            {t("import.button")}
          </SplitButton>
          <SplitButton
            aria-label={t("project.open")}
            title={t("project.open")}
            disabled={pick.isPending}
            onClick={() => {
              pickProject("open");
            }}
            menuLabel={t("topbar.open_menu", { defaultValue: "More project options" })}
            menuDisabled={pick.isPending}
            items={[
              {
                label: t("project.open"),
                ...shortcutOf("file.open_project"),
                onSelect: () => {
                  pickProject("open");
                },
              },
              {
                label: t("project.new"),
                ...shortcutOf("file.new_project"),
                onSelect: () => {
                  pickProject("new");
                },
              },
            ]}
          >
            <FolderOpen aria-hidden size={16} />
            {t("topbar.open", { defaultValue: "Open" })}
          </SplitButton>
          <SplitButton
            title={noPipeline ?? undefined}
            disabled={noPipeline !== null || write.isPending}
            onClick={savePipeline}
            menuLabel={t("topbar.save_menu", { defaultValue: "Save and export options" })}
            items={[
              {
                label: t("app_menu.save", { defaultValue: "Save" }),
                ...shortcutOf("file.save"),
                ...blocked(noPipeline),
                onSelect: savePipeline,
              },
              {
                label: t("topbar.save_copy", { defaultValue: "Save project copy (.vcz)" }),
                ...shortcutOf("file.save_as"),
                ...blocked(noProject),
                onSelect: () => dispatchCommand("file.save_as"),
              },
              {
                label: t("toolbar.export_pipeline"),
                separator: true,
                ...blocked(noPipeline),
                onSelect: () => dispatchCommand("file.export_pipeline"),
              },
              {
                label: t("topbar.export_python", { defaultValue: "Export Python script (.py)" }),
                ...blocked(noBlocks),
                onSelect: () => dispatchCommand("file.export_python"),
              },
              {
                label: t("toolbar.export_report_html_title"),
                ...blocked(noReport),
                onSelect: () => dispatchCommand("file.export_report_html"),
              },
              {
                label: t("toolbar.export_report_pdf_title"),
                ...blocked(noReport),
                onSelect: () => dispatchCommand("file.export_report_pdf"),
              },
              {
                label: t("app_menu.export_model"),
                separator: true,
                ...blocked(noPipeline ?? (canExportModel ? null : t("predict.no_model"))),
                onSelect: () => dispatchCommand("file.export_model"),
              },
              {
                label: t("app_menu.export_figure"),
                ...blocked(noPipeline ?? (canExportFigure ? null : t("topbar.not_available"))),
                onSelect: () => dispatchCommand("file.export_figure"),
              },
            ]}
          >
            <Save aria-hidden size={16} />
            {t("topbar.save_export", { defaultValue: "Save & Export" })}
          </SplitButton>
        </div>
        {/* The slot keeps its room, so a run that starts never moves the buttons (C16). */}
        <div className="flex min-w-28 flex-1 basis-0 justify-center">
          <ProgressPill onFocusNode={requestFocusNode} onOpenJobs={onOpenJobs} />
        </div>
        <div ref={runTools} className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          <ExecutionToolbar />
          <ResourceMeter />
          <SettingsMenu />
        </div>
      </div>
      {(actionErrorText !== null || saveErrorText !== null) && (
        <div className="bg-surface text-state-error flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-1 text-xs">
          {actionErrorText !== null && (
            <div role="alert" className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 break-words">{actionErrorText}</span>
              <Button onClick={clearErrors} className="shrink-0 px-2">
                {t("engine.dismiss")}
              </Button>
            </div>
          )}
          {saveErrorText !== null && (
            <p role="alert" className="min-w-0 break-words">
              {saveErrorText}
            </p>
          )}
        </div>
      )}
      <AutoRunStoppedBanner />
    </>
  );
}
