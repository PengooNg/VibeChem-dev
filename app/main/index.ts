// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/index.ts — Electron main process: starts the engine and opens the app window.
import { existsSync } from "node:fs";
import { access, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { availableParallelism, release, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  type OpenDialogOptions,
  protocol,
  type SaveDialogOptions,
  screen,
  session,
  shell,
  type WebContents,
} from "electron";

import { APP_ORIGIN, APP_SCHEME, isTrustedSenderUrl, resolveAppFile } from "./appOrigin";
import { citationBibtex, citationText } from "./cite";
import { attachWindowCrashRecovery, createSessionStore, type SessionStore } from "./crashRecovery";
import {
  buildDiagnostics,
  engineVersions,
  problemReportUrl,
  readErrors,
  runContext,
} from "./diagnostics";
import {
  devEngineCommand,
  ENGINE_HEALTH,
  MAX_RESTARTS,
  packagedEngineCommand,
  STABLE_MS,
  startEngine,
  type SupervisedEngine,
  superviseEngine,
} from "./engine";
import { EXAMPLE_DATASETS, type ExampleDatasetId, prepareExampleData } from "./exampleData";
import { clearPastedTables, DATA_EXTENSIONS, dataFilesIn, writePastedTable } from "./importSources";
import {
  ABOUT_CREDITS,
  citeStrings,
  diagnosticsMessage,
  isMenuLanguage,
  isNativeEdit,
  type MenuCommand,
  type MenuDynamicState,
  type MenuLanguage,
  menuState,
  menuTemplate,
  NATIVE_EDITS,
  type NativeCommand,
  type NativeEdit,
  type PageMenuItem,
  pageMenu,
  unsavedProjectBox,
} from "./menu";
import { createPopoutManager, POPOUT_KINDS, type PopoutKind } from "./popout";
import { createProfilesStore, readProfileFile } from "./profiles";
import { createReportPrinter, type ReportPrinter } from "./report";
import { denyPermissions, lockNavigation, WEB_PREFERENCES } from "./security";
import {
  adoptScratchProject,
  cleanupScratchProject,
  cleanupStaleScratches,
  createScratchProject,
} from "./scratchProject";
import { createSettingsStore, replaySettings } from "./settings";
import { trashPipelineCopy } from "./trashPipeline";
import { createUpdateCheck, RELEASE_PAGE } from "./update";
import { defaultWindowSize, filterExistingProjectPaths, validatePngDataUrl } from "./windowHelpers";

let engine: SupervisedEngine | null = null;

// One app per user: a second start shows the window that is already open, so two engines never
// write the same project. Development runs stay independent (the e2e test asks for the lock).
const singleInstance = app.isPackaged || process.env["VIBECHEM_SINGLE_INSTANCE"] === "1";
const primary = !singleInstance || app.requestSingleInstanceLock();
if (!primary) app.quit();

const settings = createSettingsStore(join(app.getPath("userData"), "settings.json"));
/** Low memory mode as this run started with it: the GPU can only be turned off before `ready`. */
const lowMemoryActive = settings.read().lowMemoryMode === true;
if (lowMemoryActive) app.disableHardwareAcceleration();

/** The window with the canvas; the pop-out windows live and die with it. */
let mainWindow: BrowserWindow | null = null;

/** The page has an untitled project with work in it: the window asks before it closes. */
let unsavedScratch = false;
/** A quit is under way, so closing the window goes on with it. */
let quitting = false;
app.on("before-quit", () => {
  quitting = true;
});
/** What the page answers after "Save" in the box of a closing window: whether it is saved. */
let onSavedBeforeClose: ((saved: boolean) => void) | null = null;

/** Set once the app is ready. */
let reports: ReportPrinter | null = null;

/** Where the user was and how the last run ended; set only in the instance that keeps running. */
let recoverySession: SessionStore | null = null;

function showFirstWindow(): void {
  if (mainWindow === null) {
    createWindow(); // macOS: the app can run without a window
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}
app.on("second-instance", showFirstWindow);
app.on("web-contents-created", (_event, contents) => {
  lockNavigation(contents);
});

/** The run and node ids the page reported last, for "Copy diagnostics". */
let pageContext = runContext(null);

/** The diagnostics block of a bug report (DATA_MODEL.md §1). */
async function diagnosticsText(): Promise<string> {
  const [versions, log] = await Promise.all([
    engineVersions(() =>
      engine === null ? Promise.reject(new Error("engine not started")) : engine.connection(),
    ),
    readErrors(process.env["VIBECHEM_LOG_DIR"] ?? app.getPath("logs")),
  ]);
  return buildDiagnostics({
    now: new Date(),
    appVersion: app.getVersion(),
    versions,
    os: { platform: process.platform, release: release(), arch: process.arch },
    cpuCount: availableParallelism(),
    context: pageContext,
    log,
  });
}

/** Help → Copy diagnostics (DATA_MODEL.md §1). In the main process, so it works when the page does not. */
async function copyDiagnostics(language: MenuLanguage): Promise<void> {
  let copied = false;
  try {
    clipboard.writeText(await diagnosticsText());
    copied = true;
  } catch (error) {
    console.error("[diagnostics] not copied", error);
  }
  await dialog.showMessageBox({
    type: copied ? "info" : "error",
    ...diagnosticsMessage(language, copied),
  });
}

/** Help → Cite VibeChem (TASKS.md T6.14b): copies the citation or its BibTeX entry. */
async function citeVibeChem(language: MenuLanguage): Promise<void> {
  const strings = citeStrings(language);
  const version = app.getVersion();
  const year = new Date().getFullYear();
  const { response } = await dialog.showMessageBox({
    type: "info",
    message: strings.title,
    detail: `${citationText(version, year)}\n\n${strings.detail}`,
    buttons: [strings.copyBibtex, strings.copyText, strings.close],
    cancelId: 2,
    defaultId: 0,
  });
  if (response === 0) clipboard.writeText(citationBibtex(version, year));
  else if (response === 1) clipboard.writeText(citationText(version, year));
}

/** Help → Report a problem opens this page when the app's page cannot show its dialog. */
const PROBLEM_PAGE = "https://github.com/PengooNg/VibeChem/issues/new/choose";

/** What the menu shows: the language and the command state of the page that last reported it. */
const menu: { language: MenuLanguage; page: WebContents | null; state?: MenuDynamicState } = {
  language: "en",
  page: null,
};
/** The page-drawn menu last built (Windows, Linux), for a renderer that asks on mount. */
let shownMenu: PageMenuItem[] = [];

/** The report dialog of the app's page; the issue page in the browser when there is no page. */
function reportProblem(): void {
  const page = menu.page;
  if (page !== null && !page.isDestroyed() && !page.isCrashed()) {
    showFirstWindow(); // the menu may have been used from a pop-out window
    page.send("menu:command", { id: "help.report_problem" });
    return;
  }
  shell.openExternal(PROBLEM_PAGE).catch((error: unknown) => {
    console.error("[menu] page not opened", error);
  });
}

function runNativeCommand(id: NativeCommand): void {
  if (id === "help.copy_diagnostics") void copyDiagnostics(menu.language);
  else if (id === "help.cite") void citeVibeChem(menu.language);
  else reportProblem();
}

/**
 * The page runs its own commands. Until one has reported, and in a pop-out window, which runs none,
 * text editing still works.
 */
function runMenuCommand(command: MenuCommand): void {
  const edit = NATIVE_EDITS[command.id as keyof typeof NATIVE_EDITS] as NativeEdit | undefined;
  const focused = BrowserWindow.getFocusedWindow()?.webContents;
  if (edit !== undefined && focused !== undefined && focused !== menu.page) focused[edit]();
  else menu.page?.send("menu:command", command);
}

function showMenu(): void {
  const template = menuTemplate(
    menu.language,
    process.platform,
    !app.isPackaged,
    { command: runMenuCommand, native: runNativeCommand },
    menu.state,
  );
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  popouts.hideMenuBars();
  shownMenu = pageMenu(template);
  // Windows, Linux: a window with its own title bar shows no native menu; the page draws it.
  if (process.platform !== "darwin") menu.page?.send("menu:show", shownMenu);
}

/** Show the command state of `page`; its commands go back to it while it lives. */
function syncMenu(page: WebContents, state: MenuDynamicState): void {
  if (menu.page !== page) {
    menu.page = page;
    page.once("destroyed", () => {
      if (menu.page !== page) return;
      menu.page = null; // macOS: the app runs on without a window
      delete menu.state;
      showMenu();
    });
  }
  menu.state = state;
  showMenu();
}

// electron-vite sets ELECTRON_RENDERER_URL to the Vite dev server in `pnpm dev` (and the e2e
// config sets it to its own Vite server). Never used by the packaged app.
const devServerUrl = app.isPackaged ? null : (process.env["ELECTRON_RENDERER_URL"] ?? null);

// `app:` behaves like https (standard + secure), so the page origin is `app://vibechem`.
// Must be registered before the app is ready.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
  },
]);

