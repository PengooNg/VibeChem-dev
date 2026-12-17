// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/templates.spec.ts — T6.15: the empty canvas offers template cards, starting from the
// NIR PLS nested-CV template fills the canvas with the dataset and replaces the blank start tab,
// runs, and exports its HTML report; the tab context menu saves a pipeline as a user template.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { engineEvents, nodeOnCanvas, openProject, runAll, withApp } from "./qa";
import { engineApi, importCsv, node, seedPipeline } from "./seed";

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
    await window.getByRole("button", { name: "Auto-run light blocks: on" }).click();
    await window
      .getByRole("button", {
        name: "NIR calibration: PLS with nested CV",
        exact: true,
      })
      .click();

    // The template's nodes are on the canvas and the blank starting tab has been replaced.
    for (const id of ["nd_src", "nd_snv", "nd_sg", "nd_pls", "nd_folds", "nd_cv"]) {
      await expect(nodeOnCanvas(window, id)).toBeVisible({ timeout: 15_000 });
    }
    await expect(tabs.getByRole("tab")).toHaveCount(1);
    await expect(tabs.getByRole("tab")).toHaveText("NIR calibration: PLS with nested CV");

    await runAll(window, await engineEvents(window));

    // Select the finished nested cross-validation node (Enter on the focused block selects it).
    const cvNode = nodeOnCanvas(window, "nd_cv");
    await expect(cvNode).toBeVisible({ timeout: 15_000 });
    await cvNode.focus();
    await window.keyboard.press("Enter");
    await expect(cvNode).toHaveClass(/selected/, { timeout: 10_000 });

    // Self-contained HTML report of the nested CV results.
    const outDir = mkdtempSync(join(tmpdir(), "vibechem-templates-out-"));
    try {
      const htmlPath = join(outDir, "report.html");
      await app.evaluate(({ dialog }, chosen) => {
        dialog.showSaveDialog = (() =>
          Promise.resolve({ canceled: false, filePath: chosen })) as typeof dialog.showSaveDialog;
      }, htmlPath);
      const toolbar = window.getByRole("toolbar", { name: "Execution controls" });
      await toolbar.getByRole("button", { name: "Export" }).click();
      const menu = window.getByRole("menu", { name: "Export" });
      await expect(menu).toBeVisible();
      await menu.getByRole("menuitem", { name: /Report \(HTML\)/ }).click();
      await expect.poll(() => existsSync(htmlPath), { timeout: 30_000 }).toBe(true);
      await expect(menu).toBeHidden();
      const html = readFileSync(htmlPath, "utf8");
      expect(html).toContain("<td>rmsecv</td>");
      expect(html).toContain("Bibliography");
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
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

    await window.getByRole("button", { name: "New from template" }).click();
    await window.getByRole("button", { name: "Explore: PCA" }).click();
    await expect(nodeOnCanvas(window, "nd_pca")).toBeVisible({ timeout: 15_000 });
    // The lone Dataset block's tab was the untouched start canvas: the template replaced it.
    await expect(window.getByRole("tablist", { name: "Pipelines" }).getByRole("tab")).toHaveCount(
      1,
    );
  });
});
