// SPDX-License-Identifier: GPL-3.0-or-later
// app/e2e/packaged.spec.ts — installer smoke test: the packaged app starts its bundled engine,
// opens a project and runs a Dataset → SNV pipeline from the app://vibechem origin (TASKS.md T0.11;
// on the real run route since T4.08b). The dataset comes from the repository checkout, not the app.
//
// Runs only when VIBECHEM_PACKAGED_APP points at the executable inside electron-builder's
// unpacked output (installers.yml); skipped in `pnpm e2e`.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { _electron as electron, expect, test } from "@playwright/test";

import { roomy } from "./pointer";
import { clickOpenProject, expectOutputShape } from "./qa";
import { seedSnvProject } from "./seed";

const executablePath = process.env["VIBECHEM_PACKAGED_APP"];

test("packaged app: bundled engine answers the app://vibechem page", async () => {
  test.skip(executablePath === undefined, "set VIBECHEM_PACKAGED_APP to a packaged executable");
  const folder = await mkdtemp(join(tmpdir(), "vibechem-e2e-packaged-"));
  const app = await electron.launch({
    executablePath: executablePath ?? "",
    // The flag keeps the packaged app from asking for updates over the network.
    env: { ...(process.env as Record<string, string>), VIBECHEM_E2E: "1" },
  });
  // The engine's stderr (its logs and tracebacks) reaches the main process's stderr.
  let stderr = "";
  app.process().stderr?.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-4000);
  });
  try {
    await app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
    }, folder);
    // A small runner screen squeezes the top bar; the dev e2e tests use the same size.
    const window = await roomy(app);
    expect(window.url()).toBe("app://vibechem/index.html");

    await seedSnvProject(window, folder, { baseline: true });
    // Opening and running go through the page: the engine accepted the app origin (CORS + Origin check).
    await clickOpenProject(window, { timeout: 90_000 });
    await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved", {
      timeout: 15_000,
    });
    await window.getByRole("button", { name: "Run", exact: true }).click();
    // The baseline node runs pybaselines inside the frozen engine (T6.02).
    const last = window.locator('.react-flow__node[data-id="nd_baseline"]');
    await expect(last.locator('[data-state="done"]'))
      .toBeVisible({ timeout: 90_000 })
      .catch(async (error: unknown) => {
        // Say what the app showed: an engine error in the app bar, or the node's state.
        const alerts = await window.getByRole("alert").allTextContents();
        const state = await last
          .locator("[data-state]")
          .getAttribute("data-state")
          .catch(() => null);
        throw new Error(
          `Baseline not done (state ${String(state)}; alerts ${JSON.stringify(alerts)})
${stderr}`,
          { cause: error },
        );
      });
    await expectOutputShape(
      window,
      last.getByText("Baseline", { exact: true }),
      "60 × 401",
      "Baseline correction",
    );
  } finally {
    await app.close();
  }
});
