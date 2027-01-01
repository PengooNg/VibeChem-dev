// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/security.spec.ts — the TECH_STACK.md §10 checklist, item by item, on the production page
// (app://vibechem). With VIBECHEM_PACKAGED_APP it checks the packaged app, else the built one.
import { resolve } from "node:path";

import { _electron as electron, expect, type Page, test } from "@playwright/test";

const APP_DIR = resolve(import.meta.dirname, "..");
const packaged = process.env["VIBECHEM_PACKAGED_APP"];

interface Bridge {
  vibechem: { engine(): Promise<{ port: number; token: string }> };
}

/** Status of `GET /health` asked by the page, with or without the session token. */
const health = (page: Page, withToken: boolean) =>
  page.evaluate(async (send) => {
    const { port, token } = await (globalThis as unknown as Bridge).vibechem.engine();
    const response = await fetch(`http://127.0.0.1:${String(port)}/api/v1/health`, {
      headers: send ? { Authorization: `Bearer ${token}` } : {},
    });
    return response.status;
  }, withToken);

test("the packaged page follows the Electron security checklist (TECH_STACK.md §10)", async () => {
  const env = { ...(process.env as Record<string, string>) };
  delete env["ELECTRON_RENDERER_URL"]; // the production page, not the Vite server
  const app = await electron.launch(
    packaged === undefined ? { args: ["."], cwd: APP_DIR, env } : { executablePath: packaged, env },
  );
  try {
    const page = await app.firstWindow();
    await page.waitForLoadState("domcontentloaded");
    expect(page.url()).toBe("app://vibechem/index.html");
    const preferences = await app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0]?.webContents as unknown as {
        getLastWebPreferences(): Record<string, unknown>;
      };
      return contents.getLastWebPreferences();
    });

    await test.step("contextIsolation: true", () => {
      expect(preferences["contextIsolation"]).toBe(true);
    });
    await test.step("sandbox: true", () => {
      expect(preferences["sandbox"]).toBe(true);
    });
    await test.step("nodeIntegration: false, and no `remote` module", async () => {
      expect(preferences["nodeIntegration"]).toBe(false);
      const reachable = await page.evaluate(() =>
        ["require", "process", "module", "Buffer"].filter((name) => name in globalThis),
      );
      expect(reachable).toEqual([]);
    });
    await test.step("CSP: only 'self' (and the local engine)", async () => {
      const policy = await page
        .locator('meta[http-equiv="Content-Security-Policy"]')
        .getAttribute("content");
      expect(policy).toContain("default-src 'self'");
      expect(policy).toContain("script-src 'self';");
      const blocked = await page.evaluate(
        () =>
          new Promise<string>((done) => {
            document.addEventListener("securitypolicyviolation", (event) => {
              done(event.effectiveDirective);
            });
            // Refused by the policy before anything leaves the machine.
            fetch("https://example.invalid/").catch(() => undefined);
          }),
      );
      expect(blocked).toBe("connect-src");
    });
    await test.step("no remote URLs: no new window, no navigation", async () => {
      const opened = await page.evaluate(() => window.open("https://example.invalid/") !== null);
      expect(opened).toBe(false);
      await page.evaluate(() => {
        location.href = "https://example.invalid/";
      });
      await page.waitForTimeout(500);
      expect(page.url()).toBe("app://vibechem/index.html");
    });
    await test.step("permission handler denies all", async () => {
      const states = await page.evaluate(async () => [
        (await navigator.permissions.query({ name: "geolocation" })).state,
        await Notification.requestPermission(),
      ]);
      expect(states).toEqual(["denied", "denied"]);
    });
    await test.step("preload exposes only the typed minimal API", async () => {
      const api = await page.evaluate(() =>
        Object.keys((globalThis as unknown as Bridge).vibechem),
      );
      expect(api.sort()).toEqual([
        "closePopout",
        "discardReport",
        "dismissRecovery",
        "engine",
        "example",
        "exampleData",
        "getLowMemoryMode",
        "nativeEdit",
        "onAppMenu",
        "onEngineStatus",
        "onMenuCommand",
        "onPopoutClosed",
        "openDownloadPage",
        "openPopout",
        "openReport",
        "pasteTable",
        "pathForFile",
        "pathsExist",
        "pickDataFile",
        "pickDataFolder",
        "pickFolder",
        "pickMenuItem",
        "pickModelFile",
        "pickProjectArchive",
        "printReportPdf",
        "profiles",
        "project",
        "readSettings",
        "recoveryStatus",
        "reportDiagnostics",
        "reportTempPath",
        "saveFile",
        "saveSettings",
        "setActiveNode",
        "setLowMemoryMode",
        "setRecoveryPlace",
        "setRunContext",
        "setTheme",
        "setUpdateCheck",
        "syncMenuState",
        "trashPipelineFile",
        "updateStatus",
        "writeClipboardImage",
      ]);
      // The two that are groups of methods hold these and no more.
      const groups = await page.evaluate(() => {
        const { example, project } = (
          globalThis as unknown as { vibechem: Record<"example" | "project", object> }
        ).vibechem;
        return { example: Object.keys(example).sort(), project: Object.keys(project).sort() };
      });
      expect(groups).toEqual({
        example: ["list", "prepare"],
        project: [
          "adoptScratch",
          "cleanupScratch",
          "confirmUnsaved",
          "createScratch",
          "onSaveBeforeClose",
          "setUnsavedScratch",
          "showInFolder",
        ],
      });
    });
    await test.step("engine on 127.0.0.1 answers only with the session token", async () => {
      await expect.poll(() => health(page, true), { timeout: 90_000 }).toBe(200);
      expect(await health(page, false)).toBe(401);
    });
  } finally {
    await app.close();
  }
});
