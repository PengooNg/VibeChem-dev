// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/stage4-canvas.spec.ts — the Phase 7 Stage 4 canvas in the real app: the start screen (F-11,
// U07), importing into a template (F-04) and running it at once (F-05), a readable Fit (F-07), focus
// (F-10) and the minimap (F-12), the single-arc cards and their states (F-08, U01, U06, T8), free
// notes, and axe on the canvas in the Day and Night themes.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";

import { box, drawEdge, inspect } from "./pointer";
import {
  autoRunOff,
  autoRunSwitch,
  blockPanel,
  clickAppMenu,
  clickNewProject,
  expectDataset,
  nodeOnCanvas,
  openProject,
  withApp,
} from "./qa";
import {
  edge,
  engineApi,
  GASOLINE_CSV,
  importCsv,
  node,
  post,
  seedPipeline,
  seedSnvProject,
} from "./seed";

const NIR_CARD = { name: /^NIR calibration: PLS with nested CV/ };
const NIR_NODES = ["nd_src", "nd_snv", "nd_sg", "nd_pls", "nd_cv"];

const blocks = (window: Page) => window.locator(".react-flow__node");
const badge = (window: Page, id: string, kind: string) =>
  nodeOnCanvas(window, id).locator(`[data-badge="${kind}"]`);
const inState = (window: Page, id: string, state: string) =>
  nodeOnCanvas(window, id).locator(`[data-state="${state}"]`);

async function resize(app: ElectronApplication, window: Page, width: number, height: number) {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height);
    },
    { width, height },
  );
  await window.waitForFunction((w) => globalThis.innerWidth === w, width);
}

const zoomOf = (window: Page) =>
  window
    .locator(".react-flow__viewport")
    .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);

test("start screen: New or Open project, a dataset the project has, damaged templates (F-11, U07)", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    const main = window.getByRole("main");
    await expect(main.getByRole("heading", { name: "Welcome to VibeChem" })).toBeVisible();
    await expect(main.getByRole("button", { name: "New project" })).toBeVisible();
    await expect(main.getByRole("button", { name: "Import data" })).toBeVisible();

    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    await seedPipeline(
      api,
      at,
      [node("nd_src", "data.dataset", { dataset_id: datasetId }, 40)],
      [],
    );
    await mkdir(join(folder, "templates"), { recursive: true });
    await writeFile(join(folder, "templates", "tpl_broken.vct.json"), "{ not json");

    // The start screen's own button opens the project.
    await main.getByRole("button", { name: "Open project" }).click();
    await expect(nodeOnCanvas(window, "nd_src")).toBeVisible({ timeout: 30_000 });
    await expect(main.getByRole("heading", { name: "Welcome to VibeChem" })).toHaveCount(0);

    // A new tab is blank, so it offers the dataset and says which template file is damaged.
    await window.getByRole("button", { name: "New pipeline" }).click();
    await expect(blocks(window)).toHaveCount(0);
    await expect(main.getByRole("heading", { name: "Start with your data" })).toBeVisible();
    const damaged = main.getByRole("status");
    await expect(damaged).toContainText("1 template could not be loaded");
    await expect(damaged.getByRole("listitem")).toHaveText(
      "tpl_broken.vct.json: The file is damaged. Delete it, or save the template again.",
    );
    await expect(main.getByRole("button", NIR_CARD)).toBeVisible();

    // Picking the dataset places a Dataset block that already holds it.
    await main
      .getByRole("list", { name: "Use data of this project" })
      .getByRole("button", { name: /^Gasoline NIR \(60 / })
      .click();
    await expect(blocks(window)).toHaveCount(1);
    await expect(main.getByRole("heading", { name: "Start with your data" })).toHaveCount(0);
    await expectDataset({ app, window }, blocks(window).getByText("Gasoline NIR"), datasetId);
    await expect(blocks(window).locator('[data-badge="locked"]')).toHaveCount(0);
  });
});

