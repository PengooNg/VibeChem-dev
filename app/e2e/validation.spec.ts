// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/validation.spec.ts — T5.05c & T6.00b: a run with a missing wire says which block lacks
// which input (BUG #174); after the wire is drawn, the Inspector of the nested cross-validation
// shows the metrics above the parameters without scrolling at 1280 × 800, and both prediction
// plots open with accessible names, text summaries and hover sample-ID readouts.
import { expect, test } from "@playwright/test";

import { drawEdge, inspect } from "./pointer";
import { engineEvents, nodeOnCanvas, openProject, runAll, withApp } from "./qa";
import { edge, engineApi, importCsv, node, seedPipeline } from "./seed";

interface Outputs {
  outputs: { summary: { metrics: Record<string, number> } }[];
}

test("a missing wire is named, then metrics show without scrolling and both validation plots open", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    // The k-fold CV block's input is left unconnected.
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
        edge("nd_src", "spectra", "nd_pls", "spectra"),
        edge("nd_pls", "model", "nd_ncv", "model"),
        edge("nd_folds", "folds", "nd_ncv", "folds"),
      ],
    );
    // Auto-run would start its own run when the wire is drawn.
    await window.getByRole("button", { name: "Auto-run light blocks: on" }).click();
    await openProject(window);

    await window.getByRole("button", { name: "Run", exact: true }).click();
    await expect(window.getByRole("alert")).toContainText(
      "Cannot run. k-fold CV: the input “spectra” is not connected.",
    );

    await window.getByRole("alert").getByRole("button", { name: "Dismiss" }).click();
    const handle = (id: string, side: "source" | "target") =>
      nodeOnCanvas(window, id).locator(`.react-flow__handle.${side}[data-handleid="spectra"]`);
    await drawEdge(window, handle("nd_src", "source"), handle("nd_folds", "target"));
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

    const dock = window.getByRole("complementary", { name: "Inspector" });
    await inspect(
      window,
      nodeOnCanvas(window, "nd_ncv").getByText("Nested cross-validation"),
      dock.getByText("Prediction error (RMSECV)"),
    );

    // Metrics must be visible without scrolling at 1280 × 800 (T6.00b / R116 a).
    const panel = dock.getByRole("tabpanel");
    const metricsList = dock.getByLabel("Validation metrics");
    const visibleWithoutScroll = await metricsList.evaluate((el) => {
      const scroller = el.closest('[role="tabpanel"]');
      if (scroller === null) return false;
      const sRect = scroller.getBoundingClientRect();
      const mRect = el.getBoundingClientRect();
      return scroller.scrollTop === 0 && mRect.top >= sRect.top && mRect.bottom <= sRect.bottom;
    });
    expect(visibleWithoutScroll).toBe(true);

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
      expect(await shown(label)).toBe(Number(metrics[name]?.toPrecision(3)));
    }

    // Open both validation plots from the validation block.
    await dock.getByRole("button", { name: "Predicted vs measured" }).click();
    await dock.getByRole("button", { name: "Residuals" }).click();

    const predPlot = dock.getByRole("img", { name: "Predicted against measured (octane)" });
    const resPlot = dock.getByRole("img", { name: "Residuals against predicted (octane)" });
    await expect(predPlot.locator("canvas")).toBeVisible();
    await expect(resPlot.locator("canvas")).toBeVisible();

    const describedText = (plot: typeof predPlot) =>
      plot.evaluate((el) => {
        const id = el.getAttribute("aria-describedby") ?? "";
        return document.getElementById(id)?.textContent ?? "";
      });
    expect(await describedText(predPlot)).toContain("60 cross-validated predictions for octane");
    expect(await describedText(resPlot)).toContain("60 cross-validated residuals for octane");

    // Hover over each plot's data area and verify sample ID + values appear in the readout.
    for (const [plot, kind] of [
      [predPlot, "pred_vs_meas"],
      [resPlot, "residuals"],
    ] as const) {
      const over = plot.locator(".u-over");
      await over.scrollIntoViewIfNeeded();
      const rect = await over.boundingBox();
      expect(rect).not.toBeNull();
      const readout = dock.locator(`[data-scatter-readout="${kind}"]`);
      // Scan across the diagonal / middle band until a point lands inside the hit radius.
      let hit = false;
      for (const frac of [0.5, 0.35, 0.65, 0.25, 0.75, 0.45, 0.55]) {
        const yFrac = kind === "pred_vs_meas" ? 1 - frac : 0.5;
        await window.mouse.move(
          (rect?.x ?? 0) + (rect?.width ?? 0) * frac,
          (rect?.y ?? 0) + (rect?.height ?? 0) * yFrac,
        );
        const text = await readout.innerText();
        if (!text.includes("Move over a point")) {
          hit = true;
          break;
        }
      }
      expect(hit).toBe(true);
      await expect(readout).toContainText("Predicted");
    }
    await expect(panel).toBeVisible();
  });
});
