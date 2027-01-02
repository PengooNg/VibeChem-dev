// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/stage6-panel-drawer.spec.ts — the Phase 7 Stage 6 workspace in the real app: the Block panel
// with its live preview, the floating Right drawer, their pop-out windows, the Scale and Transform
// columns blocks, and axe on both cards in the Day and Night themes.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { type ElectronApplication, expect, type Locator, type Page, test } from "@playwright/test";

import { box, inspect } from "./pointer";
import {
  autoRunOff,
  blockPanel,
  clickAppMenu,
  closeDrawer,
  type DrawerTab,
  engineEvents,
  nodeOnCanvas,
  openDrawerTab,
  openProject,
  rightDrawer,
  runAll,
  withApp,
} from "./qa";
import { edge, engineApi, GASOLINE_CSV, importCsv, node, seedPipeline } from "./seed";

const TABS: readonly DrawerTab[] = ["Data", "Results", "Docs", "Problems"];

const param = (panel: Locator, id: string) => panel.locator(`[data-param-id="${id}"]`);
const inState = (window: Page, id: string, state: string) =>
  nodeOnCanvas(window, id).locator(`[data-state="${state}"]`);

/** A gasoline NIR project with Dataset → `blocks`, one after the other, open with Auto-run off. */
async function openChain(
  window: Page,
  folder: string,
  blocks: readonly (readonly [id: string, block: string, params: object])[],
  more: ReturnType<typeof node>[] = [],
): Promise<void> {
  const api = await engineApi(window);
  const { at, datasetId } = await importCsv(api, folder);
  const ids = ["nd_src", ...blocks.map(([id]) => id)];
  await seedPipeline(
    api,
    at,
    [
      node("nd_src", "data.dataset", { dataset_id: datasetId }, 40),
      ...blocks.map(([id, block, params], i) => node(id, block, params, 280 + 240 * i)),
      ...more,
    ],
    ids.slice(1).map((id, i) => edge(ids[i] ?? "", "spectra", id, "spectra")),
  );
  await autoRunOff(window);
  await openProject(window);
}

/** A parameter of a block in the saved pipeline. */
async function savedParam(folder: string, nodeId: string, name: string): Promise<unknown> {
  const [file] = await readdir(join(folder, "pipelines"));
  const { nodes } = JSON.parse(await readFile(join(folder, "pipelines", file ?? ""), "utf8")) as {
    nodes: { node_id: string; params: Record<string, unknown> }[];
  };
  return nodes.find((n) => n.node_id === nodeId)?.params[name];
}

/** The drawn lines of the live preview. */
const line = (panel: Locator, series: "before" | "after") =>
  panel.getByTestId("live-preview").locator(`path[data-series="${series}"]`);

/** Wait until the preview is made from all the spectra, then return its lines. */
async function settled(panel: Locator): Promise<{ before: string; after: string }> {
  await expect(panel.getByRole("region", { name: "Live preview" })).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 30_000 },
  );
  await expect(panel.getByRole("region", { name: "Live preview" })).toHaveAttribute(
    "data-sampled",
    "false",
  );
  const read = async (series: "before" | "after") =>
    (await line(panel, series).getAttribute("d")) ?? "";
  return { before: await read("before"), after: await read("after") };
}

const openSavgol = async (window: Page) => {
  const panel = blockPanel(window);
  const title = nodeOnCanvas(window, "nd_sg").getByText("Savitzky–Golay");
  await inspect(window, title, param(panel, "window"));
  return panel;
};