test("importing into an open template fills its Dataset block, with no second one (F-04)", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await clickNewProject(window);
    await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved", {
      timeout: 30_000,
    });
    await autoRunOff(window);
    await window.getByRole("main").getByRole("button", NIR_CARD).click();
    await expect(blocks(window)).toHaveCount(NIR_NODES.length);

    await app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
    }, GASOLINE_CSV);
    await window.getByRole("banner").getByRole("button", { name: "Import data" }).click();
    const panel = window.getByRole("dialog", { name: "Import data" });
    await panel.getByRole("button", { name: /^Import/ }).click({ timeout: 30_000 });
    await expect(panel).toBeHidden({ timeout: 30_000 });

    const [datasetId] = await readdir(join(folder, "data"));
    await expectDataset(
      { app, window },
      nodeOnCanvas(window, "nd_src").getByText("gasoline_nir"),
      datasetId ?? "no dataset folder",
    );
    await expect(blocks(window)).toHaveCount(NIR_NODES.length);
    await expect(blocks(window).filter({ hasText: "gasoline_nir" })).toHaveCount(1);
  });
});

test("a template over existing data runs by itself and fits at a readable zoom (F-05, F-07)", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await resize(app, window, 1280, 800);
    await importCsv(await engineApi(window), folder);
    await openProject(window);
    await expect(autoRunSwitch(window)).toHaveAttribute("aria-pressed", "true");
    await window.getByRole("main").getByRole("button", NIR_CARD).click();

    // Nobody presses Run: every block finishes, the nested CV of this size included.
    for (const id of NIR_NODES)
      await expect(inState(window, id, "done")).toBeVisible({ timeout: 90_000 });

    await window.getByRole("button", { name: "Fit all nodes" }).click();
    await expect.poll(() => zoomOf(window)).toBeGreaterThan(0.5);
    const canvas = await box(window.locator(".react-flow"));
    for (const id of NIR_NODES) {
      const card = await box(nodeOnCanvas(window, id));
      expect(card.x, id).toBeGreaterThanOrEqual(canvas.x);
      expect(card.y, id).toBeGreaterThanOrEqual(canvas.y);
      expect(card.x + card.width, id).toBeLessThanOrEqual(canvas.x + canvas.width);
      expect(card.y + card.height, id).toBeLessThanOrEqual(canvas.y + canvas.height);
    }
  });
});

test("one click never takes the focus into a field; the minimap is 120 × 80 and hides (F-10, F-12)", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await resize(app, window, 1280, 800);
    const minimap = window.locator(".react-flow__minimap");
    await expect(minimap).toHaveCount(0); // nothing to map on an empty canvas

    await seedSnvProject(window, folder, { baseline: true });
    await openProject(window);
    await expect(minimap).toBeVisible();
    const size = await box(minimap);
    expect(Math.round(size.width)).toBe(120);
    expect(Math.round(size.height)).toBe(80);
    await expect(minimap.locator(".react-flow__minimap-node")).toHaveCount(3);

    // The Canvas controls are vertical and sit above the bottom-left MiniMap once the slide
    // transition (`duration-(--dur-3)`) settles after the minimap appears.
    const controls = window.getByRole("toolbar", { name: "Canvas controls" });
    await expect(controls).toHaveAttribute("aria-orientation", "vertical");
    await expect
      .poll(async () => {
        const [controlsBox, mapBox] = [await box(controls), await box(minimap)];
        return controlsBox.y + controlsBox.height <= mapBox.y + 1;
      })
      .toBe(true);
    const [controlsBox, mapBox] = [await box(controls), await box(minimap)];
    expect(Math.abs(controlsBox.x - mapBox.x)).toBeLessThanOrEqual(12);
    const toggle = controls.getByRole("button", { name: "Minimap" });
    await toggle.click();
    await expect(minimap).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(minimap).toBeVisible();
    // A narrow canvas has no room for it, and the button says so.
    await resize(app, window, 800, 600);
    await expect(minimap).toHaveCount(0);
    await expect(toggle).toBeDisabled();
    await resize(app, window, 1280, 800);
    await expect(minimap).toBeVisible();

    // One click opens nothing. A double-click opens the Block panel with the focus in it, also on a
    // Dataset block, and the panel sits at the bottom centre of the canvas; it then follows a click
    // on another block without taking the focus.
    const panel = blockPanel(window);
    await window.getByRole("button", { name: "Fit all nodes" }).click();
    await nodeOnCanvas(window, "nd_snv").getByText("SNV").click();
    await expect(panel).toHaveCount(0);
    await inspect(
      window,
      nodeOnCanvas(window, "nd_src").getByText("Gasoline NIR"),
      panel.getByRole("combobox", { name: "Dataset" }),
    );
    await expect(panel.getByRole("heading", { name: "Dataset" })).toBeVisible();
    const paneBox = await box(window.locator(".react-flow"));
    const cardBox = await box(panel);
    expect(paneBox.y + paneBox.height - (cardBox.y + cardBox.height)).toBeGreaterThanOrEqual(8);
    expect(paneBox.y + paneBox.height - (cardBox.y + cardBox.height)).toBeLessThanOrEqual(16);
    expect(
      Math.abs(cardBox.x + cardBox.width / 2 - (paneBox.x + (paneBox.width - 56) / 2)),
    ).toBeLessThan(2);
    const ddof = panel.locator('[data-param-id="ddof"]').getByRole("radio");
    await inspect(window, nodeOnCanvas(window, "nd_snv").getByText("SNV"), ddof.first());
    await expect(panel).toBeFocused();
    await nodeOnCanvas(window, "nd_baseline").getByText("Baseline correction").click();
    await expect(panel.getByRole("heading", { name: "Baseline correction" })).toBeVisible();
    await expect(panel.locator("[data-param-id]").first()).toBeVisible();
    expect(
      await panel.evaluate((el) => el.contains(document.activeElement)),
      "focus stays out of the Block panel",
    ).toBe(false);
  });
});

