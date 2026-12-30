// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/spectra-viewer.spec.ts — spectra viewer (TASKS.md T4.08a, T6.11b): 2,000 spectra redraw in
// < 100 ms, zoom, hover read-out and the density mode on the real chart module served by the dev
// renderer; the Quasar-level functions of the chart module; and, on the real app with real engine
// output, what the Stage 8 UI offers: the `plot.spectra` block in the Results tab (colour by variable,
// hover read-out, zoom, range slider, lock, width following the window) and the Results tab's spectra
// (inverted cm⁻¹ axis, several outputs, one spectrum).
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { _electron as electron, expect, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { box } from "./pointer";
import { engineEvents, openProject, runAll, showResults, withApp } from "./qa";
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
      // No pointer events: a real mouse move over the host would take the cursor from the test.
      // Its own events are dispatched on the elements, which this does not stop.
      host.style.cssText =
        "position:fixed;left:0;top:0;width:1000px;height:300px;background:#fff;pointer-events:none";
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
      // No pointer events: a real mouse move over the host would take the cursor from the test.
      // Its own events are dispatched on the elements, which this does not stop.
      host.style.cssText =
        "position:fixed;left:0;top:0;width:1000px;height:300px;background:#fff;pointer-events:none";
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

/** A number of the chart read-out, which writes a true minus sign. */
const xOf = (readout: string): number =>
  Number(/([−-]?[\d.]+)\s?cm⁻¹/.exec(readout)?.[1]?.replace("−", "-") ?? Number.NaN);

test("plot.spectra and the Results tab: spectra functions on real engine output", async () => {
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
        node("nd_plot", "plot.spectra", { color_by: "group_id" }, 280, 40),
        node("nd_split", "split.random", { group_aware: false }, 280, 210),
        node("nd_one", "data.dataset", { dataset_id: singleId }, 40, 380),
      ],
      [
        edge("nd_src", "spectra", "nd_plot", "spectra"),
        edge("nd_src", "spectra", "nd_split", "spectra"),
      ],
    );
    await openProject(window);
    await runAll(window, await engineEvents(window));

    // Colour by variable: the two classes of `group_id` get a legend of labels.
    const results = await showResults(window, "nd_plot");
    const figure = results.locator('[data-figure-kind="spectra"]');
    const plot = figure.getByRole("img", { name: /Spectra plot/ });
    await expect(plot).toHaveAttribute("data-point-count", String(40 * AXIS.length), {
      timeout: 30_000,
    });
    await expect(plot).toHaveAttribute("data-x-label", /cm⁻¹/);
    const legend = figure.getByRole("listitem");
    await expect(legend).toHaveText(["batch-0", "batch-1"]);

    // Hover: the read-out names the spectrum and the axis value under the pointer.
    const readout = figure.locator("[data-readout]");
    const over = plot.locator(".u-over");
    const readAt = async (fraction: number): Promise<string> => {
      await over.scrollIntoViewIfNeeded();
      const at = await box(over);
      await window.mouse.move(at.x + at.width * 0.5, at.y + at.height / 2);
      await window.mouse.move(at.x + at.width * fraction, at.y + at.height / 2);
      await expect(readout).toContainText("cm⁻¹");
      return (await readout.textContent()) ?? "";
    };
    const before = await readAt(0.1);
    expect(before).toMatch(/^S\d+, batch-[01]/);
    // R101 (c): cm⁻¹ is drawn reversed, from 978 on the left to 900 on the right.
    expect(xOf(before)).toBeGreaterThan(958);
    expect(xOf(before)).toBeLessThanOrEqual(978);

    // Zoom with the wheel, then reset; drag a range to zoom, then double-click to reset.
    const reset = figure.getByRole("button", { name: "Reset zoom" });
    await readAt(0.5); // the wheel zooms around the pointer
    await window.mouse.wheel(0, -400);
    await expect.poll(async () => xOf(await readAt(0.1))).toBeLessThan(xOf(before));
    await reset.click();
    await expect.poll(() => readAt(0.1)).toBe(before);
    await over.scrollIntoViewIfNeeded();
    const area = await box(over);
    await window.mouse.move(area.x + area.width * 0.4, area.y + area.height / 2);
    await window.mouse.down();
    await window.mouse.move(area.x + area.width * 0.8, area.y + area.height / 2, { steps: 8 });
    await window.mouse.up();
    await expect.poll(async () => xOf(await readAt(0.1))).toBeLessThan(953);
    await over.dblclick();
    await expect.poll(() => readAt(0.1)).toBe(before);

    // Range slider: moving its lower end by keyboard narrows the axis, on the right.
    const right = xOf(await readAt(0.9));
    const lower = figure.getByRole("slider", { name: /^Lowest visible value/ });
    await lower.focus();
    await window.keyboard.press("PageUp");
    await expect.poll(async () => xOf(await readAt(0.9))).toBeGreaterThan(right);
    await reset.click();

    // Lock view freezes the chart.
    const lock = figure.getByRole("button", { name: "Lock view" });
    await lock.click();
    await expect(lock).toHaveAttribute("aria-pressed", "true");
    await expect(reset).toBeDisabled();
    await expect(figure.getByRole("button", { name: "Fit height" })).toBeDisabled();
    await lock.click();
    await expect(reset).toBeEnabled();

    // The chart follows the window.
    const widthOf = async (): Promise<number> => (await plot.boundingBox())?.width ?? 0;
    const wide = await widthOf();
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(900, 900);
    });
    await expect.poll(widthOf, { timeout: 15_000 }).toBeLessThan(wide - 50);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 1000);
    });

    // A block with several Spectra outputs shows each of them.
    const split = await showResults(window, "nd_split");
    const train = split.getByRole("group", { name: /^train/i });
    const held = split.getByRole("group", { name: /^test/i });
    await expect(train.getByRole("img", { name: /^Spectra plot: .* Wavenumber/ })).toBeVisible({
      timeout: 30_000,
    });
    await expect(held.getByRole("img", { name: /^Spectra plot: .* Wavenumber/ })).toBeVisible();

    // R101 (c): the Results tab draws cm⁻¹ reversed; hovering reads a sample's value.
    const source = await showResults(window, "nd_src");
    const chart = source.getByRole("img", { name: /^Spectra plot: .* Wavenumber .*reversed/ });
    await expect(chart).toBeVisible({ timeout: 30_000 });
    await chart.hover();
    await expect(source.locator("[data-readout]")).toContainText(/S\d+.*cm⁻¹/);

    // One spectrum is drawn as it is.
    const single = await showResults(window, "nd_one");
    await expect(single.getByRole("img", { name: /^Spectra plot: .* Wavenumber/ })).toBeVisible({
      timeout: 30_000,
    });

    await mkdir(SHOTS, { recursive: true });
    await window.screenshot({ path: resolve(SHOTS, "t6-11b-spectra-results.png") });
  });
});
