// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/security.ts — the Electron hardening of TECH_STACK.md §10, applied by index.ts.
import type { Session, WebContents, WebPreferences } from "electron";

/** The renderer is sandboxed and has no Node.js access. */
export const WEB_PREFERENCES = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webviewTag: false,
} satisfies WebPreferences;

/** The app asks for no web permission (camera, location, notifications, …): refuse them all. */
export function denyPermissions(session: Session): void {
  session.setPermissionRequestHandler((_contents, _permission, answer) => {
    answer(false);
  });
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler(() => false);
}

/** Never load remote URLs: no new windows, no webviews, no navigation away from the app. */
export function lockNavigation(contents: WebContents): void {
  const block = (event: { preventDefault(): void }): void => {
    event.preventDefault();
  };
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", block);
  contents.on("will-redirect", block);
  contents.on("will-attach-webview", block);
}