test("cards: a pale icon until it ran, one lock at the root cause, PCA into CV refused (F-08, U01, U06, T8)", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40, 100),
        node("nd_snv", "preprocess.snv", { ddof: 1 }, 280, 100),
        node("nd_pca", "explore.pca", {}, 280, 260),
        // Nothing feeds these: SG lacks its input, the second SNV only waits for SG.
        node("nd_sg", "preprocess.savgol", {}, 40, 420),
        node("nd_next", "preprocess.snv", { ddof: 1 }, 280, 420),
        node("nd_cv", "validate.cv", {}, 560, 260, "1.1.0"),
      ],
      [
        edge("nd_src", "spectra", "nd_snv", "spectra"),
        edge("nd_src", "spectra", "nd_pca", "spectra"),
        edge("nd_sg", "spectra", "nd_next", "spectra"),
      ],
    );
    await autoRunOff(window);
    await openProject(window);

    // The card is 136 × 68 px on the canvas, with one arc on each side that has ports.
    const card = nodeOnCanvas(window, "nd_snv").getByTestId("block-widget");
    // Layout size, which the zoom does not change.
    const size = await card.evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight]);
    expect(size).toEqual([136, 68]);
    await expect(card.locator("[data-arc]")).toHaveCount(2);
    await expect(nodeOnCanvas(window, "nd_src").locator("[data-arc]")).toHaveCount(1);

    // F-08: never ran = pale; the Dataset block holds its data.
    const glyph = (id: string) => nodeOnCanvas(window, id).getByTestId("node-glyph");
    await expect(glyph("nd_snv")).toHaveCSS("opacity", "0.68");
    await expect(glyph("nd_src")).toHaveCSS("opacity", "1");

    // U06: every lock says what to connect, in words; the block behind it only waits.
    const tooltip = window.getByRole("tooltip");
    for (const [id, text] of [
      ["nd_sg", "Connect data"],
      ["nd_cv", "Connect: Model"],
    ] as const) {
      await badge(window, id, "locked").hover();
      await expect(tooltip).toContainText(text);
      await expect(tooltip).not.toContainText("{{");
      await window.mouse.move(5, 5, { steps: 5 });
      await expect(tooltip).toHaveCount(0);
    }
    await expect(badge(window, "nd_next", "locked")).toHaveCount(0);
    await expect(
      nodeOnCanvas(window, "nd_next").getByRole("img", { name: "Waiting for Savitzky–Golay" }),
    ).toBeVisible();

    // T8: a PCA model predicts nothing, so it cannot be cross-validated.
    const edges = window.locator(".react-flow__edge");
    await expect(edges).toHaveCount(3);
    const port = (id: string, side: "source" | "target", name: string) =>
      nodeOnCanvas(window, id).locator(`.react-flow__handle.${side}[data-handleid="${name}"]`);
    await drawEdge(window, port("nd_pca", "source", "model"), port("nd_cv", "target", "model"));
    await expect(window.getByRole("alert")).toContainText("a model that predicts Y or classes");
    await expect(edges).toHaveCount(3);

    // U01: a wire pressed beside the dot, inside the 24 px grab zone, still starts there.
    const dot = await box(port("nd_snv", "source", "spectra"));
    const pane = await box(window.locator(".react-flow"));
    await window.mouse.move(dot.x + dot.width / 2 + 8, dot.y + dot.height / 2);
    await window.mouse.down();
    await window.mouse.move(dot.x + 60, pane.y + 40, { steps: 8 });
    await window.mouse.up();
    await expect(window.getByRole("combobox", { name: "Add node" })).toBeVisible();
    await window.keyboard.press("Escape");

    // Its Run button computes the block: the icon gets its full colour.
    await nodeOnCanvas(window, "nd_snv").getByTestId("ring-run-control").click();
    await expect(inState(window, "nd_snv", "done")).toBeVisible({ timeout: 60_000 });
    await window.mouse.move(5, 5);
    await expect(glyph("nd_snv")).toHaveCSS("opacity", "1");
    await expect(glyph("nd_pca")).toHaveCSS("opacity", "0.68");
  });
});