test("Block panel: curated settings beside a live preview that follows the window slider", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await openChain(window, folder, [
      ["nd_sg", "preprocess.savgol", { window: 11 }],
      ["nd_snv", "preprocess.snv", { ddof: 1 }],
    ]);
    const panel = await openSavgol(window);
    await expect(panel.getByRole("heading", { name: "Savitzky–Golay" })).toBeVisible();

    await test.step("it sits at the bottom centre of the canvas, beside the drawer's icons", async () => {
      const [card, pane, strip] = [
        await box(panel),
        await box(window.locator(".react-flow")),
        await box(rightDrawer(window)),
      ];
      const bottomGap = pane.y + pane.height - (card.y + card.height);
      // Sits just above the bottom edge (0.75rem = 12 px clear), left of the drawer rail.
      expect(bottomGap).toBeGreaterThanOrEqual(8);
      expect(bottomGap).toBeLessThanOrEqual(16);
      expect(card.x + card.width).toBeLessThanOrEqual(strip.x);
      // Centred in the room the icon strip leaves (3.5rem).
      expect(Math.abs(card.x + card.width / 2 - (pane.x + (pane.width - 56) / 2))).toBeLessThan(2);
    });

    await test.step("the essential settings come first, the others under More settings", async () => {
      const ids = () =>
        panel
          .locator("[data-param-id]")
          .evaluateAll((els) => els.map((el) => el.getAttribute("data-param-id")));
      expect(await ids()).toEqual(["window", "polyorder", "deriv"]);
      await expect(param(panel, "window").getByRole("slider")).toHaveValue("11");
      await expect(param(panel, "polyorder").getByTestId("integer-stepper")).toHaveText("2");
      await expect(param(panel, "deriv").getByRole("radio")).toHaveText(["0", "1", "2"]);

      const more = panel.getByRole("button", { name: "More settings" });
      await expect(more).toHaveAttribute("aria-expanded", "false");
      await more.click();
      await expect(more).toHaveAttribute("aria-expanded", "true");
      expect(await ids()).toEqual(["window", "polyorder", "deriv", "mode"]);
      await expect(panel.getByRole("textbox", { name: "Note" })).toBeVisible();
      await more.click();
      await expect(param(panel, "mode")).toHaveCount(0);
    });

    const slider = param(panel, "window").getByRole("slider");
    const first = await settled(panel);

    await test.step("before and after are drawn without a run", async () => {
      expect(first.before.length).toBeGreaterThan(100);
      expect(first.after.length).toBeGreaterThan(100);
      expect(first.after).not.toBe(first.before);
      await expect(inState(window, "nd_sg", "done")).toHaveCount(0);
    });

    await test.step("dragging the slider refreshes the preview on the way, and saves on release", async () => {
      const track = await box(slider);
      const y = track.y + track.height / 2;
      await window.mouse.move(track.x + track.width * 0.1, y);
      await window.mouse.down();
      await window.mouse.move(track.x + track.width * 0.6, y, { steps: 10 });
      const dragged = Number(await slider.inputValue());
      expect(dragged).toBeGreaterThan(41);
      expect(dragged % 2).toBe(1); // only the odd windows the block takes
      // The button is still down: some of the spectra are enough on the way.
      await expect(panel.getByText(/^Showing \d+ of 60 samples for speed$/)).toBeVisible({
        timeout: 30_000,
      });
      await expect(panel.getByRole("button", { name: "Shuffle" })).toBeVisible();
      await expect(panel.getByRole("button", { name: "Shuffle" })).toBeDisabled();
      await expect(line(panel, "after")).not.toHaveAttribute("d", first.after);
      await window.mouse.up();

      expect((await settled(panel)).after).not.toBe(first.after);
      await expect(panel.getByText(/samples for speed/)).toHaveCount(0);
      await expect.poll(() => savedParam(folder, "nd_sg", "window")).toBe(dragged);
    });

    await test.step("a typed number and a button refresh it too", async () => {
      await param(panel, "window").locator('button[title="Click to type a value"]').click();
      const points = param(panel, "window").locator('input[type="text"]');
      await points.fill("11");
      await points.press("Enter");
      await expect(line(panel, "after")).toHaveAttribute("d", first.after, { timeout: 30_000 });
      await param(panel, "deriv").getByRole("radio", { name: "1", exact: true }).click();
      await expect(line(panel, "after")).not.toHaveAttribute("d", first.after, { timeout: 30_000 });
      await settled(panel);
      await expect.poll(() => savedParam(folder, "nd_sg", "deriv")).toBe(1);
    });

    await test.step("in a small window it shows one half, and a button goes to the other", async () => {
      const resize = async (width: number, height: number) => {
        await app.evaluate(
          ({ BrowserWindow }, [w, h]) => {
            BrowserWindow.getAllWindows()[0]?.setContentSize(w ?? 0, h ?? 0);
          },
          [width, height],
        );
        await window.waitForFunction((w) => globalThis.innerWidth === w, width);
      };
      const settings = panel.getByRole("region", { name: "Settings" });
      const preview = panel.getByRole("region", { name: "Live preview" });
      const toPreview = panel.getByRole("button", { name: "Live preview" });
      await resize(800, 600);
      await expect(settings).toBeVisible();
      await expect(preview).toBeHidden();
      await toPreview.click();
      await expect(preview).toBeVisible();
      await expect(settings).toBeHidden();
      // At any width there is either the button or both halves (512 px of panel is the limit).
      for (let width = 820; width <= 850; width += 2) {
        await resize(width, 600);
        const button = panel.getByRole("button", { name: "Settings", exact: true });
        await expect
          .poll(async () => (await button.isVisible()) !== (await settings.isVisible()))
          .toBe(true);
      }
      await expect(settings).toBeVisible();
      await expect(preview).toBeVisible();
    });
  });
});

