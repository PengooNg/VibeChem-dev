// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/validation.spec.ts — T5.05c & T6.00b: a run with a missing wire says which block lacks
// which input (BUG #174); after the wire is drawn, the Block panel of the nested cross-validation
// shows the metrics beside the parameters without scrolling at 1280 × 800, and predicted against
// measured with an accessible name, a text summary and a hover sample-ID readout.
import { expect, test } from "@playwright/test";

import { box, drawEdge, inspect } from "./pointer";
import {
  autoRunOff,
  blockPanel,
  engineEvents,
  nodeOnCanvas,
  openProject,
  runAll,
  withApp,
} from "./qa";
import { edge, engineApi, importCsv, node, seedPipeline } from "./seed";

interface Outputs {
  outputs: { summary: { metrics: Record<string, number> } }[];
}

test("a missing wire is named, then metrics show without scrolling and the validation plot reads out", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    // The input of the PLS block is left unconnected; opening leaves such a nested CV as it is.
    const pipelineId = await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40),
        node("nd_folds", "validate.kfold", { k: 5 }, 320, 300),
        node("nd_pls", "model.pls", { n_components: 8 }, 320, 80, "1.1.0"),
        node("nd_ncv", "validate.nested_cv", {}, 640, 180),
      ],
      [
        edge("nd_src", "spectra", "nd_folds", "spectra"),
        edge("nd_pls", "model", "nd_ncv", "model"),
        edge("nd_folds", "folds", "nd_ncv", "folds"),
      ],
    );
    // Auto-run would start its own run when the wire is drawn.
    await autoRunOff(window);
    await openProject(window);

    await window.getByRole("button", { name: "Run", exact: true }).click();
    await expect(window.getByRole("alert")).toContainText(
      "Cannot run. Partial least squares (PLS): This node needs features, but nothing is connected there. Connect a node that gives it.",
    );

    await window.getByRole("alert").getByRole("button", { name: "Dismiss" }).click();
    const handle = (id: string, side: "source" | "target") =>
      nodeOnCanvas(window, id).locator(`.react-flow__handle.${side}[data-handleid="spectra"]`);
    await drawEdge(window, handle("nd_src", "source"), handle("nd_pls", "target"));
    await expect(window.locator(".react-flow__edge")).toHaveCount(4);
    await runAll(window, await engineEvents(window));

    // Resize to 1280 × 800 before inspecting so the no-scroll metrics check uses the target size.
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 800);
    });
    await window
      .waitForFunction(
        () => globalThis.innerWidth === 1280 && globalThis.innerHeight <= 800,
        null,
        {
          timeout: 2000,
        },
      )
      .catch(() => undefined);

    const dock = blockPanel(window);
    const ncv = nodeOnCanvas(window, "nd_ncv");
    // The card shows the short title; the full name stays in its tooltip.
    await expect(ncv.getByTestId("block-widget")).toHaveAttribute(
      "title",
      /Nested cross-validation/,
    );
    await inspect(
      window,
      ncv.getByText("Nested CV", { exact: true }),
      dock.getByText("Prediction error (RMSECV)"),
    );

    // Metrics must be visible without scrolling at 1280 × 800 (T6.00b / R116 a).
    const metricsList = dock.getByLabel("Key numbers");
    const [panelBox, metricsBox] = [await box(dock), await box(metricsList)];
    expect(metricsBox.y).toBeGreaterThanOrEqual(panelBox.y);
    expect(metricsBox.y + metricsBox.height).toBeLessThanOrEqual(panelBox.y + panelBox.height);

    // The project is open again under the same id, so the API gives the numbers to compare with.
    const { outputs } = await (
      await engineApi(window)
    )<Outputs>(`${at}/pipelines/${pipelineId}/nodes/nd_ncv/outputs`);
    const metrics = outputs[0]?.summary.metrics ?? {};
    const shown = async (label: string) =>
      Number(
        (await dock.locator("dt", { hasText: label }).locator("+ dd").innerText()).replace(
          "−",
          "-",
        ),
      );
    for (const [label, name] of [
      ["Prediction error (RMSECV)", "rmsecv"],
      ["R² (cross-validation)", "r2cv"],
    ] as const) {
      expect(await shown(label)).toBe(Number(metrics[name]?.toPrecision(4)));
    }

    // Predicted against measured is drawn under the metrics, with its numbers in words.
    const plot = dock.locator('figure[data-plot="scatter"]');
    await plot.scrollIntoViewIfNeeded();
    await expect(plot).toContainText("Predicted against measured (octane)");
    const drawing = plot.getByRole("img");
    await expect(drawing).toHaveAccessibleName(/^60 points\. Measured .* Predicted /);

    // Hover along the 1:1 line until a point is near: its sample ID and values are read out.
    const area = await box(drawing);
    await expect(async () => {
      for (const at of [0.5, 0.35, 0.65, 0.25, 0.75, 0.45, 0.55]) {
        await window.mouse.move(area.x + area.width * at, area.y + area.height * (1 - at));
        const read = await plot.locator("[data-readout]").innerText();
        if (/\S+\s+Measured\s+[\d.]+\s+Predicted\s+[\d.]+/.test(read)) return;
      }
      throw new Error("no point read out");
    }).toPass({ timeout: 10_000 });
  });
});