test("a valid cross-validation carries the Leakage-safe badge (F-42)", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    const pipelineId = await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40, 100),
        node("nd_folds", "validate.kfold", { k: 5 }, 280, 260),
        node("nd_pls", "model.pls", { n_components: 3 }, 280, 100, "1.1.0"),
        node("nd_cv", "validate.cv", {}, 520, 180, "1.1.0"),
      ],
      [
        edge("nd_src", "spectra", "nd_pls", "spectra"),
        edge("nd_src", "spectra", "nd_folds", "spectra"),
        edge("nd_pls", "model", "nd_cv", "model"),
        edge("nd_folds", "folds", "nd_cv", "folds"),
      ],
    );
    await autoRunOff(window);
    await openProject(window);
    await expect(badge(window, "nd_cv", "wait")).toBeVisible();
    await expect(badge(window, "nd_cv", "locked")).toHaveCount(0);
    const checked = await post<{ leakage_safe: boolean }>(
      api,
      `${at}/pipelines/${pipelineId}/validate`,
      {},
    );
    expect(checked.leakage_safe).toBe(true);

    await expect(nodeOnCanvas(window, "nd_cv").getByText("Leakage-safe")).toBeVisible();
  });
});

interface Note {
  kind: string;
  text?: string;
}

test("notes: a text box and an arrow are saved, reloaded, deleted and undone", async () => {
  await withApp(async (folder, launch) => {
    const first = await launch();
    let window = first.window;
    await seedSnvProject(window, folder);
    await autoRunOff(window);
    await openProject(window);
    const notes = () => window.locator("[data-note]");
    const text = () => window.getByRole("group", { name: "Text note: Check sample 12" });
    const arrow = () => window.getByRole("group", { name: "Arrow note" });
    const saved = async () => {
      const [file] = await readdir(join(folder, "pipelines"));
      const raw = await readFile(join(folder, "pipelines", file ?? ""), "utf8");
      return (JSON.parse(raw) as { annotations?: Note[] }).annotations ?? [];
    };

    const controls = window.getByRole("toolbar", { name: "Canvas controls" });
    await controls.getByRole("button", { name: "Notes" }).click();
    const pane = await box(window.locator(".react-flow"));
    await controls.getByRole("button", { name: "Text box" }).click();
    await window.mouse.click(pane.x + 80, pane.y + 60);
    await window.getByRole("textbox", { name: "Note text" }).fill("Check sample 12");
    await window.keyboard.press("Escape");
    await expect(text()).toBeVisible();

    // Adding a note is one undo step.
    await window.keyboard.press("ControlOrMeta+z");
    await expect(notes()).toHaveCount(0);
    await window.keyboard.press("ControlOrMeta+Shift+z");
    await expect(text()).toBeVisible();

    // The press on the canvas closed the note tools.
    await expect(controls.getByRole("button", { name: "Arrow" })).toHaveCount(0);
    await controls.getByRole("button", { name: "Notes" }).click();
    await controls.getByRole("button", { name: "Arrow" }).click();
    await window.mouse.move(pane.x + 90, pane.y + 110);
    await window.mouse.down();
    await window.mouse.move(pane.x + 220, pane.y + 160, { steps: 8 });
    await window.mouse.up();
    await expect(arrow()).toHaveCount(1);
    // One note per press of a tool: the next drag selects again.
    await expect(window.getByTestId("note-layer")).toHaveCount(0);

    await expect.poll(async () => (await saved()).map((n) => n.kind)).toEqual(["text", "arrow"]);
    expect((await saved())[0]?.text).toBe("Check sample 12");
    await first.app.close();

    window = (await launch()).window;
    await autoRunOff(window);
    await openProject(window);
    await expect(text()).toBeVisible();
    await expect(arrow()).toHaveCount(1);
    await expect(blocks(window)).toHaveCount(2);

    // Delete takes the selected note alone; undo brings it back.
    await text().click();
    await window.keyboard.press("Delete");
    await expect(text()).toHaveCount(0);
    await expect(arrow()).toHaveCount(1);
    await expect(blocks(window)).toHaveCount(2);
    await window.keyboard.press("ControlOrMeta+z");
    await expect(text()).toBeVisible();
    await arrow().focus();
    await window.keyboard.press("Enter");
    await window.keyboard.press("Delete");
    await expect(arrow()).toHaveCount(0);
    await expect.poll(async () => (await saved()).map((n) => n.kind)).toEqual(["text"]);
  });
});

