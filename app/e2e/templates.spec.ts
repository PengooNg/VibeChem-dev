// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/templates.spec.ts — T6.15: the empty canvas offers template cards, starting from the
// NIR PLS nested-CV template fills the canvas with the dataset and replaces the blank start tab,
// runs, and exports its HTML report; the tab context menu saves a pipeline as a user template.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  autoRunOff,
  clickAppMenu,
  clickNewProject,
  engineEvents,
  nodeOnCanvas,
  openProject,
  pickInMenu,
  runAll,
  withApp,
} from "./qa";
import { engineApi, importCsv, node, projectDatasets, seedPipeline } from "./seed";

test("start from the NIR PLS template, run nested CV and export its HTML report", async () => {
  test.setTimeout(240_000);
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    const api = await engineApi(window);
    await importCsv(api, folder);
    await openProject(window);
    const tabs = window.getByRole("tablist", { name: "Pipelines" });
    await expect(tabs.getByRole("tab")).toHaveCount(1, { timeout: 15_000 });

    // The empty canvas offers the template cards.
    await expect(window.getByRole("heading", { name: "Start from a template" })).toBeVisible({
      timeout: 15_000,
    });
    await autoRunOff(window);
    await window.getByRole("button", { name: /^NIR calibration: PLS with nested CV/ }).click();

    // The template's nodes are on the canvas and the blank starting tab has been replaced.
    // Its folds are a test of the Validation node, not a block of their own.
    for (const id of ["nd_src", "nd_snv", "nd_sg", "nd_pls", "nd_cv"]) {
      await expect(nodeOnCanvas(window, id)).toBeVisible({ timeout: 15_000 });
    }
    await expect(window.locator(".react-flow__node")).toHaveCount(5);
    await expect(tabs.getByRole("tab")).toHaveCount(1);
    await expect(tabs.getByRole("tab")).toHaveText("NIR calibration: PLS with nested CV");

    await runAll(window, await engineEvents(window));

    // Self-contained HTML report of the nested CV results.
    const outDir = mkdtempSync(join(tmpdir(), "vibechem-templates-out-"));
    try {
      const htmlPath = join(outDir, "report.html");
      await app.evaluate(({ dialog }, chosen) => {
        dialog.showSaveDialog = (() =>
          Promise.resolve({ canceled: false, filePath: chosen })) as typeof dialog.showSaveDialog;
      }, htmlPath);
      await pickInMenu(window, "Save and export options", "Export report…");
      const dialog = window.getByRole("dialog", { name: "Export report" });
      await dialog.getByRole("button", { name: "Export", exact: true }).click();
      await expect.poll(() => existsSync(htmlPath), { timeout: 30_000 }).toBe(true);
      const html = readFileSync(htmlPath, "utf8");
      expect(html).toContain("<td>Prediction error (RMSECV)</td>");
      expect(html).toContain("References");
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});

test("Example datasets: from the start screen and Help, into the NIR PLS template, which runs", async () => {
  test.setTimeout(240_000);
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await clickNewProject(window);
    await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved", {
      timeout: 30_000,
    });
    await autoRunOff(window);
    const main = window.getByRole("main");
    const panel = window.getByRole("dialog", { name: "Import data" });
    const commit = panel.getByRole("button", { name: /^Import/ });

    // The start screen opens the import window on the example; no file dialog is asked.
    await main.getByRole("button", { name: /^Wheat flour NIR/ }).click();
    await expect(commit).toBeEnabled({ timeout: 30_000 });
    await expect(panel).toContainText("example-wheat-nir");
    await window.keyboard.press("Escape");
    await expect(panel).toBeHidden();

    // Help → Example datasets → Wheat flour NIR fills the template's empty Dataset block.
    await main.getByRole("button", { name: /^NIR calibration: PLS with nested CV/ }).click();
    await expect(nodeOnCanvas(window, "nd_cv")).toBeVisible({ timeout: 15_000 });
    await clickAppMenu(app, "help.example_data:wheat_nir");
    await commit.click({ timeout: 30_000 });
    await expect(panel).toBeHidden({ timeout: 30_000 });
    await expect(window.locator(".react-flow__node")).toHaveCount(5);
    expect(await projectDatasets(window, folder)).toMatchObject([
      { n_samples: 72, n_variables: 160 },
    ]);
    await runAll(window, await engineEvents(window));
  });
});

test("the tab context menu saves a pipeline as a user template", async () => {
  test.setTimeout(240_000);
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    await seedPipeline(
      api,
      at,
      [node("nd_src", "data.dataset", { dataset_id: datasetId }, 40, 120)],
      [],
    );
    await openProject(window);

    const tab = window.getByRole("tablist", { name: "Pipelines" }).getByRole("tab").first();
    await expect(tab).toBeVisible({ timeout: 15_000 });
    await tab.click({ button: "right" });
    await window.getByRole("menuitem", { name: "Save as template" }).click();

    await expect
      .poll(
        async () => {
          const { templates } = await api<{
            templates: { kind: string; name: string | null; n_nodes: number }[];
          }>("/templates");
          return templates.find((t) => t.kind === "user");
        },
        { timeout: 15_000 },
      )
      .toMatchObject({ kind: "user", name: "Pipeline 1", n_nodes: 1 });
  });
});

test("with a block on the canvas no cards cover it; the tab bar starts a template", async () => {
  test.setTimeout(240_000);
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    await seedPipeline(
      api,
      at,
      [node("nd_src", "data.dataset", { dataset_id: datasetId }, 40, 120)],
      [],
    );
    await openProject(window);

    await expect(nodeOnCanvas(window, "nd_src")).toBeVisible({ timeout: 15_000 });
    await expect(window.getByRole("heading", { name: "Start from a template" })).toBeHidden();

    await pickInMenu(window, "New from template", "Explore: PCA");
    await expect(nodeOnCanvas(window, "nd_pca")).toBeVisible({ timeout: 15_000 });
    // The lone Dataset block's tab was the untouched start canvas: the template replaced it.
    await expect(window.getByRole("tablist", { name: "Pipelines" }).getByRole("tab")).toHaveCount(
      1,
    );
  });
});