test("Block panel: docs, a larger size, following the clicked block, Enter and Esc", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    await openChain(window, folder, [
      ["nd_sg", "preprocess.savgol", { window: 11 }],
      ["nd_snv", "preprocess.snv", { ddof: 1 }],
    ]);
    const panel = await openSavgol(window);

    // "?" shows the docs of this block in the Right drawer; the panel stays beside it.
    await panel.getByRole("button", { name: "Help for this node" }).click();
    const drawer = rightDrawer(window);
    await expect(drawer.getByRole("tab", { name: "Docs" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(drawer.locator('[data-learn-panel="preprocess.savgol"]')).toBeVisible();
    await expect(panel).toBeVisible();
    const [card, docs] = [await box(panel), await box(drawer)];
    expect(card.x + card.width).toBeLessThanOrEqual(docs.x);
    await closeDrawer(window);

    const small = await box(panel);
    await panel.getByRole("button", { name: "Make the panel larger" }).click();
    await expect(panel).toHaveAttribute("data-expanded", "true");
    expect((await box(panel)).height).toBeGreaterThan(small.height * 1.2);
    await panel.getByRole("button", { name: "Make the panel smaller" }).click();
    await expect(panel).toHaveAttribute("data-expanded", "false");

    // One click on another block: the open panel shows that one.
    await nodeOnCanvas(window, "nd_snv").getByText("SNV").click();
    await expect(
      panel.getByRole("heading", { name: "Standard normal variate (SNV)" }),
    ).toBeVisible();
    await expect(param(panel, "ddof")).toBeVisible();

    await window.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    // Closed, one click opens nothing; Enter on the block does.
    await nodeOnCanvas(window, "nd_sg").getByText("Savitzky–Golay").click();
    await expect(panel).toHaveCount(0);
    await window.keyboard.press("Enter");
    await expect(panel.getByRole("heading", { name: "Savitzky–Golay" })).toBeVisible();
    await window.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });
});

