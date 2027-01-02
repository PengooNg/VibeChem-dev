// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/shell/TopBar.tsx — the bar under the title bar (DC-14, plan_phase7.md §2.2):
// the menu bar, then Import data, Open, Save & Export; the progress pill, which also says that Stop
// has switched Auto-run off; the Auto | Run control, CPU and RAM, Settings (which has Day and Night).
// Import data is always filled in its own blue (`--import-action`), as on the start screen.
// It also autosaves the canvas. Every message of the app, also what went wrong with a project or
// import action, floats over the middle of the bar.
import { useMutation } from "@tanstack/react-query";
import { FileUp, FolderOpen, Save } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import {
  importErrorText,
  importFile,
  importFolder,
  importPasted,
  openImportModal,
} from "@/data/importData";
import { useStopAutoRunHint } from "@/hints/useHintTriggers";
import { ExecutionToolbar } from "@/jobs/ExecutionToolbar";
import { ProgressPill } from "@/jobs/ProgressPill";
import { ResourceMeter } from "@/jobs/ResourceMeter";
import { togglePredict, usePredict } from "@/predict/predictData";
import { SettingsMenu } from "@/settings/SettingsMenu";
import { type CommandId, COMMANDS, dispatchCommand, useCommandHandled } from "@/state/commands";
import { useExecution } from "@/state/execution";
import { useArchive } from "@/state/openAt";
import { usePipeline } from "@/state/pipeline";
import {
  ensureProject,
  newProject,
  openProject,
  saveProject,
  useAutosave,
  useProject,
} from "@/state/project";
import { openRecent, splitPath, useRecents } from "@/state/recents";
import { Button } from "@/ui/Button";
import { SplitButton } from "@/ui/SplitButton";

import { MenuBar } from "./MenuBar";

/** Whether this window draws the app's own menu bar (not macOS, with its system menu). */
function hasMenuBar(): boolean {
  return window.vibechem?.onAppMenu !== undefined && !navigator.userAgent.includes("Mac");
}

/** How far down the row of buttons starts: title bar 32 px, menu bar 28 px, 2 px of padding. */
// eslint-disable-next-line react-refresh/only-export-components
export const barRowTop = (): number => (hasMenuBar() ? 62 : 34);

export interface TopBarProps {
  /** Show the list of runs (a click on the progress pill). */
  onOpenJobs: () => void;
  /** Open the example data; the menu item is disabled without it. */
  onExampleData?: () => void;
  /** The app's other messages, one element each. */
  notices?: ReactNode;
}

/** A menu item that cannot run now says why. */
const blocked = (reason: string | null) =>
  reason === null ? {} : { disabled: true, disabledReason: reason };

const shortcutOf = (id: CommandId) => {
  const mac = navigator.userAgent.includes("Mac");
  const shortcut = COMMANDS[id].shortcut?.display.replace("Ctrl/⌘", mac ? "⌘" : "Ctrl");
  return shortcut === undefined ? {} : { shortcut };
};

