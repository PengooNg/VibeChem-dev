// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/skeleton.spec.ts — launch → open a project → Run → the SNV output is drawn (TASKS.md T0.10,
// on the real run and preview routes since T4.08b removed the walking skeleton).
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

import { expectOutputShape, openProject, showResults, withApp } from "./qa";
import { seedSnvProject } from "./seed";

const APP_DIR = resolve(import.meta.dirname, "..");
const SHOTS = resolve(APP_DIR, "..", ".playwright-cli");

test("open a project, Run, the SNV spectra are drawn", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const run = window.getByRole("button", { name: "Run", exact: true });
    await expect(run).toBeDisabled(); // nothing drawn yet
    await seedSnvProject(window, folder);
    await openProject(window);

    await expect(run).toBeEnabled();
    await run.click();
    const snv = window.locator('.react-flow__node[data-id="nd_snv"]');
    await expect(snv.locator('[data-state="done"]')).toBeVisible({ timeout: 90_000 });
    // 60 spectra × 401 points (gasoline NIR) came through.
    await expectOutputShape(window, snv.getByText("SNV"), "60 × 401");

    // The Results tab of the Right drawer draws the selected block's output from the preview route.
    const results = await showResults(window, "nd_snv");
    const chart = results.getByRole("img", { name: /^60 spectra, Wavelength/ });
    await expect(chart).toBeVisible({ timeout: 30_000 });
    const lines = chart.locator('path[data-series="after"]');
    await expect
      .poll(async () => (await lines.getAttribute("d"))?.length ?? 0, { timeout: 15_000 })
      .toBeGreaterThan(1000);
    await mkdir(SHOTS, { recursive: true });
    await window.screenshot({ path: resolve(SHOTS, "t4-08b-snv-results.png") });
  });
});
