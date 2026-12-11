// SPDX-License-Identifier: GPL-3.0-or-later
// app/e2e/qa-6-rerun.spec.ts — QA.md §9.1 item 6: after one parameter changes, Run computes only
// that block and the blocks downstream of it; the other branch comes from the cache.
import { expect, test } from "@playwright/test";

import { inspect } from "./pointer";
import { engineEvents, type EngineEvent, nodeOnCanvas, openProject, runAll, withApp } from "./qa";
import { edge, engineApi, importCsv, node, seedPipeline } from "./seed";

/** The nodes the run computed: a cached node goes to done without ever running (DATA_MODEL.md §3). */
const computed = (events: EngineEvent[]) =>
  [
    ...new Set(
      events
        .filter((e) => e.type === "node.state" && e.data["state"] === "running")
        .map((e) => String(e.data["node_id"])),
    ),
  ].sort();

test("changing one parameter re-runs only that block and what follows it", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    // Dataset → Savitzky–Golay → SNV, and Dataset → Detrend beside it.
    await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40),
        node("nd_sg", "preprocess.savgol", { window: 11 }, 320),
        node("nd_snv", "preprocess.snv", { ddof: 1 }, 600),
        node("nd_detrend", "preprocess.detrend", {}, 320, 260),
      ],
      [
        edge("nd_src", "spectra", "nd_sg", "spectra"),
        edge("nd_sg", "spectra", "nd_snv", "spectra"),
        edge("nd_src", "spectra", "nd_detrend", "spectra"),
      ],
    );
    // Auto-run would compute the edit before Run is pressed.
    await window.getByRole("button", { name: "Auto-run light blocks: on" }).click();
    await openProject(window);
    const events = await engineEvents(window);
    expect(computed(await runAll(window, events))).toEqual(["nd_detrend", "nd_sg", "nd_snv"]);

    const state = (id: string, value: string) =>
      nodeOnCanvas(window, id).locator(`[data-state="${value}"]`);
    await inspect(
      window,
      nodeOnCanvas(window, "nd_sg").getByText("Savitzky–Golay"),
      window.locator('[data-param-id="window"] input'),
    );
    await window.locator('[data-param-id="window"] input').fill("15");
    await expect(state("nd_sg", "stale")).toBeVisible();
    await expect(state("nd_snv", "stale")).toBeVisible();
    await expect(state("nd_detrend", "done")).toBeVisible();

    expect(computed(await runAll(window, events))).toEqual(["nd_sg", "nd_snv"]);
    await expect(state("nd_snv", "done")).toBeVisible();
  });
});
