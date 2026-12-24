// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/stage8-plots.spec.ts — smoke test of Phase 7 Stage 8 in the real app: a plot block added
// from the Block Menu draws its figure in the Right drawer and the Block panel.
import { expect, test } from "@playwright/test";

import {
  autoRunOff,
  blockPanel,
  engineEvents,
  nodeOnCanvas,
  openProject,
  runAll,
  showResults,
  withApp,
} from "./qa";
import { engineApi, importCsv, node, seedPipeline } from "./seed";

test("a Spectra plot block draws its figure in the Results tab and in its Block panel", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    await seedPipeline(
      api,
      at,
      [node("nd_src", "data.dataset", { dataset_id: datasetId }, 40)],
      [],
    );
    await autoRunOff(window);
    await openProject(window);

    // Added from the Block Menu beside the selected Dataset, the block is wired to it.
    const source = nodeOnCanvas(window, "nd_src");
    await source.focus();
    await window.keyboard.press("Space");
    await expect(source).toHaveClass(/selected/);
    const library = window.getByRole("complementary", { name: "Blocks" });
    await library.getByRole("searchbox").fill("Spectra plot");
    await library.getByRole("button", { name: "Spectra plot", exact: true }).first().press("Enter");
    await expect(window.locator(".react-flow__node")).toHaveCount(2);
    await expect(window.locator(".react-flow__edge")).toHaveCount(1);
    await runAll(window, await engineEvents(window));

    const plotId = await window
      .locator('.react-flow__node:not([data-id="nd_src"])')
      .getAttribute("data-id");
    const results = await showResults(window, plotId ?? "");
    const drawn = results.locator('[data-figure-kind="spectra"]').getByRole("img");
    // 60 spectra × 401 points of gasoline NIR.
    await expect(drawn).toHaveAttribute("data-point-count", "24060", { timeout: 30_000 });
    await expect(drawn.locator("canvas")).toBeVisible();

    // The Block panel of the plot block shows the same figure.
    await nodeOnCanvas(window, plotId ?? "").focus();
    await window.keyboard.press("Enter");
    const panel = blockPanel(window);
    await expect(panel.locator('[data-figure-kind="spectra"]').getByRole("img")).toBeVisible({
      timeout: 30_000,
    });
  });
});
