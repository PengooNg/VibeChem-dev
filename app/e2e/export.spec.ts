// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/export.spec.ts — T6.14b: after a run with a finished Results node, the Export menu
// disables the report items until one finished block is selected, then exports a self-contained
// HTML report, prints a PDF report (cleaning its temporary folder), and exports a runnable
// Python script whose metrics come from the same pipeline.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { expect, test } from "@playwright/test";

import { engineEvents, nodeOnCanvas, openProject, runAll, withApp } from "./qa";
import { edge, engineApi, importCsv, node, seedPipeline } from "./seed";

const REPORT_TMP_PREFIX = "vibechem-report-";

/** Directories in the OS temp folder that the PDF report printer uses for its HTML. */
function reportTempDirs(): string[] {
  const base = tmpdir();
  return readdirSync(base).filter((name) => {
    if (!name.startsWith(REPORT_TMP_PREFIX)) return false;
    try {
      return statSync(join(base, name)).isDirectory();
    } catch {
      return false;
    }
  });
}

test("report exports need one finished block, then export HTML, PDF and a runnable Python script", async () => {
  test.setTimeout(240_000);
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40, 120),
        node("nd_snv", "preprocess.snv", {}, 300, 120),
        node("nd_kfold", "validate.kfold", { k: 3 }, 300, 320),
        node(
          "nd_pls",
          "model.pls",
          { n_components: 4, n_components_mode: "fixed" },
          560,
          120,
          "1.1.0",
        ),
        node("nd_cv", "validate.cv", {}, 820, 220, "1.1.0"),
      ],
      [
        edge("nd_src", "spectra", "nd_kfold", "spectra"),
        edge("nd_src", "spectra", "nd_snv", "spectra"),
        edge("nd_snv", "spectra", "nd_pls", "spectra"),
        edge("nd_pls", "model", "nd_cv", "model"),
        edge("nd_kfold", "folds", "nd_cv", "folds"),
      ],
    );

    await window.getByRole("button", { name: "Auto-run light blocks: on" }).click();
    await openProject(window);
    await runAll(window, await engineEvents(window));

    // The engine refuses exports inside the project folder, so write them to a sibling temp folder.
    const outDir = mkdtempSync(join(tmpdir(), "vibechem-export-out-"));
    try {
      const toolbar = window.getByRole("toolbar", { name: "Execution controls" });
      const exportButton = toolbar.getByRole("button", { name: "Export" });
      const menu = window.getByRole("menu", { name: "Export" });
      const openExportMenu = async () => {
        await exportButton.click();
        await expect(menu).toBeVisible();
      };
      const stubSaveDialog = async (target: string) => {
        await app.evaluate(({ dialog }, chosen) => {
          dialog.showSaveDialog = (() =>
            Promise.resolve({ canceled: false, filePath: chosen })) as typeof dialog.showSaveDialog;
        }, target);
      };

      // With no node selected both report items are disabled and explain why.
      await openExportMenu();
      const htmlItem = menu.getByRole("menuitem", { name: /Report \(HTML\)/ });
      const pdfItem = menu.getByRole("menuitem", { name: /Report \(PDF\)/ });
      await expect(htmlItem).toBeDisabled();
      await expect(pdfItem).toBeDisabled();
      await expect(htmlItem).toContainText("Select one finished block");
      await expect(pdfItem).toContainText("Select one finished block");
      await window.keyboard.press("Escape");
      await expect(menu).toBeHidden();

      // Select the finished cross-validation node (Enter on the focused block selects it).
      const cvNode = nodeOnCanvas(window, "nd_cv");
      await expect(cvNode).toBeVisible({ timeout: 15_000 });
      await cvNode.focus();
      await window.keyboard.press("Enter");
      await expect(cvNode).toHaveClass(/selected/, { timeout: 10_000 });

      // 1. Self-contained HTML report of the CV results.
      const htmlPath = join(outDir, "report.html");
      await stubSaveDialog(htmlPath);
      await openExportMenu();
      await menu.getByRole("menuitem", { name: /Report \(HTML\)/ }).click();
      await expect.poll(() => existsSync(htmlPath), { timeout: 30_000 }).toBe(true);
      await expect(menu).toBeHidden();
      const html = readFileSync(htmlPath, "utf8");
      expect(html).toContain("Pipeline 1");
      expect(html).toContain("<td>rmsecv</td>");
      expect(html).toContain("Bibliography");
      expect(html.toLowerCase()).not.toContain("<script");

      // 2. PDF report printed from the same HTML; the temporary report folder must be removed.
      const beforeReportDirs = new Set(reportTempDirs());
      const pdfPath = join(outDir, "report.pdf");
      await stubSaveDialog(pdfPath);
      await openExportMenu();
      await menu.getByRole("menuitem", { name: /Report \(PDF\)/ }).click();
      await expect.poll(() => existsSync(pdfPath), { timeout: 60_000 }).toBe(true);
      await expect(menu).toBeHidden();
      const pdf = readFileSync(pdfPath);
      expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      expect(pdf.byteLength).toBeGreaterThan(2000);
      await expect
        .poll(() => reportTempDirs().filter((name) => !beforeReportDirs.has(name)), {
          timeout: 15_000,
        })
        .toEqual([]);

      // 3. Python script export runs against the project folder and reports the CV metrics.
      const scriptPath = join(outDir, "pipeline.py");
      await stubSaveDialog(scriptPath);
      await openExportMenu();
      await menu.getByRole("menuitem", { name: /Python script \(\.py\)/ }).click();
      await expect.poll(() => existsSync(scriptPath), { timeout: 30_000 }).toBe(true);
      await expect(menu).toBeHidden();
      const script = readFileSync(scriptPath, "utf8");
      expect(script).toContain("PIPELINE = json.loads(");
      let output: string;
      try {
        output = execFileSync("uv", ["run", "python", scriptPath], {
          cwd: resolve(import.meta.dirname, "..", ".."),
          encoding: "utf8",
          timeout: 120_000,
        });
      } catch (error) {
        // Only a missing `uv` is skipped (said in the test report, never hidden); a script
        // failure still fails the test. Metric parity with the app is covered by the engine test.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        test
          .info()
          .annotations.push({ type: "skipped", description: "uv not on PATH: script not run" });
        return;
      }
      const summary = JSON.parse(output) as Record<
        string,
        { kind: string; metrics: Record<string, number> }
      >;
      expect(summary["nd_cv"]?.metrics["rmsecv"]).toBeGreaterThan(0);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