test("axe: no critical or serious violation on the start screen and the canvas, day and night", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    await post(api, `${at}/pipelines`, { name: "Blank", template_id: null });
    await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40),
        node("nd_snv", "preprocess.snv", { ddof: 1 }, 280),
        node("nd_cv", "validate.cv", {}, 520, 240, "1.1.0"), // locked
      ],
      [edge("nd_src", "spectra", "nd_snv", "spectra")],
    );
    await autoRunOff(window);
    await openProject(window);
    const tab = (name: string) =>
      window.getByRole("tablist", { name: "Pipelines" }).getByRole("tab", { name });
    await tab("Pipeline 1").click();
    await nodeOnCanvas(window, "nd_snv").getByTestId("ring-run-control").click();
    await expect(inState(window, "nd_snv", "done")).toBeVisible({ timeout: 60_000 });
    await expect(window.getByTestId("meter-cpu")).toContainText(/\d+%/, { timeout: 15_000 });

    const scan = async (what: string) => {
      // Legacy mode: Electron cannot open the blank page axe otherwise collects its results in.
      const { violations, passes } = await new AxeBuilder({ page: window })
        .setLegacyMode()
        .analyze();
      const bad = violations
        .filter((v) => v.impact === "critical" || v.impact === "serious")
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`);
      expect.soft(bad, what).toEqual([]);
      expect(
        passes.map((p) => p.id),
        `${what}: rules that ran`,
      ).toContain("color-contrast");
    };

    for (const theme of ["daylight", "moonlight"]) {
      if (theme === "moonlight") await clickAppMenu(app, "view.toggle_theme");
      await expect(window.locator("html")).toHaveAttribute("data-theme", theme);
      // Colours are only right once the Day/Night reveal is over.
      await expect(window.locator("html")).not.toHaveAttribute("data-theme-transition", /./);

      await tab("Blank").click();
      await expect(window.getByRole("main").getByRole("button", NIR_CARD)).toBeVisible();
      await expect(window.getByRole("list", { name: "Use data of this project" })).toBeVisible();
      await scan(`${theme}, start screen`);

      await tab("Pipeline 1").click();
      await expect(badge(window, "nd_cv", "locked")).toBeVisible();
      await nodeOnCanvas(window, "nd_snv").getByText("SNV").click();
      await scan(`${theme}, canvas with a selected and a locked block`);
    }
  });
});
