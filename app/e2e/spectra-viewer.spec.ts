// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/spectra-viewer.spec.ts — spectra viewer (TASKS.md T4.08a, T6.11b): 2,000 spectra redraw in
// < 100 ms, zoom, hover read-out and the density mode on the real chart module served by the dev
// renderer; the Quasar-level functions of the chart module; and every function on the real app with
// real engine output (group mean ± SD, rows linked to the lines, peak labels, colour by variable,
// inverted x, zoom and keyboard read-out, resampling, several outputs, width following the window).
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { _electron as electron, expect, type Locator, type Page, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { engineEvents, nodeOnCanvas, openProject, runAll, withApp } from "./qa";
import { edge, engineApi, node, post, seedPipeline, type Api } from "./seed";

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

test("the chart module: inverted x and raster, mean ± SD bands, peaks, selection, keyboard cursor", async () => {
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  try {
    const window = await app.firstWindow();
    const result = await window.evaluate(async () => {
      const modulePath = "/src/plots/spectraChart.ts";
      const { createSpectraChart } = (await import(/* @vite-ignore */ modulePath)) as {
        createSpectraChart: (
          el: HTMLElement,
          input: unknown,
        ) => {
          plot: {
            over: HTMLElement;
            scales: Record<string, { min: number; max: number; dir?: number }>;
            valToPos: (value: number, key: string, canvasPixels?: boolean) => number;
          };
          setDisplay: (display: unknown) => void;
          reset: () => void;
          zoomBy: (factor: number) => void;
          moveCursor: (stepsX: number, stepsY?: number) => void;
          cursorRow: () => number | undefined;
          clearCursor: () => void;
          destroy: () => void;
        };
      };
      const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
      const host = document.createElement("div");
      host.style.cssText = "position:fixed;left:0;top:0;width:1000px;height:300px;background:#fff";
      document.body.append(host);
      const points = 400;
      const x = Float32Array.from({ length: points }, (_, i) => 1100 + i * 3.5);
      // 40 spectra with three peaks of different height.
      const y = Array.from({ length: 40 }, (_, s) =>
        Float32Array.from({ length: points }, (_, i) => {
          const w = (x[i] ?? 0) / 100;
          return (
            0.2 +
            0.6 * Math.exp(-((w - 13) ** 2) / 2) +
            0.35 * Math.exp(-((w - 17) ** 2) / 0.6) +
            0.25 * Math.exp(-((w - 20) ** 2) / 0.8) +
            s / 1000
          );
        }),
      );
      const pixels = (): { ink: number; red: number } => {
        const canvas = host.querySelector("canvas");
        const context = canvas?.getContext("2d");
        if (!canvas || !context) return { ink: 0, red: 0 };
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        let ink = 0;
        let red = 0;
        for (let i = 0; i < data.length; i += 4) {
          if ((data[i + 3] ?? 0) === 0) continue;
          ink += 1;
          if (
            (data[i] ?? 0) > (data[i + 1] ?? 0) + 40 &&
            (data[i] ?? 0) > (data[i + 2] ?? 0) + 40
          ) {
            red += 1;
          }
        }
        return { ink, red };
      };
      const out: Record<string, unknown> = {};

      // Lines: keyboard cursor, zoom, fit, selection, bands and peak labels.
      let readout: Readout | null = null;
      const selected: number[] = [];
      const chart = createSpectraChart(host, {
        preview: { mode: "lines", x, y, rows: y.map((_, i) => i) },
        xLabel: "Wavelength (nm)",
        yLabel: "Absorbance",
        width: 1000,
        height: 300,
        onReadout: (r: Readout | null) => {
          readout = r;
        },
        onSelectRow: (row: number) => {
          selected.push(row);
        },
      });
      await frame();
      const fullMin = chart.plot.scales["x"]?.min ?? 0;
      const fullMax = chart.plot.scales["x"]?.max ?? 0;
      out.dir = chart.plot.scales["x"]?.dir;
      const plain = pixels();

      chart.moveCursor(1);
      await frame();
      out.keyReadout = readout;
      out.cursorRow = chart.cursorRow();
      chart.moveCursor(0, 5);
      await frame();
      out.keyReadoutAfterDown = readout;

      chart.zoomBy(0.7);
      await frame();
      const zoomed = chart.plot.scales["x"];
      out.zoomIn = [(zoomed?.min ?? 0) - fullMin, fullMax - (zoomed?.max ?? 0)];
      chart.zoomBy(1.4);
      await frame();
      chart.reset();
      await frame();
      out.afterReset = [chart.plot.scales["x"]?.min ?? 0, chart.plot.scales["x"]?.max ?? 0];
      chart.clearCursor();
      await frame();
      out.readoutAfterClear = readout;

      // A press released where it started selects the nearest spectrum; a drag does not.
      const over = chart.plot.over;
      const rect = over.getBoundingClientRect();
      const press = (index: number, line: number, drag: number) => {
        const left = chart.plot.valToPos(x[index] ?? 0, "x");
        const top = chart.plot.valToPos(y[line]?.[index] ?? 0, "y");
        const init = { bubbles: true, clientX: rect.left + left, clientY: rect.top + top };
        over.dispatchEvent(new PointerEvent("pointerdown", init));
        over.dispatchEvent(
          new PointerEvent("pointerup", { ...init, clientX: init.clientX + drag }),
        );
      };
      press(200, 7, 0);
      press(300, 12, 40);
      out.selected = [...selected];

      chart.setDisplay({ selectedRows: [7] });
      await frame();
      const withSelection = pixels();
      out.selectionRed = withSelection.red - plain.red;
      chart.setDisplay({
        selectedRows: [7],
        groups: [
          {
            mean: Float64Array.from(x, () => 0.5),
            sd: Float64Array.from(x, () => 0.1),
            colour: "#0072B2",
          },
        ],
      });
      await frame();
      out.bandInk = pixels().ink - withSelection.ink;
      chart.setDisplay({ selectedRows: [7], peakLabels: true });
      await frame();
      const withPeaks = pixels();
      chart.setDisplay({ selectedRows: [7] });
      await frame();
      out.peakInk = withPeaks.ink - pixels().ink;
      chart.destroy();

      // Inverted x: the first point sits on the right.
      const inverted = createSpectraChart(host, {
        preview: { mode: "lines", x, y, rows: y.map((_, i) => i) },
        xLabel: "Wavenumber (cm⁻¹) (reversed)",
        yLabel: "Absorbance",
        width: 1000,
        height: 300,
        invertX: true,
        onReadout: () => undefined,
      });
      await frame();
      out.invertedDir = inverted.plot.scales["x"]?.dir;
      out.invertedFirst = inverted.plot.valToPos(x[0] ?? 0, "x", true);
      out.invertedLast = inverted.plot.valToPos(x[points - 1] ?? 0, "x", true);
      inverted.destroy();

      // Density on an inverted axis: the raster is drawn flipped, from the right edge leftwards.
      const bins = 256;
      const columns = 200;
      const counts = new Uint16Array(columns * bins);
      for (let c = 0; c < columns; c++)
        for (let b = 100; b < 150; b++) counts[c * bins + b] = 1 + ((b * 7 + c) % 40);
      const dx = Float32Array.from({ length: columns }, (_, i) => 1100 + i * 3.5);
      const mean = Float32Array.from({ length: columns }, () => 0.5);
      const draws: { flip: number; at: number; width: number }[] = [];
      const original = CanvasRenderingContext2D.prototype.drawImage;
      type DrawImage = (this: CanvasRenderingContext2D, ...args: unknown[]) => void;
      const record: DrawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
        const matrix = this.getTransform();
        draws.push({ flip: matrix.a, at: matrix.e, width: Number(args[3] ?? 0) });
        (original as unknown as DrawImage).apply(this, args);
      };
      CanvasRenderingContext2D.prototype.drawImage =
        record as unknown as typeof CanvasRenderingContext2D.prototype.drawImage;
      const dense = createSpectraChart(host, {
        preview: {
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
        },
        xLabel: "Wavenumber (cm⁻¹) (reversed)",
        yLabel: "Absorbance",
        width: 1000,
        height: 300,
        invertX: true,
        onReadout: () => undefined,
      });
      await frame();
      CanvasRenderingContext2D.prototype.drawImage = original;
      out.densityDraw = draws[0];
      out.densityFirst = dense.plot.valToPos(dx[0] ?? 0, "x", true);
      out.densityLast = dense.plot.valToPos(dx[columns - 1] ?? 0, "x", true);
      out.densityRaster = pixels().ink;
      dense.destroy();
      return out;
    });

    // Lines: the axis runs left to right and the keyboard cursor reads a value.
    expect(result["dir"]).toBe(1);
    const keyReadout = result["keyReadout"] as Readout | null;
    expect(keyReadout?.x).toBeGreaterThan(1100);
    expect(keyReadout?.row).toBe(0);
    expect(result["cursorRow"]).toBe(0);
    // ArrowDown steps to the next spectrum at the same x.
    expect((result["keyReadoutAfterDown"] as Readout | null)?.row).toBe(5);
    // Zoom in keeps the middle of the view; fit brings the full range back.
    const zoomIn = result["zoomIn"] as [number, number];
    expect(zoomIn[0]).toBeGreaterThan(50);
    expect(zoomIn[1]).toBeGreaterThan(50);
    expect(result["afterReset"]).toEqual([1100, 2496.5]);
    expect(result["readoutAfterClear"]).toBeNull();
    // A click selects the row under the pointer; a drag-zoom selects nothing.
    expect(result["selected"]).toEqual([7]);
    // The mean ± SD band, the selected line and the peak labels add ink to the canvas.
    expect(result["bandInk"]).toBeGreaterThan(1000);
    expect(result["selectionRed"]).toBeGreaterThan(50);
    expect(result["peakInk"]).toBeGreaterThan(100);
    // Inverted x: the first point is drawn on the right.
    expect(result["invertedDir"]).toBe(-1);
    expect(result["invertedFirst"]).toBeGreaterThan(result["invertedLast"] as number);
    // Density on an inverted axis: one flipped draw from the position of the first point.
    const draw = result["densityDraw"] as { flip: number; at: number; width: number };
    expect(draw.flip).toBe(-1);
    expect(draw.at).toBeCloseTo(result["densityFirst"] as number, 3);
    expect(draw.width).toBeCloseTo(
      (result["densityFirst"] as number) - (result["densityLast"] as number),
      3,
    );
    expect(result["densityRaster"]).toBeGreaterThan(1000);
  } finally {
    await app.close();
  }
});

