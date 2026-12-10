// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/index.ts — Electron main process: starts the engine and opens the app window.
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  nativeTheme,
  net,
  type OpenDialogOptions,
  protocol,
  type SaveDialogOptions,
} from "electron";

import { APP_ORIGIN, APP_SCHEME, isTrustedSenderUrl, resolveAppFile } from "./appOrigin";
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

let engine: SupervisedEngine | null = null;

// electron-vite sets ELECTRON_RENDERER_URL to the Vite dev server in `pnpm dev` (and the e2e
// config sets it to its own Vite server). Never used by the packaged app.
const devServerUrl = app.isPackaged ? null : (process.env["ELECTRON_RENDERER_URL"] ?? null);

// `app:` behaves like https (standard + secure), so the page origin is `app://vibechem`.
// Must be registered before the app is ready.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: {
      // TECH_STACK.md §10: the renderer is sandboxed and has no Node.js access.
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: join(import.meta.dirname, "../preload/index.cjs"),
    },
  });
  // TECH_STACK.md §10: never load remote URLs — no new windows, no navigation away from the app.
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => {
    event.preventDefault();
  });
  window.once("ready-to-show", () => {
    window.show();
  });

  void window.loadURL(devServerUrl ?? `${APP_ORIGIN}/index.html`);
}

void app.whenReady().then(() => {
  // Step 1: serve the built renderer (out/renderer) from app://vibechem/.
  const rendererDir = join(import.meta.dirname, "../renderer");
  protocol.handle(APP_SCHEME, (request) => {
    const file = resolveAppFile(rendererDir, request.url);
    if (file === null) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  // Step 2: start the engine — the bundled one in the packaged app, else the repository's
  // uv environment (the app folder is `app/` inside the repository).
  const command = app.isPackaged
    ? packagedEngineCommand(process.resourcesPath, process.platform, process.env)
    : devEngineCommand(dirname(app.getAppPath()), process.platform, process.env);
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
    (status) => {
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send("engine:status", status);
      }
    },
    MAX_RESTARTS,
    STABLE_MS,
    ENGINE_HEALTH,
  );
  // End-to-end tests kill or suspend the engine through these; they do not exist in a normal run.
  if (process.env["VIBECHEM_E2E"] === "1") {
    const hooks = globalThis as Record<string, unknown>;
    hooks["vibechemCrashEngine"] = () => engine?.crash();
    hooks["vibechemEnginePid"] = () => engine?.pid();
  }

  // Step 3: answer only our own page (TECH_STACK.md §10): port + token, the project folder dialog
  // and the theme of the window chrome.
  const trusted = (event: IpcMainInvokeEvent) =>
    isTrustedSenderUrl(event.senderFrame?.url ?? "", devServerUrl);
  ipcMain.handle("engine:connection", (event) => {
    if (!trusted(event)) {
      return Promise.reject(new Error("engine:connection refused for an untrusted page"));
    }
    return engine === null ? Promise.reject(new Error("engine not started")) : engine.connection();
  });
  // The chosen folder, or null when cancelled; the engine checks what is in it.
  ipcMain.handle("project:pick-folder", async (event, title: unknown) => {
    if (!trusted(event)) throw new Error("project:pick-folder refused for an untrusted page");
    const options: OpenDialogOptions = {
      ...(typeof title === "string" ? { title } : {}),
      properties: ["openDirectory", "createDirectory", "promptToCreate"],
    };
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = await (window === null
      ? dialog.showOpenDialog(options)
      : dialog.showOpenDialog(window, options));
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  // Save dialog for project `.vcz` export (TASKS.md T4.09b; TECH_STACK.md §10 trusted page only).
  ipcMain.handle("project:save-file", async (event, title: unknown, defaultName: unknown) => {
    if (!trusted(event)) throw new Error("project:save-file refused for an untrusted page");
    const safeDefault = typeof defaultName === "string" ? basename(defaultName) : "";
    const options: SaveDialogOptions = {
      ...(typeof title === "string" ? { title } : {}),
      ...(safeDefault.length > 0 ? { defaultPath: safeDefault } : {}),
      filters: [{ name: "VibeChem project archive", extensions: ["vcz"] }],
    };
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = await (window === null
      ? dialog.showSaveDialog(options)
      : dialog.showSaveDialog(window, options));
    return result.canceled ? null : (result.filePath ?? null);
  });
  // Window chrome, menus and dialogs follow the theme picked in the app (UI_GUIDE §1.2).
  ipcMain.handle("theme:set", (event, mode: unknown) => {
    if (!trusted(event)) throw new Error("theme:set refused for an untrusted page");
    if (mode !== "light" && mode !== "dark") throw new Error(`theme:set: bad mode ${String(mode)}`);
    nativeTheme.themeSource = mode;
  });

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("will-quit", () => {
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
