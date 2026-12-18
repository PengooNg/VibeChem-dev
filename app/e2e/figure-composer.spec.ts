// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/figure-composer.spec.ts — T6.12b cp3a: the figure composer builds a two-panel
// single-column figure from real engine plots, warns live on low font/DPI, and batch-exports
// real TIFF and PDF files to disk, then shows the post-export file size.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { engineEvents, nodeOnCanvas, openProject, runAll, withApp } from "./qa";
import { edge, engineApi, importCsv, node, seedPipeline } from "./seed";

async function selectNode(window: Page, id: string): Promise<void> {
  const nodeEl = nodeOnCanvas(window, id);
  await expect(nodeEl).toBeVisible({ timeout: 15_000 });
  await nodeEl.focus();
  await window.keyboard.press("Enter");
  await expect(nodeEl).toHaveClass(/selected/, { timeout: 10_000 });
}

function hasTiffMagic(bytes: Buffer): boolean {
  return (
    bytes.length >= 4 &&
    ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
      (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a))
  );
}

function formatFileSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;
}

test("figure composer exports a two-panel TIFF and PDF and shows live warnings", async () => {
  test.setTimeout(300_000);
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40, 160),
        node("nd_folds", "validate.kfold", { k: 3 }, 280, 320),
        node(
          "nd_pls",
          "model.pls",
          { n_components: 3, n_components_mode: "fixed" },
          280,
          140,
          "1.1.0",
        ),
        node("nd_cv", "validate.cv", {}, 560, 220, "1.1.0"),
      ],
      [
        edge("nd_src", "spectra", "nd_folds", "spectra"),
        edge("nd_src", "spectra", "nd_pls", "spectra"),
        edge("nd_pls", "model", "nd_cv", "model"),
        edge("nd_folds", "folds", "nd_cv", "folds"),
      ],
    );
    await openProject(window);
    await runAll(window, await engineEvents(window));

    // Plots tab: add the CV curve (panel a) and the influence plot (panel b).
    await selectNode(window, "nd_cv");
    await window.getByRole("tab", { name: "Plots", exact: true }).click();
    await expect(window.getByLabel("Plot type")).toBeVisible({ timeout: 15_000 });

    await window.getByLabel("Plot type").selectOption("cv_curve");
    await expect(window.getByRole("img", { name: "CV curve", exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await window.getByRole("button", { name: "Add to figure" }).click();

    await window.getByLabel("Plot type").selectOption("influence");
    await expect(window.getByRole("img", { name: "Influence", exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await window.getByRole("button", { name: "Add to figure" }).click();

    // Figure tab: single-column template, two labelled panels and the scaled preview.
    await window.getByRole("tab", { name: "Figure", exact: true }).click();
    await expect(window.getByRole("combobox", { name: "Template", exact: true })).toHaveValue(
      "single",
    );
    const figure = window
      .locator('[role="tabpanel"]')
      .filter({ has: window.getByRole("combobox", { name: "Template", exact: true }) });
    await expect(figure.getByText("85.0 × 31.9 mm")).toBeVisible();
    const panels = figure.getByRole("listitem");
    await expect(panels).toHaveCount(2);
    await expect(panels.nth(0).getByText("a", { exact: true })).toBeVisible();
    await expect(panels.nth(1).getByText("b", { exact: true })).toBeVisible();
    const preview = figure.getByRole("img", { name: "Figure composer", exact: true });
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.locator("polyline").count()).toBeGreaterThan(0);

    // Live preflight warnings: font below 6 pt and DPI below 300 appear and clear immediately.
    const fontInput = window.getByLabel("Font size (pt)");
    const dpiInput = window.getByLabel("DPI");
    const fontWarning = window.locator('[data-preflight-warning="FONT_BELOW_6PT"]');
    const dpiWarning = window.locator('[data-preflight-warning="DPI_BELOW_300"]');

    await fontInput.fill("5");
    await expect(fontWarning).toBeVisible();
    await expect(figure.getByText("5 pt")).toBeVisible();

    await dpiInput.fill("150");
    await expect(dpiWarning).toBeVisible();
    await expect(fontWarning).toBeVisible();

    await fontInput.fill("8");
    await expect(fontWarning).toHaveCount(0);
    await expect(dpiWarning).toBeVisible();

    await dpiInput.fill("300");
    await expect(dpiWarning).toHaveCount(0);
    await expect(window.locator("[data-preflight-warning]")).toHaveCount(0);

    // Batch export TIFF + PDF into a temporary folder outside the project directory.
    const outDir = await mkdtemp(join(tmpdir(), "vibechem-figure-out-"));
    try {
      await app.evaluate(({ dialog }, chosen) => {
        dialog.showOpenDialog = (() =>
          Promise.resolve({
            canceled: false,
            filePaths: [chosen],
          })) as typeof dialog.showOpenDialog;
      }, outDir);

      await expect(figure.getByRole("checkbox", { name: "TIFF" })).toBeChecked();
      await expect(figure.getByRole("checkbox", { name: "PDF" })).toBeChecked();
      await figure.getByRole("button", { name: "Batch export" }).click();

      const status = figure.locator('p[role="status"]').filter({ hasText: "figure.pdf" });
      await expect(status).toBeVisible({ timeout: 120_000 });

      const tiff = await readFile(join(outDir, "figure.tiff"));
      const pdf = await readFile(join(outDir, "figure.pdf"));
      expect(tiff.length).toBeGreaterThan(1024);
      expect(pdf.length).toBeGreaterThan(1024);
      expect(hasTiffMagic(tiff)).toBe(true);
      expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      await expect(status).toContainText(formatFileSize(pdf.length));
    } finally {
      await rm(outDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });
});
