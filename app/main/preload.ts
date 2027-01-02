// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/main/preload.ts — the renderer's only bridge to the main process (TECH_STACK.md §10).
//
// Sandboxed preload: bundled as CommonJS and limited to Electron's renderer modules.
import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("vibechem", {
  /** Port + session token of the local engine (DATA_MODEL.md §1). */
  engine: (): Promise<unknown> => ipcRenderer.invoke("engine:connection"),
  /**
   * Calls `listener` when the engine is restarted after a crash, with the block that was running
   * when there was one; returns the way to stop it.
   */
  onEngineStatus: (listener: (status: unknown, crash?: unknown) => void): (() => void) => {
    const handler = (_event: unknown, status: unknown, crash?: unknown): void => {
      listener(status, crash);
    };
    ipcRenderer.on("engine:status", handler);
    return () => {
      ipcRenderer.removeListener("engine:status", handler);
    };
  },
  /** Folder dialog for a new or existing project: the path, or null when cancelled. */
  pickFolder: (title: string): Promise<unknown> => ipcRenderer.invoke("project:pick-folder", title),
  /** File dialog for a project copy (.vcz): the path, or null when cancelled. */
  pickProjectArchive: (title: string, filterName: string): Promise<unknown> =>
    ipcRenderer.invoke("project:pick-archive", title, filterName),
  /** File dialog for data file(s) to import: the path(s), or null when cancelled. */
  pickDataFile: (
    title: string,
    filterName: string,
    allFilesFilterName?: string,
  ): Promise<unknown> =>
    ipcRenderer.invoke("data:pick-file", title, filterName, allFilesFilterName),
  /** Folder dialog: the data files in the folder, or null when cancelled. */
  pickDataFolder: (title: string): Promise<unknown> =>
    ipcRenderer.invoke("data:pick-folder", title),
  /** The table on the clipboard as a file to import: its path, or null when there is none. */
  pasteTable: (): Promise<unknown> => ipcRenderer.invoke("data:paste-table"),
  /** Writes an example dataset (Help → Example datasets; default: wheat) and returns its path. */
  exampleData: (id?: string): Promise<unknown> => ipcRenderer.invoke("example:prepare", id),
  example: {
    /** What example datasets there are. */
    list: (): Promise<unknown> => ipcRenderer.invoke("example:list"),
    prepare: (id?: string): Promise<unknown> => ipcRenderer.invoke("example:prepare", id),
  },
  /** The folder of a project the user has not named yet (main/scratchProject.ts). */
  project: {
    createScratch: (): Promise<unknown> => ipcRenderer.invoke("project:create-scratch"),
    adoptScratch: (scratchPath: string, targetFolder: string): Promise<unknown> =>
      ipcRenderer.invoke("project:adopt-scratch", scratchPath, targetFolder),
    cleanupScratch: (scratchPath: string): Promise<unknown> =>
      ipcRenderer.invoke("project:cleanup-scratch", scratchPath),
    /** Asks about an unsaved, untitled project: "save", "discard" or "cancel"; null: not asked. */
    confirmUnsaved: (): Promise<unknown> => ipcRenderer.invoke("project:confirmUnsaved"),
    /** Whether closing the window would lose an untitled project. */
    setUnsavedScratch: (unsaved: boolean): Promise<unknown> =>
      ipcRenderer.invoke("project:setUnsavedScratch", unsaved),
    /** `save` runs when the user saves from the box of a closing window; true: saved, close it. */
    onSaveBeforeClose: (save: () => Promise<boolean>): (() => void) => {
      const handler = (): void => {
        save().then(
          (saved) => ipcRenderer.invoke("project:savedBeforeClose", saved),
          () => ipcRenderer.invoke("project:savedBeforeClose", false),
        );
      };
      ipcRenderer.on("project:save-before-close", handler);
      return () => {
        ipcRenderer.removeListener("project:save-before-close", handler);
      };
    },
    /** Shows the folder of a project in the file manager. */
    showInFolder: (projectPath: string): Promise<unknown> =>
      ipcRenderer.invoke("project:showInFolder", projectPath),
  },
  /** Returns only the existing project folders from `paths` that contain `project.json`. */
  pathsExist: (paths: readonly string[]): Promise<unknown> =>
    ipcRenderer.invoke("project:paths-exist", paths),
  /** Writes a validated PNG data URL to the system clipboard. */
  writeClipboardImage: (dataUrl: string): Promise<unknown> =>
    ipcRenderer.invoke("clipboard:write-image", dataUrl),
  /** Path of a file the user dropped on the window (for the local engine); "" when it has none. */
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  /** File dialog for a saved model package (.vcm): the path, or null when cancelled. */
  pickModelFile: (title: string, filterName: string): Promise<unknown> =>
    ipcRenderer.invoke("model:pick-file", title, filterName),
  /** Save-file dialog for project `.vcz`, model `.vcm`, data, figure or report exports: chosen path, or null. */
  saveFile: (
    title: string,
    defaultName: string,
    kind?:
      | "vcz"
      | "vcm"
      | "csv"
      | "xlsx"
      | "data"
      | "py"
      | "html"
      | "md"
      | "txt"
      | "tiff"
      | "pdf"
      | "eps"
      | "svg"
      | "png",
  ): Promise<unknown> => ipcRenderer.invoke("project:save-file", title, defaultName, kind),
  /** Temporary HTML path used for a report print-to-PDF export. */
  reportTempPath: (): Promise<unknown> => ipcRenderer.invoke("report:temp-path"),
  /** Print the exported HTML report at the temporary path to `pdfPath`. */
  printReportPdf: (pdfPath: string): Promise<unknown> =>
    ipcRenderer.invoke("report:print-pdf", pdfPath),
  /** Remove the temporary report files after a PDF export succeeds or fails. */
  discardReport: (): Promise<unknown> => ipcRenderer.invoke("report:discard"),
  /** Light or dark window chrome for the chosen theme (UI_GUIDE §1.2). */
  setTheme: (mode: "light" | "dark"): Promise<unknown> => ipcRenderer.invoke("theme:set", mode),
  /** Move a backup copy of a closed pipeline file to the system trash/bin (Stage 3.4). */
  trashPipelineFile: (
    projectPath: string,
    pipelineId: string,
    displayName?: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke(
      "pipeline:trash-file",
      projectPath,
      pipelineId,
      displayName,
    ) as Promise<boolean>,
  /** Keeps changed computing settings for the next engine start (R79). */
  saveSettings: (values: unknown): Promise<unknown> => ipcRenderer.invoke("settings:save", values),
  /** The settings kept on this machine, those of the app and of the engine. */
  readSettings: (): Promise<unknown> => ipcRenderer.invoke("settings:read"),
  /** Low memory mode: the kept choice, and whether this run started with it. */
  getLowMemoryMode: (): Promise<unknown> => ipcRenderer.invoke("settings:low-memory"),
  /** Keeps low memory mode for the next start. */
  setLowMemoryMode: (enabled: boolean): Promise<unknown> =>
    ipcRenderer.invoke("settings:set-low-memory", enabled),
  /** Whether the update check is on, and the newer version it found (checks if a day passed). */
  updateStatus: (): Promise<unknown> => ipcRenderer.invoke("update:status"),
  /** Turns the daily update check on or off. */
  setUpdateCheck: (enabled: boolean): Promise<unknown> =>
    ipcRenderer.invoke("update:set-enabled", enabled),
  /** Opens the release page in the browser. */
  openDownloadPage: (): Promise<unknown> => ipcRenderer.invoke("update:open-page"),
  /** Calls `listener` for each command picked in the native menu; returns the way to stop it. */
  onMenuCommand: (listener: (command: unknown) => void): (() => void) => {
    const handler = (_event: unknown, command: unknown): void => {
      listener(command);
    };
    ipcRenderer.on("menu:command", handler);
    return () => {
      ipcRenderer.removeListener("menu:command", handler);
    };
  },
  /** Calls `listener` with the menu to draw, now and after every change (Windows, Linux). */
  onAppMenu: (listener: (menu: unknown) => void): (() => void) => {
    const handler = (_event: unknown, menu: unknown): void => {
      listener(menu);
    };
    ipcRenderer.on("menu:show", handler);
    return () => {
      ipcRenderer.removeListener("menu:show", handler);
    };
  },
  /** Does what a click on this item of the native menu does. */
  pickMenuItem: (id: string): void => {
    ipcRenderer.send("menu:pick", id);
  },
  /** Which commands the native menu shows as enabled and checked, and its undo labels. */
  syncMenuState: (state: unknown): void => {
    ipcRenderer.send("menu:sync-state", state);
  },
  /** Chromium's own text editing, for the text field that has the focus. */
  nativeEdit: (
    action: "undo" | "redo" | "cut" | "copy" | "paste" | "selectAll",
  ): Promise<unknown> => ipcRenderer.invoke("edit:native", action),
  /** Shows Data, Results or the Block panel in a window of its own, or the one already open. */
  openPopout: (
    kind: "data" | "results" | "panel" | "preview",
    opts: { projectId: string; nodeId?: string },
  ): Promise<unknown> => ipcRenderer.invoke("popout:open", kind, opts),
  closePopout: (kind: "data" | "results" | "panel" | "preview"): Promise<unknown> =>
    ipcRenderer.invoke("popout:close", kind),
  /** Calls `listener` when such a window is gone, also when the user closed it. */
  onPopoutClosed: (listener: (kind: unknown) => void): (() => void) => {
    const handler = (_event: unknown, kind: unknown): void => {
      listener(kind);
    };
    ipcRenderer.on("popout:closed", handler);
    return () => {
      ipcRenderer.removeListener("popout:closed", handler);
    };
  },
  /** The run and node ids now on screen, for Help → Copy diagnostics. */
  setRunContext: (context: unknown): void => {
    ipcRenderer.send("diagnostics:context", context);
  },
  /** Named sets of defaults; each change answers with the list as it is afterwards. */
  profiles: {
    list: (): Promise<unknown> => ipcRenderer.invoke("profiles:list"),
    create: (name: string): Promise<unknown> => ipcRenderer.invoke("profiles:create", name),
    switchTo: (id: string | null): Promise<unknown> => ipcRenderer.invoke("profiles:switch", id),
    update: (id: string, patch: unknown): Promise<unknown> =>
      ipcRenderer.invoke("profiles:update", id, patch),
    remove: (id: string): Promise<unknown> => ipcRenderer.invoke("profiles:delete", id),
    rename: (id: string, name: string): Promise<unknown> =>
      ipcRenderer.invoke("profiles:rename", id, name),
    exportProfile: (id: string): Promise<unknown> => ipcRenderer.invoke("profiles:export", id),
    importProfile: (): Promise<unknown> => ipcRenderer.invoke("profiles:import"),
  },
  /** What there is to restore after a crash, or null. */
  recoveryStatus: (): Promise<unknown> => ipcRenderer.invoke("recovery:status"),
  dismissRecovery: (): Promise<unknown> => ipcRenderer.invoke("recovery:dismiss"),
  /** Where the user is now: what a restore opens again. */
  setRecoveryPlace: (place: unknown): Promise<unknown> =>
    ipcRenderer.invoke("recovery:place", place),
  /** The block the engine is running, or null: a crash is blamed on it. */
  setActiveNode: (nodeId: string | null, blockName?: string): Promise<unknown> =>
    ipcRenderer.invoke("engine:active-node", nodeId, blockName),
  /** The diagnostics block, without paths, file names and data. */
  reportDiagnostics: (): Promise<unknown> => ipcRenderer.invoke("problem:diagnostics"),
  /** Hands a problem report to the browser or the mail program. */
  openReport: (target: "github" | "email", report: unknown): Promise<unknown> =>
    ipcRenderer.invoke("problem:open", target, report),
});

ipcRenderer.on("window:full-screen", (_event, on: unknown) => {
  document.documentElement.toggleAttribute("data-full-screen", on === true); // index.css `.titlebar`
});

// The native menu is in the main process; tell it the page's language, now and on every change.
window.addEventListener("DOMContentLoaded", () => {
  const send = (): void => {
    ipcRenderer.send("menu:language", document.documentElement.lang);
  };
  new MutationObserver(send).observe(document.documentElement, { attributeFilter: ["lang"] });
  send();
});
