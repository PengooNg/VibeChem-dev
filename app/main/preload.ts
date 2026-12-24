// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/main/preload.ts — the renderer's only bridge to the main process (TECH_STACK.md §10).
//
// Sandboxed preload: bundled as CommonJS and limited to Electron's renderer modules.
import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("vibechem", {
  /** Port + session token of the local engine (DATA_MODEL.md §1). */
  engine: (): Promise<unknown> => ipcRenderer.invoke("engine:connection"),
  /** Calls `listener` when the engine is restarted after a crash; returns the way to stop it. */
  onEngineStatus: (listener: (status: unknown) => void): (() => void) => {
    const handler = (_event: unknown, status: unknown): void => {
      listener(status);
    };
    ipcRenderer.on("engine:status", handler);
    return () => {
      ipcRenderer.removeListener("engine:status", handler);
    };
  },
  /** Folder dialog for a new or existing project: the path, or null when cancelled. */
  pickFolder: (title: string): Promise<unknown> => ipcRenderer.invoke("project:pick-folder", title),
  /** File dialog for data file(s) to import: the path(s), or null when cancelled. */
  pickDataFile: (
    title: string,
    filterName: string,
    allFilesFilterName?: string,
  ): Promise<unknown> =>
    ipcRenderer.invoke("data:pick-file", title, filterName, allFilesFilterName),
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
    kind: "data" | "results" | "panel",
    opts: { projectId: string; nodeId?: string },
  ): Promise<unknown> => ipcRenderer.invoke("popout:open", kind, opts),
  closePopout: (kind: "data" | "results" | "panel"): Promise<unknown> =>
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
});

// The native menu is in the main process; tell it the page's language, now and on every change.
window.addEventListener("DOMContentLoaded", () => {
  const send = (): void => {
    ipcRenderer.send("menu:language", document.documentElement.lang);
  };
  new MutationObserver(send).observe(document.documentElement, { attributeFilter: ["lang"] });
  send();
});