/** 40 spectral columns of a generated NIR table: 900 … 978 cm⁻¹. */
const AXIS = Array.from({ length: 40 }, (_, i) => String(900 + i * 2));

/** Write a table with a sample ID, a continuous `octane`, a two-class `batch` and spectra, and import it. */
async function importGenerated(
  api: Api,
  at: string,
  folder: string,
  name: string,
  rows: number,
): Promise<string> {
  const lines = [["sample", "octane", "batch", ...AXIS].join(",")];
  for (let row = 0; row < rows; row++) {
    const values = [
      `S${String(row)}`,
      String(50 + (row % 40)),
      `batch-${String(row % 2)}`,
      ...AXIS.map((_, column) =>
        (Math.sin(row / 7 + column / 5) * 0.4 + 0.5 + column * 0.002).toFixed(6),
      ),
    ];
    lines.push(values.join(","));
  }
  const path = join(folder, `${name}.csv`);
  await writeFile(path, `${lines.join("\n")}\n`, "utf8");
  const imported = await post<{ import_id: string }>(api, `${at}/imports`, {
    paths: [path],
    format_hint: "auto",
  });
  const dataset = await post<{ dataset_id: string }>(
    api,
    `${at}/imports/${imported.import_id}/commit`,
    {
      name,
      roles: {
        sample_id: "sample",
        group_id: "batch",
        y: ["octane"],
        class_label: null,
        metadata: [],
        spectral_columns: { from: AXIS[0] ?? "", to: AXIS[AXIS.length - 1] ?? "" },
        axis_unit: "cm-1",
        signal_unit: "absorbance",
      },
      interpolate_to: null,
    },
  );
  return dataset.dataset_id;
}

