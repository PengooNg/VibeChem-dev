// SPDX-License-Identifier: GPL-3.0-or-later
// app/e2e/qa-5-import.spec.ts — QA.md §9.1 item 5: the reference CSV is imported and its column
// roles are suggested correctly (testdata/datasets/PROVENANCE.md: sample id, octane, 900–1700 nm).
// The app has no import screen yet, so the import goes through the app's own engine.
import { expect, test } from "@playwright/test";

import { openProject, withApp } from "./qa";
import { edge, engineApi, importCsv, node, seedPipeline } from "./seed";

test("the reference CSV gets the right suggested roles and runs in the app", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId, roles } = await importCsv(api, folder);
    expect(roles).toMatchObject({
      sample_id: "sample",
      group_id: null,
      y: ["octane"],
      class_label: null,
      metadata: [],
      spectral_columns: { from: "900", to: "1700", axis_unit: "nm" },
    });
    await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40),
        node("nd_snv", "preprocess.snv", { ddof: 1 }, 320),
      ],
      [edge("nd_src", "spectra", "nd_snv", "spectra")],
    );
    await openProject(window);
    await window.getByRole("button", { name: "Run", exact: true }).click();
    // 60 samples × 401 wavelengths reached the canvas.
    await expect(window.getByText("Data here · 60 × 401")).toBeVisible({ timeout: 90_000 });
  });
});
