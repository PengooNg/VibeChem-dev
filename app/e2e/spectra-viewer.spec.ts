// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/spectra-viewer.spec.ts — spectra viewer (TASKS.md T4.08a): 2,000 spectra redraw in < 100 ms,
// zoom, hover read-out and the density mode, on the real chart module served by the dev renderer.
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

import { _electron as electron, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";

const APP_DIR = resolve(import.meta.dirname, "..");
const SHOTS = resolve(APP_DIR, "..", ".playwright-cli");

interface Readout {
  x: number;
  y: number;
  row?: number;
  sd?: number;
  count?: number;
}

interface Timing {
  firstDraw: number;
  zoomRedraw: number;
  readout: Readout | null;
  zoomed: [number, number];
  densityDraw: number;
  densityReadout: Readout | null;
  rasterPixels: number;
}

test("2,000 spectra redraw in under 100 ms; zoom, read-out and density work", async () => {
  await mkdir(SHOTS, { recursive: true });
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  try {
    const window = await app.firstWindow();
    const timing = await window.evaluate(async (): Promise<Timing> => {
      const modulePath = "/src/plots/spectraChart.ts";
      const { createSpectraChart } = (await import(/* @vite-ignore */ modulePath)) as {
        createSpectraChart: (
          el: HTMLElement,
          input: unknown,
        ) => {
          plot: {
            setScale: (key: string, range: { min: number; max: number }) => void;
            setCursor: (pos: { left: number; top: number }) => void;
            scales: Record<string, { min: number; max: number }>;
          };
          destroy: () => void;
        };
      };
      const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
      const host = document.createElement("div");
      host.style.cssText = "position:fixed;left:0;top:0;width:1000px;height:300px;background:#fff";
      document.body.append(host);

      // 2,000 NIR-like spectra of 400 points: the largest lines preview the engine sends.
      const points = 400;
      const x = Float32Array.from({ length: points }, (_, i) => 1100 + i * 3.5);
      const y = Array.from({ length: 2000 }, (_, s) =>
        Float32Array.from(
          { length: points },
          (_, i) => Math.sin(i / 25 + s / 300) * 0.4 + 0.5 + s / 20000,
        ),
      );
      let readout: Readout | null = null;
      const input = (preview: unknown) => ({
        preview,
        xLabel: "Wavelength (nm)",
        yLabel: "log(1/R)",
        width: 1000,
        height: 300,
        onReadout: (r: Readout | null) => {
          readout = r;
        },
      });

      let t0 = performance.now();
      const chart = createSpectraChart(
        host,
        input({ mode: "lines", x, y, rows: y.map((_, i) => i) }),
      );
      await frame();
      const firstDraw = performance.now() - t0;

      // A zoom redraws every line over the new range.
      t0 = performance.now();
      chart.plot.setScale("x", { min: 1300, max: 1800 });
      await frame();
      const zoomRedraw = performance.now() - t0;
      const zoomed: [number, number] = [
        chart.plot.scales["x"]?.min ?? 0,
        chart.plot.scales["x"]?.max ?? 0,
      ];

      chart.plot.setCursor({ left: 500, top: 150 });
      await frame();
      const lineReadout = readout as Readout | null;
      chart.destroy();

      // Density: 1,000 columns × 256 bins, a band of counts around the middle.
      const bins = 256;
      const columns = 1000;
      const counts = new Uint16Array(columns * bins);
      for (let c = 0; c < columns; c++)
        for (let b = 100; b < 150; b++) counts[c * bins + b] = 1 + ((b * 7 + c) % 40);
      const dx = Float32Array.from({ length: columns }, (_, i) => 1100 + i * 1.4);
      const mean = Float32Array.from({ length: columns }, () => 0.5);
      t0 = performance.now();
      const dense = createSpectraChart(
        host,
        input({
          mode: "density",
          x: dx,
          mean,
          sdLo: mean.map((v) => v - 0.05),
          sdHi: mean.map((v) => v + 0.05),
          counts,
          bins,
          yMin: 0,
          yMax: 1,
          nSpectra: 5000,
        }),
      );
      await frame();
      const densityDraw = performance.now() - t0;
      dense.plot.setCursor({ left: 500, top: 150 });
      await frame();
      const densityReadout = readout as Readout | null;

      // Pixels of the raster colour (teal): the raster is drawn under the lines.
      const canvas = host.querySelector("canvas");
      let rasterPixels = 0;
      const context = canvas?.getContext("2d");
      if (canvas && context) {
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        for (let i = 0; i < data.length; i += 4)
          if ((data[i + 3] ?? 0) > 0 && (data[i + 1] ?? 0) > (data[i] ?? 0) + 40) rasterPixels += 1;
      }
      return {
        firstDraw,
        zoomRedraw,
        readout: lineReadout,
        zoomed,
        densityDraw,
        densityReadout,
        rasterPixels,
      };
    });

    // 2,000 spectra redraw in < 100 ms (the measure includes one animation frame). Shared CI
    // runners (Windows especially) are slower and noisier, so CI allows 250 ms; the 100 ms target
    // is still checked on a developer machine (decision by Quan, issue #157 PR).
    test
      .info()
      .annotations.push({ type: "zoom redraw ms", description: String(timing.zoomRedraw) });
    expect(timing.zoomRedraw).toBeLessThan(process.env.CI ? 250 : 100);
    expect(timing.zoomed).toEqual([1300, 1800]);
    // Hover: the read-out names the axis value under the pointer and the nearest spectrum's row.
    expect(timing.readout?.x).toBeGreaterThan(1100);
    expect(timing.readout?.row).toBeGreaterThanOrEqual(0);
    // Density: raster drawn, read-out has mean ± SD and a count.
    expect(timing.rasterPixels).toBeGreaterThan(1000);
    expect(timing.densityReadout?.sd).toBeCloseTo(0.05, 3);
    expect(timing.densityReadout?.count).toBeGreaterThanOrEqual(0);
    await window.screenshot({ path: resolve(SHOTS, "t4-08a-density-chart.png") });
    // The numbers go to the PR description.
    console.log(`T4.08a timing: ${JSON.stringify(timing)}`);
  } finally {
    await app.close();
  }
});