/** Select one block on the canvas and show its outputs in the Spectra tab. */
async function showSpectra(window: Page, id: string): Promise<Locator> {
  const block = nodeOnCanvas(window, id);
  await expect(block).toBeVisible({ timeout: 15_000 });
  await block.focus();
  await window.keyboard.press("Space"); // selects only; Enter opens the settings or the data source
  await expect(block).toHaveClass(/selected/, { timeout: 10_000 });
  await window.getByRole("tab", { name: "Spectra", exact: true }).click();
  const panel = window.getByRole("main").getByRole("tabpanel");
  await expect(panel.getByRole("img", { name: /Spectra plot/ })).toBeVisible({ timeout: 30_000 });
  return panel;
}

test("the Spectra tab: every Quasar-level function on real engine output", async () => {
  test.setTimeout(300_000);
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    const api = await engineApi(window);
    const { project_id } = await post<{ project_id: string }>(api, "/projects", {
      path: folder,
      name: "Spectra viewer",
    });
    const at = `/projects/${project_id}`;
    const datasetId = await importGenerated(api, at, folder, "NIR 40", 40);
    const singleId = await importGenerated(api, at, folder, "NIR 1", 1);
    await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40, 40),
        node("nd_snv", "preprocess.snv", { ddof: 1 }, 260, 40),
        node("nd_split", "split.random", { group_aware: false }, 480, 40),
        node("nd_one", "data.dataset", { dataset_id: singleId }, 40, 210),
      ],
      [
        edge("nd_src", "spectra", "nd_snv", "spectra"),
        edge("nd_snv", "spectra", "nd_split", "spectra"),
      ],
    );
    await openProject(window);
    await runAll(window, await engineEvents(window));

    // Remember every preview request, to see the width the display resolution asks for.
    await window.evaluate(() => {
      const page = globalThis as unknown as { previewUrls: string[]; fetch: typeof fetch };
      page.previewUrls = [];
      const original = page.fetch.bind(page);
      page.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        page.previewUrls.push(String(input));
        return original(input, init);
      }) as typeof fetch;
    });
    const requested = (needle: string): Promise<number> =>
      window.evaluate(
        (text) =>
          (globalThis as unknown as { previewUrls: string[] }).previewUrls.filter((url) =>
            url.includes(text),
          ).length,
        needle,
      );

    // R101 (c): cm⁻¹ is drawn reversed by default, and Invert X is always there.
    const panel = await showSpectra(window, "nd_snv");
    const plot = panel.getByRole("img", { name: /Spectra plot/ });
    const readout = panel.locator("p[aria-live='polite']");
    await expect(plot).toHaveAttribute("aria-label", /reversed/);
    const invert = panel.getByRole("button", { name: "Invert X" });
    await expect(invert).toHaveAttribute("aria-pressed", "true");
    await invert.click();
    await expect(invert).toHaveAttribute("aria-pressed", "false");
    await expect(plot).toHaveAttribute("aria-label", /Spectra plot/);
    await expect(plot).not.toHaveAttribute("aria-label", /reversed/);
    await invert.click();
    await expect(plot).toHaveAttribute("aria-label", /reversed/);

    // R101 (b): the rows of the table preview are listed, and a row and its line are selected together.
    const rowButtons = panel.locator("ul li button");
    await expect(rowButtons).toHaveCount(40);
    await rowButtons.nth(3).click();
    await expect(panel.getByText("1 selected")).toBeVisible();
    await expect(rowButtons.nth(3)).toHaveAttribute("aria-pressed", "true");
    // A click on the chart toggles the spectrum under the pointer.
    const box = await plot.boundingBox();
    if (box === null) throw new Error("the plot has no box");
    await window.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(panel.getByText("2 selected")).toBeVisible();
    await panel.getByRole("button", { name: "Clear selection" }).click();
    await expect(panel.getByText("0 selected")).toBeVisible();

    // Colour by variable: a two-class column gets a legend of labels, a continuous one a range bar.
    const colourBy = panel.getByLabel("Colour by");
    await expect(colourBy.locator("option")).toHaveCount(3); // None, group_id, octane
    await colourBy.selectOption("group_id");
    await expect(panel.locator("ul").first().locator("li")).toHaveCount(2);
    await expect(panel.locator("ul").first()).toContainText("batch-0");
    await colourBy.selectOption("octane");
    const rangeBar = panel.locator("span[style*='linear-gradient']").locator("xpath=..");
    await expect(rangeBar).toBeVisible();
    await expect(rangeBar).toContainText("50");
    await expect(rangeBar).toContainText("89");

    // Group mean ± SD and peak labels.
    const meanSd = panel.getByRole("button", { name: "Mean ± SD" });
    await meanSd.click();
    await expect(meanSd).toHaveAttribute("aria-pressed", "true");
    const peaks = panel.getByRole("button", { name: "Peak labels" });
    await peaks.click();
    await expect(peaks).toHaveAttribute("aria-pressed", "true");

    // R107: the keyboard alone reads a value and zooms; 0 fits the data again.
    await plot.focus();
    await window.keyboard.press("ArrowRight");
    await expect(readout).toContainText("cm⁻¹");
    const over = plot.locator(".u-over");
    const readAt = async (fraction: number): Promise<string> => {
      const at = await over.boundingBox();
      if (at === null) throw new Error("the plot area has no box");
      await window.mouse.move(at.x + at.width * 0.5, at.y + at.height / 2);
      await window.mouse.move(at.x + at.width * fraction, at.y + at.height / 2);
      await expect(readout).toContainText("cm⁻¹");
      return (await readout.textContent()) ?? "";
    };
    const before = await readAt(0.1);
    await plot.focus();
    await window.keyboard.press("Shift+Equal"); // "+"
    const zoomedIn = await readAt(0.1);
    expect(zoomedIn).not.toBe(before);
    await plot.focus();
    await window.keyboard.press("Minus"); // "-"
    await plot.focus();
    await window.keyboard.press("Digit0"); // "0"
    expect(await readAt(0.1)).toBe(before);
    // The toolbar buttons do the same.
    await panel.getByRole("button", { name: "Zoom in" }).click();
    expect(await readAt(0.1)).not.toBe(before);
    await panel.getByRole("button", { name: "Reset zoom" }).click();
    expect(await readAt(0.1)).toBe(before);

    // Display resampling: the engine is asked for the chosen width.
    const resolution = panel.getByLabel("Display resolution");
    await resolution.selectOption("512");
    await expect.poll(() => requested("width=512"), { timeout: 15_000 }).toBeGreaterThan(0);
    await resolution.selectOption("auto");

    // R101 (g): the chart follows the window.
    const widthOf = async (): Promise<number> => (await plot.boundingBox())?.width ?? 0;
    const wide = await widthOf();
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(900, 900);
    });
    await expect.poll(widthOf, { timeout: 15_000 }).toBeLessThan(wide - 100);

    // R101 (f): a block with several Spectra outputs offers a picker.
    const splitPanel = await showSpectra(window, "nd_split");
    const picker = splitPanel.getByLabel("Spectra output");
    await expect(picker.locator("option")).toHaveCount(2);
    const summary = async (): Promise<string> =>
      splitPanel.getByRole("img", { name: /Spectra plot/ }).evaluate((element) => {
        const id = element.getAttribute("aria-describedby") ?? "";
        return document.getElementById(id)?.textContent?.trim() ?? "";
      });
    const first = await summary();
    await picker.selectOption("test");
    await expect.poll(summary, { timeout: 15_000 }).not.toBe(first);

    // R101 (e): one spectrum cannot be drawn as a density.
    const single = await showSpectra(window, "nd_one");
    await expect(single.getByRole("button", { name: "Density" })).toBeDisabled();
    await expect(single.getByRole("button", { name: "Lines" })).toBeEnabled();

    await mkdir(SHOTS, { recursive: true });
    await window.screenshot({ path: resolve(SHOTS, "t6-11b-spectra-tab.png") });
  });
});
