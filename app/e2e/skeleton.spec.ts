// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/skeleton.spec.ts — launch → open a project → Run → the SNV output is drawn (TASKS.md T0.10,
// on the real run and preview routes since T4.08b removed the walking skeleton).
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, expect, type Locator, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { roomy } from "./pointer";
import { clickOpenProject } from "./qa";
import { seedSnvProject } from "./seed";

const APP_DIR = resolve(import.meta.dirname, "..");
const SHOTS = resolve(APP_DIR, "..", ".playwright-cli");

/** Pixels of the data colour (teal: green well above red) on a chart canvas; axes are grey. */
function linePixels(canvas: Locator): Promise<number> {
  return canvas.evaluate((element: HTMLCanvasElement) => {
    const context = element.getContext("2d");
    if (context === null) return 0;
    const { data } = context.getImageData(0, 0, element.width, element.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if ((data[i + 3] ?? 0) > 0 && (data[i + 1] ?? 0) > (data[i] ?? 0) + 40) count += 1;
    }
    return count;
  });
}

test("open a project, Run, the SNV spectra are drawn", async () => {
  const folder = await mkdtemp(join(tmpdir(), "vibechem-e2e-run-"));
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  try {
    await app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
    }, folder);
    const window = await roomy(app);
    const run = window.getByRole("button", { name: "Run", exact: true });
    await expect(run).toBeDisabled({ timeout: 90_000 }); // nothing drawn yet
    await seedSnvProject(window, folder);
    await clickOpenProject(window);
    await expect(window.getByRole("status")).toHaveText("Saved", { timeout: 15_000 });

    await expect(run).toBeEnabled();
    await run.click();
    const snv = window.locator('.react-flow__node[data-id="nd_snv"]');
    await expect(snv.locator('[data-state="done"]')).toBeVisible({ timeout: 90_000 });
    // The last block shows where the data is: 60 spectra × 401 points (gasoline NIR).
    await expect(window.getByText("Data here · 60 × 401")).toBeVisible();

    // The drawer's Spectra tab draws the selected block's output from the preview route.
    await snv.getByText("SNV").click();
    const chart = window.getByRole("tabpanel").locator("canvas").first();
    await expect(chart).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => linePixels(chart), { timeout: 15_000 }).toBeGreaterThan(1000);
    await mkdir(SHOTS, { recursive: true });
    await window.screenshot({ path: resolve(SHOTS, "t4-08b-spectra-tab.png") });
  } finally {
    await app.close();
  }
});
