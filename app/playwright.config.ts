// SPDX-License-Identifier: GPL-3.0-or-later
// app/playwright.config.ts — end-to-end tests of the desktop app in Electron mode (`pnpm e2e`).
//
// `pnpm e2e` builds main + preload first; Playwright serves the renderer with Vite and each
// test launches Electron, which starts the dev engine (main/engine.ts, needs `uv sync`).
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineConfig } from "@playwright/test";

/** Renderer port; `VIBECHEM_E2E_PORT` picks another when 5179 is taken. */
export const RENDERER_PORT = Number(process.env["VIBECHEM_E2E_PORT"] ?? 5179);

// The engine of every test caches its results here, never in the user's own cache folder; the specs
// hand their environment to Electron. `withApp` (e2e/qa.ts) puts them in its throwaway profile.
process.env["VIBECHEM_CACHE_DIR"] ??= join(tmpdir(), "vibechem-e2e-cache");
// Automated Playwright teardown calls `app.close()` without clicking native close dialogs.
process.env["VIBECHEM_E2E"] ??= "1";

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000, // first engine start imports numpy, pyarrow and FastAPI
  workers: 1,
  retries: process.env["CI"] ? 1 : 0,
  reporter: process.env["CI"] ? [["list"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  // The packaged-app smoke test (e2e/packaged.spec.ts) loads app://vibechem and needs no Vite.
  webServer: process.env["VIBECHEM_PACKAGED_APP"]
    ? undefined
    : {
        command: `vite --config e2e/vite.renderer.config.ts --port ${String(RENDERER_PORT)} --strictPort`,
        url: `http://localhost:${String(RENDERER_PORT)}`,
        reuseExistingServer: !process.env["CI"],
      },
});
