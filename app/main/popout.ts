// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/popout.ts — the separate windows of the Data and Results tabs, the Block panel and the live
// preview of one block (plan_phase7.md §9, Stage 6.4). index.ts supplies the Electron parts and the IPC.
import type { WebPreferences } from "electron";

import { WEB_PREFERENCES } from "./security";

export const POPOUT_KINDS = ["data", "results", "panel", "preview"] as const;
export type PopoutKind = (typeof POPOUT_KINDS)[number];

/** Engine ids are prefixed ULIDs (DATA_MODEL.md §1); nothing else may reach the page address. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** The part of `BrowserWindow` used here. */
export interface PopoutWindow {
  loadURL(url: string): Promise<void>;
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  close(): void;
  removeMenu(): void;
  setMenuBarVisibility(visible: boolean): void;
  on(event: "closed", listener: () => void): unknown;
}

export interface PopoutDeps {
  /** Makes the window; `webPreferences` must be passed on unchanged. */
  createWindow(kind: PopoutKind, options: { webPreferences: WebPreferences }): PopoutWindow;
  /** The address of the app's own page (the packaged origin, or the dev server). */
  pageUrl: string;
  /** The preload script of the main window. */
  preload: string;
  /**
   * A pop-out window is gone, so its tab goes back to the main window. Also called for the windows
   * `closeAll` closes; the main window may be destroyed by then, so check it before sending.
   */
  onClosed(kind: PopoutKind): void;
}

export interface PopoutManager {
  /** Opens the window of `kind`, or shows the one already open. Throws on an unsafe argument. */
  open(kind: unknown, target: { projectId: unknown; nodeId?: unknown }): void;
  isOpen(kind: PopoutKind): boolean;
  /**
   * Takes the menu bar off every open window. Call it after each `Menu.setApplicationMenu`, which
   * puts the new menu on all windows (Windows, Linux), also on those that had theirs removed.
   */
  hideMenuBars(): void;
  closeAll(): void;
}

/** Windows, Linux: the commands of the menu act on the main window. */
function hideMenuBar(window: PopoutWindow): void {
  window.removeMenu();
  window.setMenuBarVisibility(false);
}

function isPopoutKind(value: unknown): value is PopoutKind {
  return (POPOUT_KINDS as readonly unknown[]).includes(value);
}

function safeId(name: string, value: unknown): string {
  if (typeof value !== "string" || !SAFE_ID.test(value)) throw new Error(`popout: bad ${name}`);
  return value;
}

export function createPopoutManager(deps: PopoutDeps): PopoutManager {
  const windows = new Map<PopoutKind, { window: PopoutWindow; url: string }>();

  const load = (window: PopoutWindow, url: string): void => {
    window.loadURL(url).catch((error: unknown) => {
      console.error("[popout] page not loaded", error);
    });
  };

  const open: PopoutManager["open"] = (kind, { projectId, nodeId }) => {
    if (!isPopoutKind(kind)) throw new Error("popout: bad kind");
    const page = new URL(deps.pageUrl);
    page.searchParams.set("popout", kind);
    page.searchParams.set("projectId", safeId("projectId", projectId));
    if (nodeId !== undefined && nodeId !== null) {
      page.searchParams.set("nodeId", safeId("nodeId", nodeId));
    } else if (kind === "panel" || kind === "preview") {
      throw new Error("popout: bad nodeId"); // these always belong to one block
    }
    const url = page.toString();

    const current = windows.get(kind);
    if (current !== undefined && !current.window.isDestroyed()) {
      if (current.url !== url) {
        current.url = url; // the same window, now for another block
        load(current.window, url);
      }
      if (current.window.isMinimized()) current.window.restore();
      current.window.show();
      current.window.focus();
      return;
    }

    const window = deps.createWindow(kind, {
      webPreferences: { ...WEB_PREFERENCES, preload: deps.preload },
    });
    hideMenuBar(window);
    windows.set(kind, { window, url });
    window.on("closed", () => {
      // A window replaced meanwhile must not take its successor off the list.
      if (windows.get(kind)?.window !== window) return;
      windows.delete(kind);
      deps.onClosed(kind);
    });
    load(window, url);
  };

  return {
    open,
    isOpen: (kind) => windows.get(kind)?.window.isDestroyed() === false,
    hideMenuBars: () => {
      for (const { window } of windows.values()) {
        if (!window.isDestroyed()) hideMenuBar(window);
      }
    },
    closeAll: () => {
      for (const { window } of [...windows.values()]) {
        if (!window.isDestroyed()) window.close();
      }
    },
  };
}