test("Right drawer: four tabs over a graph that never moves, and a problem leads to its block", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    // The second Savitzky–Golay has no input: a problem, far from the other blocks.
    await openChain(
      window,
      folder,
      [["nd_snv", "preprocess.snv", { ddof: 1 }]],
      [node("nd_alone", "preprocess.savgol", {}, 1400, 700)],
    );
    const drawer = rightDrawer(window);
    const viewport = window.locator(".react-flow__viewport");
    await nodeOnCanvas(window, "nd_snv").getByTestId("ring-run-control").click();
    await expect(inState(window, "nd_snv", "done")).toBeVisible({ timeout: 60_000 });

    await test.step("closed, it is a strip of icons with the number of problems", async () => {
      await expect(drawer.getByRole("tablist")).toHaveCount(0);
      await expect(drawer.getByRole("button", { name: "Open the panel" })).toHaveCount(0);
      await expect(drawer.getByRole("button")).toHaveCount(TABS.length);
      const badge = drawer.locator("[data-severity]");
      await expect(badge).toHaveText(/^\d+$/);
      const count = await badge.innerText();
      await expect(
        drawer.getByRole("button", { name: `Problems ${count}`, exact: true }),
      ).toBeVisible();
    });

    await test.step("opening, changing tab, resizing and closing leave the graph where it is", async () => {
      await window.getByRole("button", { name: "Fit all nodes" }).click();
      await window.waitForTimeout(500); // the fit is animated
      const place = async () => ({
        viewport: await viewport.getAttribute("style"),
        pane: await box(window.locator(".react-flow")),
        block: await box(nodeOnCanvas(window, "nd_snv")),
      });
      const before = await place();
      for (const tab of TABS) {
        await openDrawerTab(window, tab);
        expect(await place(), tab).toEqual(before);
      }
      const handle = drawer.getByRole("separator", { name: "Resize the panel" });
      const height = (await box(drawer)).height;
      await handle.press("ArrowDown");
      await expect.poll(async () => (await box(drawer)).height).toBeGreaterThan(height);
      expect(await place(), "resized").toEqual(before);
      await closeDrawer(window);
      expect(await place(), "closed").toEqual(before);
    });

    await test.step("Data lists the dataset and the outputs, and opens one in place", async () => {
      const data = await openDrawerTab(window, "Data");
      const dataset = data
        .getByRole("region", { name: "Datasets" })
        .getByRole("button", { name: /^Gasoline NIR/ });
      await expect(dataset).toContainText("60 samples with 401 variables");
      await expect(dataset).toContainText("900 to 1,700");
      const outputs = data.getByRole("region", { name: "Outputs" });
      const output = outputs.getByRole("button", { name: /^Standard normal variate \(SNV\)/ });
      await expect(output).toContainText("60 samples with 401 variables");

      await output.click();
      await expect(output).toHaveAttribute("aria-expanded", "true");
      await expect(outputs.getByRole("img", { name: /^Line plot: .* Index/ })).toBeVisible({
        timeout: 30_000,
      });
      await expect(outputs.getByRole("region", { name: "Table" })).toBeVisible();
      await expect(output).not.toContainText("Missing"); // said only when there are some
      await output.click();
      await expect(outputs.getByRole("img")).toHaveCount(0);
    });

    await test.step("Results and Docs show the selected block", async () => {
      await nodeOnCanvas(window, "nd_snv").getByText("SNV").click();
      const results = await openDrawerTab(window, "Results");
      await expect(
        results.getByRole("heading", { name: "Standard normal variate (SNV)" }),
      ).toBeVisible();
      await expect(results.getByRole("img", { name: /^Line plot: .* Index/ })).toBeVisible({
        timeout: 30_000,
      });
      const docs = await openDrawerTab(window, "Docs");
      await expect(docs.locator('[data-learn-panel="preprocess.snv"]')).toBeVisible();
    });

    await test.step("a problem selects its block and brings it into view", async () => {
      const alone = nodeOnCanvas(window, "nd_alone");
      const pane = await box(window.locator(".react-flow"));
      const inView = async () => {
        const at = await box(alone);
        return (
          at.x >= pane.x &&
          at.y >= pane.y &&
          at.x + at.width <= pane.x + pane.width &&
          at.y + at.height <= pane.y + pane.height
        );
      };
      // Zoom towards the first block until the lone one is off the screen.
      const start = await box(nodeOnCanvas(window, "nd_src"));
      await window.mouse.move(start.x + 5, start.y + 5);
      await expect(async () => {
        await window.mouse.wheel(0, -400);
        await window.waitForTimeout(100);
        expect(await inView()).toBe(false);
      }).toPass({ timeout: 15_000 });

      const problems = await openDrawerTab(window, "Problems");
      const problem = problems.getByRole("button", { name: /Savitzky–Golay/ }).first();
      await expect(problem).toContainText("features");
      await problem.click();
      await expect(alone).toHaveClass(/selected/);
      await expect.poll(inView).toBe(true);
    });
  });
});

test("the Block panel and the Data tab show the project's datasets together", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    await openChain(window, folder, [["nd_log", "data.transform_columns", {}]]);
    const panel = blockPanel(window);
    const title = nodeOnCanvas(window, "nd_log").getByText("Transform columns");
    const columns = param(panel, "columns");

    // The panel lists the columns of the data as selectable Y chips, also after the Data tab was open.
    await openDrawerTab(window, "Data");
    await closeDrawer(window);
    await inspect(window, title, panel);
    await expect(columns.getByRole("button", { name: "octane" })).toBeVisible();

    // The Data tab beside the open panel, and the start screen of a new pipeline after it.
    const data = await openDrawerTab(window, "Data");
    await expect(data.getByRole("button", { name: /^Gasoline NIR/ })).toBeVisible();
    await expect(panel).toBeVisible();
    await window.getByRole("button", { name: "New pipeline" }).click();
    await expect(window.getByRole("list", { name: "Use data of this project" })).toBeVisible();
  });
});

const windowCount = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

/** Press `button` and return the page of the window it opens. */
async function popOut(app: ElectronApplication, button: Locator): Promise<Page> {
  const opened = app.waitForEvent("window");
  await button.click();
  const page = await opened;
  await expect.poll(() => windowCount(app)).toBe(2);
  return page;
}

/** Close the pop-out as its title-bar button does. */
async function closeWindow(app: ElectronApplication, kind: "data" | "results" | "panel") {
  await app.evaluate(({ BrowserWindow }, query) => {
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes(query))
      ?.close();
  }, `popout=${kind}`);
  await expect.poll(() => windowCount(app)).toBe(1);
}