export function TopBar({ onOpenJobs, onExampleData, notices }: TopBarProps) {
  const { t } = useTranslation();
  const { project, save, error: saveError } = useProject();
  const meta = usePipeline((s) => s.meta);
  const nodes = usePipeline((s) => s.nodes);
  const predictOpen = usePredict((s) => s.open);
  const requestFocusNode = useExecution((s) => s.requestFocusNode);
  const openingCopy = useArchive((s) => s.step !== null);
  const importButton = useRef<HTMLButtonElement>(null);
  const runTools = useRef<HTMLDivElement>(null);
  useStopAutoRunHint(runTools);
  useAutosave();
  // App gives these two their action: a model only while a model block is selected.
  const canExportModel = useCommandHandled("file.export_model");
  const canExportFigure = useCommandHandled("file.export_figure");

  const pick = useMutation({
    mutationFn: (kind: "new" | "open" | { path: string }) =>
      kind === "new"
        ? newProject(t("project.pick_new"))
        : kind === "open"
          ? openProject(t("project.pick_open"))
          : openRecent(kind.path),
  });
  const read = useMutation({
    mutationFn: async (from: "files" | "folder" | "paste" | { path: string }) => {
      const { project_id: projectId } = await ensureProject();
      if (from === "folder") await importFolder(projectId, t("import.pick_folder"));
      else if (from === "paste") await importPasted(projectId);
      else if (from === "files") {
        await importFile(
          projectId,
          t("import.pick_title"),
          t("import.pick_filter"),
          "canvas",
          t("import.pick_all_files"),
        );
      } else await openImportModal({ projectId, paths: [from.path] });
    },
  });
  const write = useMutation({ mutationFn: () => saveProject(t("project.pick_new")) });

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

  const pickProject = (kind: "new" | "open" | { path: string }) => {
    clearErrors();
    pick.mutate(kind);
  };
  const canAutoScratch = window.vibechem?.project?.createScratch !== undefined;
  const importBlocked = project === null && !canAutoScratch;
  const importFrom = (from: Parameters<typeof read.mutate>[0]) => {
    if (importBlocked) return;
    clearErrors();
    // Cancelling the import gives the focus back to what has it now: never a closing menu's item.
    importButton.current?.focus();
    read.mutate(from);
  };
  const importData = () => {
    importFrom("files");
  };
  const recents = useRecents();
  const recentProjects = recents.projects.filter((path) => path !== project?.path);
  const savePipeline = () => {
    clearErrors();
    write.mutate();
  };

  const noProject = project === null ? t("execution.refuse.no_project") : null;
  const noImport = importBlocked ? t("execution.refuse.no_project") : null;
  const noPipeline = meta === null ? t("execution.refuse.no_project") : noProject;
  const noBlocks = noPipeline ?? (nodes.length === 0 ? t("execution.refuse.empty_pipeline") : null);

  // The other arm of the block menu's L-frame: the same fill, a line at every seam.
  return (
    <div className="bg-chrome-bg shrink-0 border-b border-(--chrome-divider)">
      {/* One ground with the buttons below it: no line between the two rows. */}
      {hasMenuBar() && <MenuBar />}
      {/* The bar wraps to a second row rather than clip a button (R101 (i), R127 (c)). */}
      <div className="flex flex-wrap items-center gap-1.5 px-2 pt-0.5 pb-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <SplitButton
            ref={importButton}
            variant="data"
            title={importBlocked ? t("import.button_disabled") : undefined}
            disabled={importBlocked || read.isPending}
            onClick={importData}
            menuLabel={t("topbar.import_menu", { defaultValue: "More ways to bring in data" })}
            menuDisabled={noImport !== null}
            items={[
              {
                label: t("import.button"),
                ...shortcutOf("file.import_data"),
                ...blocked(noImport),
                onSelect: importData,
              },
              ...(window.vibechem?.pickDataFolder === undefined
                ? []
                : [
                    {
                      label: t("import.from_folder"),
                      ...blocked(noImport),
                      onSelect: () => {
                        importFrom("folder");
                      },
                    },
                    {
                      label: t("import.from_paste"),
                      ...blocked(noImport),
                      onSelect: () => {
                        importFrom("paste");
                      },
                    },
                  ]),
              {
                label: predictOpen
                  ? t("predict.close")
                  : t("topbar.apply_model", { defaultValue: "Apply a saved model (.vcm)" }),
                ...blocked(noProject),
                onSelect: togglePredict,
              },
              {
                label: t("app_menu.example_datasets", { defaultValue: "Example datasets" }),
                separator: true,
                ...blocked(
                  noImport ??
                    (onExampleData === undefined
                      ? t("topbar.not_available", { defaultValue: "Not available yet" })
                      : null),
                ),
                onSelect: () => {
                  // As for an import: Cancel gives the focus back to this, not to the menu's item.
                  importButton.current?.focus();
                  onExampleData?.();
                },
              },
              ...recents.files.map((path, i) => ({
                id: path,
                label: splitPath(path).name,
                hint: splitPath(path).folder,
                ...(i === 0 ? { separator: true, heading: t("import.recent_files") } : {}),
                ...blocked(noImport),
                onSelect: () => {
                  importFrom({ path });
                },
              })),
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
                label: t("project.open_archive"),
                ...blocked(openingCopy ? t("project.archive_unpacking") : null),
                onSelect: () => dispatchCommand("file.open_archive"),
              },
              {
                label: t("project.new"),
                ...shortcutOf("file.new_project"),
                onSelect: () => {
                  pickProject("new");
                },
              },
              ...recentProjects.map((path, i) => ({
                id: path,
                label: splitPath(path).name,
                hint: splitPath(path).folder,
                ...(i === 0 ? { separator: true, heading: t("start.recent") } : {}),
                onSelect: () => {
                  pickProject({ path });
                },
              })),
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
            menuDisabled={noProject !== null}
            items={[
              {
                label: t("app_menu.save", { defaultValue: "Save" }),
                ...shortcutOf("file.save"),
                ...blocked(noPipeline),
                onSelect: savePipeline,
              },
              {
                label: t("app_menu.save_copy"),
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
                label: t("toolbar.export_python"),
                ...blocked(noBlocks),
                onSelect: () => dispatchCommand("file.export_python"),
              },
              {
                label: t("toolbar.export_report", { defaultValue: "Export report…" }),
                ...blocked(noBlocks),
                onSelect: () => dispatchCommand("file.export_report_html"),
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
        <div className="relative flex min-w-28 flex-1 basis-0">
          <ProgressPill onFocusNode={requestFocusNode} onOpenJobs={onOpenJobs} />
          {/* Over the bar, not under it: a message never moves what is below (C16). It keeps
              to the slot, so no button is under it; in a narrow window it is 15 rem. */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-(--z-toast) flex flex-col items-center gap-1.5 *:pointer-events-auto *:w-max *:max-w-[clamp(15rem,100%,36rem)] *:rounded-lg *:border *:shadow-float">
            {actionErrorText !== null && (
              <div
                role="alert"
                className="bg-surface text-state-error flex min-h-8 flex-wrap items-center justify-end gap-x-2 py-0.5 pr-0.5 pl-3"
              >
                <span className="min-w-0 break-words">{actionErrorText}</span>
                <Button onClick={clearErrors} className="shrink-0 px-2">
                  {t("engine.dismiss")}
                </Button>
              </div>
            )}
            {saveErrorText !== null && (
              <p
                role="alert"
                className="bg-surface text-state-error min-w-0 px-3 py-1.5 break-words"
              >
                {saveErrorText}
              </p>
            )}
            {notices}
          </div>
        </div>
        <div ref={runTools} className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          <ExecutionToolbar />
          <ResourceMeter />
          <SettingsMenu />
        </div>
      </div>
    </div>
  );
}