function windowIconPath(): string | undefined {
  if (process.platform === "darwin") return undefined;
  const candidates = [
    join(import.meta.dirname, "../renderer/icon.png"),
    join(app.getAppPath(), "renderer/public/icon.png"),
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

/** The app's own page: the main window, and with a query a pop-out window. */
const PAGE_URL = devServerUrl ?? `${APP_ORIGIN}/index.html`;
const PRELOAD = join(import.meta.dirname, "../preload/index.cjs");

const POPOUT_SIZE: Record<PopoutKind, { width: number; height: number }> = {
  data: { width: 560, height: 720 },
  results: { width: 720, height: 720 },
  panel: { width: 1040, height: 640 },
  preview: { width: 720, height: 560 },
};
const popoutWindows = new Map<PopoutKind, BrowserWindow>();
const popouts = createPopoutManager({
  pageUrl: PAGE_URL,
  preload: PRELOAD,
  createWindow: (kind, { webPreferences }) => {
    const icon = windowIconPath();
    const window = new BrowserWindow({
      ...POPOUT_SIZE[kind],
      minWidth: 360,
      minHeight: 320,
      show: false,
      autoHideMenuBar: true, // popout.ts takes the menu bar off
      ...(icon !== undefined ? { icon } : {}),
      webPreferences,
    });
    window.once("ready-to-show", () => {
      window.show();
    });
    popoutWindows.set(kind, window);
    return window;
  },
  onClosed: (kind) => {
    popoutWindows.delete(kind);
    if (mainWindow !== null && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("popout:closed", kind);
    }
  },
});

/**
 * The page draws the title bar (renderer/src/ui/shell/TitleBar.tsx); the system draws its window
 * buttons over it. They have no background of their own, so the bar's colour shows by day and
 * night, and `--titlebar-fg`, the colour of their symbols, is white in both.
 */
const TITLE_BAR = {
  titleBarStyle: "hidden",
  titleBarOverlay: { color: "#00000000", symbolColor: "#ffffff", height: 32 },
  trafficLightPosition: { x: 12, y: 9 }, // macOS: centred in the 32 px bar
} as const;

type UnsavedChoice = "save" | "discard" | "cancel";

/** Asks what to do with the unsaved, untitled project. */
async function askUnsaved(window: BrowserWindow | null): Promise<UnsavedChoice> {
  const options = {
    type: "warning" as const,
    ...unsavedProjectBox(menu.language),
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  };
  const { response } = await (window === null
    ? dialog.showMessageBox(options)
    : dialog.showMessageBox(window, options));
  return (["save", "discard"] as const)[response] ?? "cancel";
}

/**
 * Keeps a window with an unsaved, untitled project open until the user has saved or discarded it.
 * A discarded one stays on disk until a later start removes it: the engine still has it open.
 */
function guardClose(window: BrowserWindow): void {
  let asking = false;
  window.on("close", (event) => {
    // Tests end the app without anyone to answer; a crashed page can save nothing.
    if (!unsavedScratch || process.env["VIBECHEM_E2E"] === "1") return;
    if (window.webContents.isCrashed()) return;
    event.preventDefault();
    const quit = quitting;
    quitting = false; // the prevented close has ended the quit
    if (asking) return;
    asking = true;
    const ask = async (): Promise<boolean> => {
      const choice = await askUnsaved(window);
      if (choice !== "save") return choice === "discard";
      return new Promise((resolve) => {
        onSavedBeforeClose = resolve;
        window.webContents.once("render-process-gone", () => {
          resolve(false);
        });
        window.webContents.send("project:save-before-close");
      });
    };
    ask()
      .then((leave) => {
        if (!leave || window.isDestroyed()) return;
        unsavedScratch = false;
        if (quit) app.quit();
        else window.close();
      })
      .catch((error: unknown) => {
        console.error("[project] could not ask about the unsaved project", error);
      })
      .finally(() => {
        asking = false;
        onSavedBeforeClose = null;
      });
  });
}

function createWindow(): void {
  const icon = windowIconPath();
  const { width, height } = defaultWindowSize(screen.getPrimaryDisplay().workAreaSize);
  const window = new BrowserWindow({
    ...TITLE_BAR,
    width,
    height,
    minWidth: 800, // R127 (c): the top bar keeps every control on screen at the smallest size
    minHeight: 600,
    // macOS clamps BrowserWindow.setContentSize to its virtual display (1024×768 on headless CI)
    // unless enableLargerThanScreen is set; Linux/Windows allow it by default. Dev/e2e only.
    enableLargerThanScreen: devServerUrl !== null,
    show: false,
    ...(icon !== undefined ? { icon } : {}),
    webPreferences: { ...WEB_PREFERENCES, preload: PRELOAD },
  });
  mainWindow = window;
  guardClose(window);
  if (process.platform === "linux") window.setMenuBarVisibility(false);
  if (recoverySession !== null) {
    attachWindowCrashRecovery(window, { session: recoverySession });
  }
  // Windows: a shutdown or log-off ends the app without `will-quit`.
  window.on("session-end", () => {
    recoverySession?.markCleanExit();
  });
  window.once("ready-to-show", () => {
    window.show();
  });
  window.on("closed", () => {
    mainWindow = null;
    unsavedScratch = false;
    popouts.closeAll(); // they show what the main window holds
    // A print still under way has a hidden window, which would keep the app running.
    void reports?.discard();
  });

  // The title bar of the page uses the room of the window buttons while they are hidden.
  const fullScreen = (): void => {
    window.webContents.send("window:full-screen", window.isFullScreen());
  };
  window.on("enter-full-screen", fullScreen);
  window.on("leave-full-screen", fullScreen);
  window.webContents.on("did-finish-load", fullScreen);

  void window.loadURL(PAGE_URL);
}

void app.whenReady().then(() => {
  if (!primary) return; // quitting: start no second engine
  app.setAboutPanelOptions({ credits: ABOUT_CREDITS });
  denyPermissions(session.defaultSession);
  showMenu();
  recoverySession = createSessionStore(join(app.getPath("userData"), "session-state.json"));

  // Step 1: serve the built renderer (out/renderer) from app://vibechem/.
  const rendererDir = join(import.meta.dirname, "../renderer");
  protocol.handle(APP_SCHEME, (request) => {
    const file = resolveAppFile(rendererDir, request.url);
    if (file === null) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  // Step 2: start the engine — the bundled one in the packaged app, else the repository's
  // uv environment (the app folder is `app/` inside the repository).
  // The engine writes its log file in the user's log folder (DATA_MODEL.md §1 "Logs").
  const env = { VIBECHEM_LOG_DIR: app.getPath("logs"), ...process.env };
  const command = app.isPackaged
    ? packagedEngineCommand(process.resourcesPath, process.platform, env)
    : devEngineCommand(dirname(app.getAppPath()), process.platform, env);
  // A crashed or hung engine is started again; the windows are told so they can reopen the project
  // (F-84).
  engine = superviseEngine(
    () => {
      const started = startEngine(command);
      started.connection.catch((error: unknown) => {
        console.error("[engine]", error);
      });
      return started;
    },
    (status, crash) => {
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send("engine:status", status, crash);
      }
    },
    MAX_RESTARTS,
    STABLE_MS,
    ENGINE_HEALTH,
    (connection) => replaySettings(connection, settings.read()),
  );
  // End-to-end tests kill or suspend the engine through these; they do not exist in a normal run.
  if (process.env["VIBECHEM_E2E"] === "1") {
    const hooks = globalThis as Record<string, unknown>;
    hooks["vibechemCrashEngine"] = () => engine?.crash();
    hooks["vibechemEnginePid"] = () => engine?.pid();
  }

  // Step 3: answer only our own page (TECH_STACK.md §10): port + token, the project folder dialog
  // and the theme of the window chrome.
  const trusted = (event: Pick<IpcMainInvokeEvent, "senderFrame">) =>
    isTrustedSenderUrl(event.senderFrame?.url ?? "", devServerUrl);
  ipcMain.handle("engine:connection", (event) => {
    if (!trusted(event)) {
      return Promise.reject(new Error("engine:connection refused for an untrusted page"));
    }
    return engine === null ? Promise.reject(new Error("engine not started")) : engine.connection();
  });
  // The chosen path(s), or null when cancelled; the engine checks what is in it.
  const pickPaths = async (
    event: IpcMainInvokeEvent,
    options: OpenDialogOptions,
    multiple = false,
  ): Promise<string[] | string | null> => {
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = await (window === null
      ? dialog.showOpenDialog(options)
      : dialog.showOpenDialog(window, options));
    if (result.canceled || result.filePaths.length === 0) return null;
    return multiple ? result.filePaths : (result.filePaths[0] ?? null);
  };
  const pickSavePath = async (
    event: IpcMainInvokeEvent,
    options: SaveDialogOptions,
  ): Promise<string | null> => {
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = await (window === null
      ? dialog.showSaveDialog(options)
      : dialog.showSaveDialog(window, options));
    return result.canceled ? null : (result.filePath ?? null);
  };
  ipcMain.handle("project:pick-folder", (event, title: unknown) => {
    if (!trusted(event)) throw new Error("project:pick-folder refused for an untrusted page");
    return pickPaths(event, {
      ...(typeof title === "string" ? { title } : {}),
      properties: ["openDirectory", "createDirectory", "promptToCreate"],
    });
  });
  ipcMain.handle(
    "data:pick-file",
    (event, title: unknown, filterName: unknown, allFilesFilterName: unknown) => {
      if (!trusted(event)) throw new Error("data:pick-file refused for an untrusted page");
      return pickPaths(
        event,
        {
          ...(typeof title === "string" ? { title } : {}),
          properties: ["openFile", "multiSelections"],
          filters: [
            {
              name: typeof filterName === "string" ? filterName : "Data files",
              extensions: DATA_EXTENSIONS,
            },
            {
              name: typeof allFilesFilterName === "string" ? allFilesFilterName : "All files",
              extensions: ["*"],
            },
          ],
        },
        true,
      );
    },
  );
  ipcMain.handle("project:pick-archive", (event, title: unknown, filterName: unknown) => {
    if (!trusted(event)) throw new Error("project:pick-archive refused for an untrusted page");
    return pickPaths(event, {
      ...(typeof title === "string" ? { title } : {}),
      properties: ["openFile"],
      filters: [
        {
          name: typeof filterName === "string" ? filterName : "VibeChem project archive",
          extensions: ["vcz"],
        },
      ],
    });
  });
  ipcMain.handle("model:pick-file", (event, title: unknown, filterName: unknown) => {
    if (!trusted(event)) throw new Error("model:pick-file refused for an untrusted page");
    return pickPaths(event, {
      ...(typeof title === "string" ? { title } : {}),
      properties: ["openFile"],
      filters: [
        {
          name: typeof filterName === "string" ? filterName : "VibeChem model package",
          extensions: ["vcm"],
        },
      ],
    });
  });
  // Save dialog for project `.vcz` archive, model package `.vcm`, data export, or Python/HTML/PDF
  // export (TASKS.md T4.09b, T6.13b, T6.03c, T6.14b; TECH_STACK.md §10 trusted page only).
  // Allowed extensions come from a fixed allowlist.
  ipcMain.handle(
    "project:save-file",
    async (event, title: unknown, defaultName: unknown, kind: unknown) => {
      if (!trusted(event)) throw new Error("project:save-file refused for an untrusted page");
      const safeDefault = typeof defaultName === "string" ? basename(defaultName) : "";
      const filters =
        kind === "vcm"
          ? [{ name: "VibeChem model package", extensions: ["vcm"] }]
          : kind === "data"
            ? [
                { name: "CSV", extensions: ["csv"] },
                { name: "Excel", extensions: ["xlsx"] },
              ]
            : kind === "csv"
              ? [{ name: "CSV", extensions: ["csv"] }]
              : kind === "xlsx"
                ? [{ name: "Excel", extensions: ["xlsx"] }]
                : kind === "py"
                  ? [{ name: "Python script", extensions: ["py"] }]
                  : kind === "html"
                    ? [{ name: "HTML report", extensions: ["html"] }]
                    : kind === "tiff"
                      ? [{ name: "TIFF", extensions: ["tiff", "tif"] }]
                      : kind === "pdf"
                        ? [{ name: "PDF", extensions: ["pdf"] }]
                        : kind === "eps"
                          ? [{ name: "EPS", extensions: ["eps"] }]
                          : kind === "svg"
                            ? [{ name: "SVG", extensions: ["svg"] }]
                            : kind === "png"
                              ? [{ name: "PNG", extensions: ["png"] }]
                              : kind === "md"
                                ? [{ name: "Markdown", extensions: ["md"] }]
                                : kind === "txt"
                                  ? [{ name: "Text", extensions: ["txt"] }]
                                  : [{ name: "VibeChem project archive", extensions: ["vcz"] }];
      return pickSavePath(event, {
        ...(typeof title === "string" ? { title } : {}),
        ...(safeDefault.length > 0 ? { defaultPath: safeDefault } : {}),
        filters,
      });
    },
  );
  // The menu follows the language of the page (preload.ts watches `<html lang>`).
  ipcMain.on("menu:language", (event, language: unknown) => {
    if (trusted(event) && isMenuLanguage(language)) {
      menu.language = language;
      showMenu();
    } else console.warn(`[menu] ignored language ${String(language)}`);
  });
  // The page says which commands are enabled and checked; only the known fields are used.
  ipcMain.on("menu:sync-state", (event, state: unknown) => {
    if (trusted(event)) syncMenu(event.sender, menuState(state));
    else console.warn("[menu] ignored state from an untrusted page");
  });
  // A pick in the menu bar of the page: the same as a click on that item of the native menu, so
  // the page can start nothing that is not in the menu.
  ipcMain.on("menu:pick", (event, id: unknown) => {
    const item =
      trusted(event) && typeof id === "string"
        ? Menu.getApplicationMenu()?.getMenuItemById(id)
        : null;
    const window = BrowserWindow.fromWebContents(event.sender);
    if (item == null || !item.enabled || window === null) {
      console.warn(`[menu] ignored pick ${String(id)}`);
    } else item.click({}, window, event.sender);
  });
  // The menu a page that mounts later should draw now, without waiting for the next change.
  ipcMain.handle("menu:get", (event) => {
    if (!trusted(event)) throw new Error("menu:get refused for an untrusted page");
    return shownMenu;
  });
  // Edit → Undo, Cut, … while a text field has the focus: Chromium's own text editing.
  ipcMain.handle("edit:native", (event, action: unknown) => {
    if (!trusted(event)) throw new Error("edit:native refused for an untrusted page");
    if (!isNativeEdit(action)) throw new Error(`edit:native: bad action ${String(action)}`);
    event.sender[action]();
  });
  // Window chrome, menus and dialogs follow the theme picked in the app (UI_GUIDE §1.2).
  ipcMain.handle("theme:set", (event, mode: unknown) => {
    if (!trusted(event)) throw new Error("theme:set refused for an untrusted page");
    if (mode !== "light" && mode !== "dark") throw new Error(`theme:set: bad mode ${String(mode)}`);
    nativeTheme.themeSource = mode;
  });
  // Data, Results and the Block panel in windows of their own (Stage 6.4); popout.ts checks the ids.
  ipcMain.handle("popout:open", (event, kind: unknown, opts: unknown) => {
    if (!trusted(event)) throw new Error("popout:open refused for an untrusted page");
    const { projectId, nodeId } = (typeof opts === "object" && opts !== null ? opts : {}) as Record<
      string,
      unknown
    >;
    popouts.open(kind, { projectId, nodeId });
  });
  ipcMain.handle("popout:close", (event, kind: unknown) => {
    if (!trusted(event)) throw new Error("popout:close refused for an untrusted page");
    if (!(POPOUT_KINDS as readonly unknown[]).includes(kind)) throw new Error("popout: bad kind");
    popoutWindows.get(kind as PopoutKind)?.close();
  });
  // Stage 3.4: move a backup copy of a closed pipeline file to the OS trash/bin (REVIEW-S3 B1/B2/S2).
  ipcMain.handle(
    "pipeline:trash-file",
    async (
      event,
      projectPath: unknown,
      pipelineId: unknown,
      displayName?: unknown,
    ): Promise<boolean> => {
      if (!trusted(event)) throw new Error("pipeline:trash-file refused for an untrusted page");
      return trashPipelineCopy(
        projectPath,
        pipelineId,
        (file) => shell.trashItem(file),
        displayName,
      );
    },
  );

  // Report PDF (TASKS.md T6.14b; DATA_MODEL.md §2.9): the engine's HTML is printed to PDF in a
  // hidden window with JavaScript off, so nothing in it can reach the network.
  const printer = createReportPrinter({
    tmp: tmpdir(),
    fs: {
      mkdtemp: (prefix) => mkdtemp(prefix),
      exists: (path) =>
        access(path).then(
          () => true,
          () => false,
        ),
      writeFile: (path, data) => writeFile(path, data),
      rename: (from, to) => rename(from, to),
      rm: (path, options) => rm(path, options),
    },
    createWindow: ({ show, webPreferences }) => {
      const window = new BrowserWindow({ show, webPreferences });
      return {
        loadFile: (file) => window.loadFile(file),
        printToPDF: (options) => window.webContents.printToPDF(options),
        close: () => {
          if (!window.isDestroyed()) window.destroy(); // no unload handler can keep it open
        },
      };
    },
  });
  reports = printer;
  app.on("before-quit", () => {
    void printer.discard();
  });
  ipcMain.handle("report:temp-path", (event) => {
    if (!trusted(event)) throw new Error("report:temp-path refused for an untrusted page");
    return printer.tempPath();
  });
  ipcMain.handle("report:print-pdf", (event, pdfPath: unknown) => {
    if (!trusted(event)) throw new Error("report:print-pdf refused for an untrusted page");
    return printer.printPdf(pdfPath);
  });
  ipcMain.handle("report:discard", (event) => {
    if (!trusted(event)) throw new Error("report:discard refused for an untrusted page");
    return printer.discard();
  });

  // The page reports what it is running; only engine ids are kept.
  ipcMain.on("diagnostics:context", (event, context: unknown) => {
    if (trusted(event)) pageContext = runContext(context);
    else console.warn("[diagnostics] ignored context from an untrusted page");
  });
  ipcMain.handle("settings:save", (event, values: unknown) => {
    if (!trusted(event)) throw new Error("settings:save refused for an untrusted page");
    settings.save(values);
  });
  ipcMain.handle("settings:read", (event) => {
    if (!trusted(event)) throw new Error("settings:read refused for an untrusted page");
    return settings.read();
  });
  /** `enabled`: the kept choice; `active`: what this run started with. */
  const lowMemoryStatus = () => ({
    enabled: settings.read().lowMemoryMode === true,
    active: lowMemoryActive,
  });
  ipcMain.handle("settings:low-memory", (event) => {
    if (!trusted(event)) throw new Error("settings:low-memory refused for an untrusted page");
    return lowMemoryStatus();
  });
  ipcMain.handle("settings:set-low-memory", (event, enabled: unknown) => {
    if (!trusted(event)) throw new Error("settings:set-low-memory refused for an untrusted page");
    if (typeof enabled !== "boolean") throw new Error("settings:set-low-memory: not a boolean");
    settings.save({ lowMemoryMode: enabled });
    return lowMemoryStatus();
  });
  // The update check (ARCHITECTURE.md §3.9): the only request that leaves this computer.
  const updates = createUpdateCheck({
    file: join(app.getPath("userData"), "update-check.json"),
    currentVersion: app.getVersion(),
    fetch: (input, init) => net.fetch(input as string, init),
    allowed: app.isPackaged && process.env["VIBECHEM_E2E"] !== "1",
  });
  ipcMain.handle("update:status", (event) => {
    if (!trusted(event)) throw new Error("update:status refused for an untrusted page");
    return updates.status();
  });
  ipcMain.handle("update:set-enabled", (event, enabled: unknown) => {
    if (!trusted(event)) throw new Error("update:set-enabled refused for an untrusted page");
    if (typeof enabled !== "boolean") throw new Error("update:set-enabled: not a boolean");
    return updates.setEnabled(enabled);
  });
  // Takes no address from the page: it opens the release page and nothing else.
  ipcMain.handle("update:open-page", (event) => {
    if (!trusted(event)) throw new Error("update:open-page refused for an untrusted page");
    return shell.openExternal(RELEASE_PAGE);
  });

  /** `ipcMain.handle` for our own page only. */
  const handle = (
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
  ): void => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!trusted(event)) throw new Error(`${channel} refused for an untrusted page`);
      return listener(event, ...args);
    });
  };

  // Help → Example datasets & scratch (untitled) projects for instant first-run import.
  const userData = app.getPath("userData");
  handle("example:list", () => EXAMPLE_DATASETS);
  handle("example:prepare", (_event, id) =>
    prepareExampleData(userData, id as ExampleDatasetId | undefined),
  );
  // The other ways to bring in data: a folder of spectra, a copied table.
  void clearPastedTables(userData).catch((error: unknown) => {
    console.error("[import] old pasted tables not removed", error);
  });
  handle("data:pick-folder", async (event, title) => {
    const folder = await pickPaths(event, {
      ...(typeof title === "string" ? { title } : {}),
      properties: ["openDirectory"],
    });
    return typeof folder === "string" ? dataFilesIn(folder) : null;
  });
  handle("data:paste-table", async () => writePastedTable(userData, await clipboard.readText()));
  handle("project:create-scratch", () => createScratchProject(userData));
  handle("project:adopt-scratch", (_event, from, to) =>
    adoptScratchProject(from as string, to as string, userData),
  );
  handle("project:cleanup-scratch", (_event, path) =>
    cleanupScratchProject(path as string, userData),
  );
  // `null`: not asked, because a test has no one to answer the native box.
  handle("project:confirmUnsaved", (event) =>
    process.env["VIBECHEM_E2E"] === "1"
      ? null
      : askUnsaved(BrowserWindow.fromWebContents(event.sender)),
  );
  handle("project:setUnsavedScratch", (event, unsaved) => {
    if (event.sender === mainWindow?.webContents) unsavedScratch = unsaved === true;
  });
  handle("project:savedBeforeClose", (_event, saved) => {
    onSavedBeforeClose?.(saved === true);
  });
  handle("project:showInFolder", (_event, path) => {
    if (typeof path !== "string" || !isAbsolute(path) || !existsSync(join(path, "project.json"))) {
      throw new Error("project:showInFolder: not a project folder");
    }
    shell.showItemInFolder(path);
  });
  handle("project:paths-exist", (_event, paths) => filterExistingProjectPaths(paths));
  handle("clipboard:write-image", async (_event, dataUrl) => {
    const valid = validatePngDataUrl(dataUrl);
    const image = nativeImage.createFromDataURL(valid);
    if (image.isEmpty()) throw new Error("clipboard:write-image: invalid PNG data");
    const png = new Uint8Array(image.toPNG());
    await clipboard.write([
      new ClipboardItem({ "image/png": new Blob([png], { type: "image/png" }) }),
    ]);
  });
  void cleanupStaleScratches(userData, [recoverySession?.recovery()?.lastProjectPath ?? null]);

  // Named sets of defaults (plan_phase7.md §3.3). profiles.ts checks every value from the page.
  const profiles = createProfilesStore(join(app.getPath("userData"), "profiles.json"));
  const profileList = () => ({
    profiles: profiles.listProfiles(),
    activeId: profiles.getActiveProfile()?.id ?? null,
  });
  const profileFiles = [{ name: "VibeChem profile", extensions: ["json"] }];
  handle("profiles:list", profileList);
  handle("profiles:create", (_event, name) => {
    profiles.createProfile(name as string);
    return profileList();
  });
  handle("profiles:switch", (_event, id) => {
    profiles.switchProfile(id as string | null);
    return profileList();
  });
  handle("profiles:update", (_event, id, patch) => {
    profiles.updateProfile(id as string, patch);
  });
  handle("profiles:delete", (_event, id) => {
    profiles.deleteProfile(id as string);
    return profileList();
  });
  // The store cannot rename: a copy under the new name takes the place of the profile. The copy is
  // written before the old one goes, so a failure on the way loses nothing.
  handle("profiles:rename", (_event, id, name) => {
    const activeId = profiles.getActiveProfile()?.id ?? null;
    const { profile } = profiles.exportProfile(id as string);
    const wanted = String(name).trim();
    if (wanted === profile.name) return profileList();
    let copy = profiles.createProfile(wanted, profile.settings);
    profiles.deleteProfile(id as string);
    if (copy.name !== wanted) {
      // "ann" was taken by the "Ann" that is gone now.
      const second = profiles.createProfile(wanted, profile.settings);
      profiles.deleteProfile(copy.id);
      copy = second;
    }
    profiles.switchProfile(activeId === id ? copy.id : activeId);
    return profileList();
  });
  handle("profiles:export", async (event, id) => {
    const payload = profiles.exportProfile(id as string);
    const path = await pickSavePath(event, {
      defaultPath: `${payload.profile.name.replace(/[\\/:*?"<>|]/g, "_")}.json`,
      filters: profileFiles,
    });
    if (path === null) return false;
    await writeFile(`${path}.tmp`, JSON.stringify(payload, null, 2));
    await rename(`${path}.tmp`, path);
    return true;
  });
  handle("profiles:import", async (event) => {
    const path = await pickPaths(event, { properties: ["openFile"], filters: profileFiles });
    if (typeof path !== "string") return null;
    profiles.importProfile(readProfileFile(path));
    return profileList();
  });

  // Restore after a crash, and the block to blame for an engine crash (plan_phase7.md §12.6).
  handle("recovery:status", () => recoverySession?.recovery() ?? null);
  handle("recovery:dismiss", () => {
    recoverySession?.dismiss();
  });
  handle("recovery:place", (_event, place) => {
    recoverySession?.update(place);
  });
  handle("engine:active-node", (_event, nodeId, blockName) => {
    if (nodeId !== null && (typeof nodeId !== "string" || typeof blockName !== "string")) {
      throw new Error("engine:active-node: the node and its name must be text");
    }
    engine?.reportActiveNode(nodeId, blockName as string | undefined);
  });

  // Report a problem: the browser or mail program sends it, the app sends nothing.
  handle("problem:diagnostics", diagnosticsText);
  handle("problem:open", async (_event, target, report) => {
    const { url, complete } = problemReportUrl(target, report);
    await shell.openExternal(url);
    return { complete };
  });

  createWindow();
  app.on("activate", () => {
    if (mainWindow === null) createWindow();
  });
});

app.on("will-quit", () => {
  recoverySession?.markCleanExit();
  engine?.stop();
});
// Also when the main process ends without a normal quit (e.g. electron-vite restarting it after
// a main/ change). A hard kill of the main process still leaves the engine running.
process.on("exit", () => {
  engine?.stop();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