test("Data and Results pop out into a window each, and come back when it closes", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await openChain(window, folder, [["nd_snv", "preprocess.snv", { ddof: 1 }]]);
    await runAll(window, await engineEvents(window));
    await nodeOnCanvas(window, "nd_snv").getByText("SNV").click();
    const drawer = rightDrawer(window);
    // The first is that of the whole tab; every plot and table has its own.
    const popOutButton = drawer.getByRole("button", { name: "Pop out" }).first();
    const away = drawer.getByText("Open in a separate window");

    const content = {
      data: (page: Page | Locator) => page.getByRole("button", { name: /^Gasoline NIR/ }),
      results: (page: Page | Locator) =>
        // A low window keeps the small chart.
        page.getByRole("img", { name: /^(Line plot|60 samples)/ }),
    };
    for (const [kind, tab] of [
      ["data", "Data"],
      ["results", "Results"],
    ] as const) {
      await openDrawerTab(window, tab);
      await expect(content[kind](drawer)).toBeVisible({ timeout: 30_000 });
      const page = await popOut(app, popOutButton);
      await expect(page).toHaveTitle(`${tab} – VibeChem`);
      await expect(content[kind](page.getByRole("main", { name: tab }))).toBeVisible({
        timeout: 30_000,
      });
      // The tab has left the drawer.
      await expect(away).toBeVisible();
      await expect(content[kind](drawer)).toHaveCount(0);
      await expect(popOutButton).toHaveCount(0);

      await closeWindow(app, kind);
      await expect(away).toHaveCount(0);
      await expect(content[kind](drawer)).toBeVisible({ timeout: 30_000 });
    }

    // "Dock back" in the drawer closes the window too.
    await popOut(app, popOutButton);
    await drawer.getByRole("button", { name: "Dock back" }).click();
    await expect.poll(() => windowCount(app)).toBe(1);
    await expect(content.results(drawer)).toBeVisible({ timeout: 30_000 });
  });
});

test("the Block panel pops out, edits the same pipeline, and comes back when its window closes", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await openChain(window, folder, [["nd_sg", "preprocess.savgol", { window: 11 }]]);
    const panel = await openSavgol(window);
    const first = await settled(panel);

    const page = await popOut(
      app,
      panel.getByRole("button", { name: "Open in a separate window" }),
    );
    await expect(page).toHaveTitle("Node settings – VibeChem");
    await expect(panel).toHaveCount(0);
    const main = page.getByRole("main", { name: "Node settings" });
    await expect(main.getByRole("heading", { name: "Savitzky–Golay" })).toBeVisible();

    // An edit there refreshes its preview and is saved by the main window.
    expect((await settled(main)).after).toBe(first.after);
    await param(main, "window").locator('button[title="Click to type a value"]').click();
    const points = param(main, "window").locator('input[type="text"]');
    await points.fill("31");
    await points.press("Enter");
    await expect(line(main, "after")).not.toHaveAttribute("d", first.after, { timeout: 30_000 });
    await expect.poll(() => savedParam(folder, "nd_sg", "window")).toBe(31);

    await closeWindow(app, "panel");
    await expect(panel.getByRole("heading", { name: "Savitzky–Golay" })).toBeVisible();
    await expect(param(panel, "window").getByRole("slider")).toHaveValue("31");
  });
});

test("the Block Menu finds Feature scaling by its methods, and Transform columns runs in a pipeline", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    await openChain(window, folder, [
      ["nd_log", "data.transform_columns", { method: "log10" }],
      ["nd_scale", "preprocess.scale", { method: "pareto" }],
    ]);

    const library = window.getByRole("complementary", { name: "Nodes" });
    const search = library.getByRole("searchbox");
    const scale = library.getByRole("button", { name: "Feature scaling", exact: true });
    for (const word of ["autoscale", "pareto"]) {
      await search.fill(word);
      await expect(scale.first(), word).toBeVisible();
    }
    await scale.first().press("Enter");
    await expect(
      window.locator(".react-flow").getByRole("group", { name: "Feature scaling", exact: true }),
    ).toHaveCount(2);
    await window.keyboard.press("ControlOrMeta+z"); // the new one has no input: take it out again
    await expect(window.locator(".react-flow__node")).toHaveCount(3);

    await runAll(window, await engineEvents(window));
    for (const id of ["nd_log", "nd_scale"])
      await expect(inState(window, id, "done")).toBeVisible();

    // Every octane number became its log10; the first one of the file stands for them.
    const rows = (await readFile(GASOLINE_CSV, "utf8")).trim().split(/\r?\n/);
    const [sample = "", octane = ""] = (rows[1] ?? "").split(",");
    expect(rows[0]).toMatch(/^sample,octane,/);
    await nodeOnCanvas(window, "nd_log").getByText("Transform columns").click();
    const results = await openDrawerTab(window, "Results");
    const table = results.getByRole("table");
    await expect(table.getByRole("columnheader")).toContainText(["Sample", "octane"]);
    const row = table.getByRole("row").filter({
      has: window.getByRole("cell", { name: sample, exact: true }),
    });
    await expect(row.first()).toContainText(Math.log10(Number(octane)).toPrecision(4));
  });
});

/** Every axe violation of any impact inside `selector`. */
async function violationsIn(window: Page, selector: string): Promise<string[]> {
  // Legacy mode: Electron cannot open the blank page axe otherwise collects its results in.
  const { violations, passes } = await new AxeBuilder({ page: window })
    .include(selector)
    .setLegacyMode()
    .analyze();
  expect(passes.map((p) => p.id)).toContain("button-name"); // the scan saw the card
  return violations.map(
    (v) => `${v.id} (${String(v.impact)}): ${v.nodes.map((n) => n.html).join(" | ")}`,
  );
}

/** Run `scan` in the Day and the Night theme. */
async function inBothThemes(
  app: ElectronApplication,
  window: Page,
  scan: (theme: string) => Promise<void>,
) {
  for (const theme of ["daylight", "moonlight"]) {
    if (theme === "moonlight") await clickAppMenu(app, "view.toggle_theme");
    await expect(window.locator("html")).toHaveAttribute("data-theme", theme);
    // Colours are only right once the Day/Night reveal is over.
    await expect(window.locator("html")).not.toHaveAttribute("data-theme-transition", /./);
    await scan(theme);
  }
}

test("axe: no violation in the Block panel, day and night", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await openChain(window, folder, [
      ["nd_sg", "preprocess.savgol", { window: 11 }],
      ["nd_cut", "preprocess.cut", {}],
    ]);
    const panel = await openSavgol(window);
    await panel.getByRole("button", { name: "More settings" }).click();
    await inBothThemes(app, window, async (theme) => {
      await nodeOnCanvas(window, "nd_sg").getByText("Savitzky–Golay").click();
      await settled(panel);
      expect.soft(await violationsIn(window, "[data-expanded]"), `${theme}, sliders`).toEqual([]);
      await nodeOnCanvas(window, "nd_cut").getByText("Trim range").click();
      await expect(panel.getByTestId("range-strip")).toBeVisible();
      await settled(panel);
      expect.soft(await violationsIn(window, "[data-expanded]"), `${theme}, ranges`).toEqual([]);
    });
  });
});

test("axe: no violation in the Right drawer, day and night", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await openChain(
      window,
      folder,
      [["nd_snv", "preprocess.snv", { ddof: 1 }]],
      [node("nd_alone", "preprocess.savgol", {}, 280, 300)],
    );
    await nodeOnCanvas(window, "nd_snv").getByTestId("ring-run-control").click();
    await expect(inState(window, "nd_snv", "done")).toBeVisible({ timeout: 60_000 });
    await nodeOnCanvas(window, "nd_snv").getByText("SNV").click();
    const card = 'aside[aria-label="Data and results"]';
    await inBothThemes(app, window, async (theme) => {
      expect.soft(await violationsIn(window, card), `${theme}, icon strip`).toEqual([]);
      for (const tab of TABS) {
        const content = await openDrawerTab(window, tab);
        if (tab === "Data") {
          const item = content.getByRole("button", { name: /^Gasoline NIR/ });
          // An opened dataset is still open after another tab.
          if ((await item.getAttribute("aria-expanded")) !== "true") await item.click();
          await expect(content.getByRole("img")).toBeVisible({ timeout: 30_000 });
        } else if (tab === "Results") {
          await expect(content.getByRole("img")).toBeVisible({ timeout: 30_000 });
        } else if (tab === "Docs") {
          await expect(content.locator('[data-learn-panel="preprocess.snv"]')).toBeVisible();
        }
        expect.soft(await violationsIn(window, card), `${theme}, ${tab}`).toEqual([]);
      }
      await closeDrawer(window);
    });
  });
});
