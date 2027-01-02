// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/stage5-import.spec.ts — the Phase 7 Stage 5 import in the real app: the import window and
// where the focus goes when it closes, the table as the editor of the column roles, the reading
// rules, overlapping named ranges as output ports, "Change data source", combined groups
// (`Cultivar × Farm`), and axe on both windows in the Day and Night themes.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { type ElectronApplication, expect, type Locator, type Page, test } from "@playwright/test";

import { box, drawEdge, inspect } from "./pointer";
import {
  autoRunOff,
  blockPanel,
  clickAppMenu,
  clickNewProject,
  engineEvents,
  closeBlockPanel,
  closeDrawer,
  expectDataset,
  expectOutputShape,
  nodeOnCanvas,
  openDrawerTab,
  openProject,
  runAll,
  withApp,
} from "./qa";
import {
  edge,
  engineApi,
  GASOLINE_CSV,
  importCsv,
  node,
  post,
  projectDatasets,
  seedPipeline,
} from "./seed";

const importWindow = (window: Page) => window.getByRole("dialog", { name: "Import data" });
const sourceWindow = (window: Page) => window.getByRole("dialog", { name: "Change data source" });
const importButton = (window: Page) =>
  window.getByRole("banner").getByRole("button", { name: "Import data" });
const submit = (panel: Locator) => panel.getByRole("button", { name: /^Import/ });
const blocks = (window: Page) => window.locator(".react-flow__node");
const outPort = (window: Page, id: string, port: string) =>
  nodeOnCanvas(window, id).locator(`.react-flow__handle.source[data-handleid="${port}"]`);
const inPort = (window: Page, id: string, port: string) =>
  nodeOnCanvas(window, id).locator(`.react-flow__handle.target[data-handleid="${port}"]`);

/** 24 spectra of two cultivars on three farms (four each), 900 … 1200 in steps of 10. */
const AXIS = Array.from({ length: 31 }, (_, i) => String(900 + 10 * i));
const HEADER = ["sample_id", "Cultivar", "Farm", "protein", ...AXIS];
const HARVEST = Array.from({ length: 24 }, (_, row) => {
  const protein = 8 + ((row * 7) % 24) * 0.25;
  const spectrum = AXIS.map((_, i) => {
    const peak = Math.exp(-(((i - 20) / 5) ** 2)) * protein * 0.05;
    return (0.3 + peak + 0.02 * Math.sin(row * 1.7 + i * 0.4)).toFixed(6);
  });
  return [
    `S${String(row + 1).padStart(2, "0")}`,
    ["Koshi", "Akita"][row % 2] ?? "",
    ["North", "South", "East"][row % 3] ?? "",
    protein.toFixed(2),
    ...spectrum,
  ];
});

async function writeHarvest(folder: string, { delimiter = ",", decimal = "." } = {}) {
  const path = join(folder, "harvest.csv");
  const cell = (text: string) => (/^\d+\.\d+$/.test(text) ? text.replace(".", decimal) : text);
  const lines = [HEADER, ...HARVEST].map((row) => row.map(cell).join(delimiter));
  await writeFile(path, `${lines.join("\n")}\n`, "utf8");
  return path;
}

/** Make the next file dialogs answer `path`. */
async function answerDialog(app: ElectronApplication, path: string) {
  await app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (() =>
      Promise.resolve({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
  }, path);
}

/** Press Import data in the top bar and wait until `path` is read. */
async function openImport(app: ElectronApplication, window: Page, path: string): Promise<Locator> {
  await answerDialog(app, path);
  await importButton(window).click();
  const panel = importWindow(window);
  await expect(submit(panel)).toBeEnabled({ timeout: 30_000 });
  return panel;
}

async function newProject(window: Page) {
  await clickNewProject(window);
  await expect(window.getByRole("banner").getByRole("status")).toHaveText("Saved", {
    timeout: 30_000,
  });
}

async function resize(app: ElectronApplication, window: Page, width: number, height: number) {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height);
    },
    { width, height },
  );
  await window.waitForFunction((w) => globalThis.innerWidth === w, width);
}

/** The project's pipeline file, as the autosave wrote it. */
async function savedPipeline(folder: string) {
  const [file] = await readdir(join(folder, "pipelines"));
  return JSON.parse(await readFile(join(folder, "pipelines", file ?? ""), "utf8")) as {
    nodes: { node_id: string; params: Record<string, unknown> }[];
    edges: { from_node: string; from_port: string; to_node: string; to_port: string }[];
  };
}

/** A project in `folder` with this pipeline and the harvest table imported through the engine. */
async function seedHarvest(
  window: Page,
  folder: string,
  nodes: (datasetId: string) => ReturnType<typeof node>[],
  edges: ReturnType<typeof edge>[],
) {
  const api = await engineApi(window);
  const { project_id } = await post<{ project_id: string }>(api, "/projects", {
    path: folder,
    name: "Harvest",
  });
  const at = `/projects/${project_id}`;
  const read = await post<{ import_id: string }>(api, `${at}/imports`, {
    paths: [await writeHarvest(folder)],
  });
  const { dataset_id } = await post<{ dataset_id: string }>(
    api,
    `${at}/imports/${read.import_id}/commit`,
    {
      name: "Harvest",
      roles: {
        sample_id: "sample_id",
        group_id: null,
        y: ["protein"],
        class_label: null,
        metadata: ["Cultivar", "Farm"],
        factors: ["Cultivar", "Farm"],
        spectral_columns: { from: AXIS[0], to: AXIS.at(-1) },
      },
      interpolate_to: null,
    },
  );
  await seedPipeline(api, at, nodes(dataset_id), edges);
}

test("the import window opens centred beside the block menu and gives the focus back", async () => {
  await withApp(async (_folder, launch) => {
    const { app, window } = await launch();
    await resize(app, window, 1280, 800);
    await newProject(window);
    const library = await box(window.getByRole("complementary", { name: "Nodes" }));

    const panel = await openImport(app, window, GASOLINE_CSV);
    await expect(window.getByRole("complementary", { name: "Import data" })).toHaveCount(0);
    // The entrance animation is over once the box holds still at its full size.
    await expect(panel).toHaveCSS("scale", "none");
    const frame = await box(panel);
    expect(frame.x, "the block menu stays in view").toBeGreaterThanOrEqual(
      library.x + library.width,
    );
    expect(frame.x + frame.width).toBeLessThanOrEqual(1280);
    expect(frame.y).toBeGreaterThan(0);
    expect(frame.y + frame.height).toBeLessThanOrEqual(800);
    const beside = frame.x - (library.x + library.width);
    expect(Math.abs(beside - (1280 - frame.x - frame.width)), "centred").toBeLessThanOrEqual(24);
    expect(await panel.evaluate((el) => el.contains(document.activeElement))).toBe(true);

    // Esc, Cancel and × all close it, import nothing, and return to the button that opened it.
    const closers = [
      () => window.keyboard.press("Escape"),
      () => panel.getByRole("button", { name: "Cancel", exact: true }).click(),
      () => panel.getByRole("button", { name: "Close import" }).click(),
    ];
    for (const [i, close] of closers.entries()) {
      if (i > 0) await openImport(app, window, GASOLINE_CSV);
      await close();
      await expect(panel).toHaveCount(0);
      await expect(importButton(window)).toBeFocused();
    }
    await expect(blocks(window)).toHaveCount(0);

    // The start screen's own button is drawn anew: an Import button gets the focus, never `body`.
    await window.getByRole("main").getByRole("button", { name: "Import data" }).click();
    await expect(submit(panel)).toBeEnabled({ timeout: 30_000 });
    await window.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(window.locator("button:focus")).toHaveText("Import data");
  });
});

test("the table edits the roles, and its spectral columns fold into sparklines", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await newProject(window);
    const panel = await openImport(app, window, GASOLINE_CSV);

    // Nothing about the signal type (plan_phase7.md §7.3); the file names no axis unit.
    await expect(panel.getByRole("combobox", { name: /signal unit/i })).toHaveCount(0);
    await expect(panel.getByText(/signal unit/i)).toHaveCount(0);
    const unit = panel.getByRole("combobox", { name: "Axis unit" });
    await expect(unit).toHaveValue("index");
    await expect(unit.locator("option")).toHaveText([
      "Index (general)",
      "Wavenumber (cm⁻¹, descending)",
      "Chemical shift (ppm, descending)",
      "Raman shift (Δcm⁻¹)",
      "Wavelength (nm)",
      "Wavelength (µm)",
      "Retention time (min)",
      "Retention time (s)",
      "Mass-to-charge (m/z)",
      "Diffraction angle (2θ, °)",
      "Temperature (°C)",
      "Energy (eV)",
    ]);
    // The first column of the role table names the left gutter's lines.
    const gutter = panel.getByRole("columnheader").first();
    for (const label of ["Column", "Data type", "Role", "Summary"]) {
      await expect(gutter).toContainText(label);
    }

    const summary = panel.getByTestId("import-summary");
    const withOctane = "60 samples, 401 variables from 900 to 1700. Target (Y): octane. 0 missing";
    await expect(summary).toHaveText(withOctane);
    await expect(submit(panel)).toHaveText("Import 60 samples");
    const octane = panel.getByRole("combobox", { name: "octane", exact: true });
    await expect(octane).toHaveValue("y");
    await octane.selectOption({ label: "Metadata" });
    await expect(octane).toHaveValue("info");
    await expect(summary).toHaveText("60 samples, 401 variables from 900 to 1700. 0 missing");
    await octane.selectOption({ label: "Target" });
    await expect(summary).toHaveText(withOctane);
    await octane.selectOption({ label: "Metadata" });

    // Folded: one column for 401, with a line per row that really has a path.
    const spectra = panel.getByRole("img", { name: /^Sample in row \d+, 900 … 1700$/ });
    const folded = panel.getByRole("combobox", { name: "900 … 1700", exact: true });
    await expect(folded).toHaveValue("features");
    await expect(spectra).toHaveCount(20);
    await expect(spectra.first().locator("path")).toHaveAttribute("d", /^M[\d. ]+L/);

    const expand = panel.getByRole("button", { name: "Show columns" });
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expand.click();
    await expect(spectra).toHaveCount(0);
    await expect(panel.getByRole("combobox", { name: "900", exact: true })).toHaveValue("features");
    await expect(panel.getByRole("combobox", { name: "998", exact: true })).toBeAttached();
    await expect(panel.getByRole("combobox", { name: "1000", exact: true })).toHaveCount(0);
    await panel.getByRole("button", { name: "Show more (351 hidden)" }).click();
    await expect(panel.getByRole("combobox", { name: "1000", exact: true })).toBeAttached();

    const fold = panel.getByRole("button", { name: "Hide columns" });
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await fold.click();
    await expect(folded).toHaveValue("features");
    await expect(spectra).toHaveCount(20);

    // What the table says is what is imported.
    await submit(panel).click();
    await expect(panel).toHaveCount(0, { timeout: 30_000 });
    await expect(blocks(window)).toHaveCount(1);
    expect(await projectDatasets(window, folder)).toMatchObject([
      { n_samples: 60, n_variables: 401, y_columns: [], info_columns: ["octane"] },
    ]);
  });
});

test("the reading rules show what was found and read the file again", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await newProject(window);
    const path = await writeHarvest(folder, { delimiter: ";", decimal: "," });
    const panel = await openImport(app, window, path);
    const summary = panel.getByTestId("import-summary");
    const whole =
      "24 samples, 31 variables from 900 to 1200. Target (Y): protein. Class: Cultivar. 0 missing";
    await expect(summary).toHaveText(whole);

    const rules = panel.getByRole("region", { name: "Reading options" });
    await rules.getByRole("button", { name: "Reading options" }).click(); // no doubt: folded
    const chosen = (label: string) =>
      rules.getByRole("combobox", { name: label }).locator("option:checked");
    await expect(chosen("Decimal sign")).toHaveText("Auto: Comma (,)");
    await expect(chosen("Column separator")).toHaveText("Auto: Semicolon (;)");
    await expect(chosen("Text encoding")).toHaveText("Auto: UTF-8");
    const orientation = rules.getByRole("group", { name: "Orientation" });
    const inRows = orientation.getByRole("button", { name: "Samples in rows" });
    await expect(inRows).toHaveAttribute("aria-pressed", "true");

    // The user's own role outlives a read that finds the same columns.
    const farm = panel.getByRole("combobox", { name: "Farm", exact: true });
    await farm.selectOption({ label: "Metadata" });
    const farmType = panel.getByRole("combobox", { name: "Data type of Farm" });
    await farmType.selectOption({ label: "Text" });
    await rules.getByRole("combobox", { name: "Column separator" }).selectOption(";");
    await expect(submit(panel)).toBeEnabled({ timeout: 30_000 });
    await expect(chosen("Column separator")).toHaveText("Semicolon (;)");
    await expect(summary).toHaveText(whole);
    await expect(farm).toHaveValue("info");
    await expect(farmType).toHaveValue("text");

    // Another orientation is another table; the first one comes back whole.
    await orientation.getByRole("button", { name: "Samples in columns" }).click();
    await expect(farm).toHaveCount(0, { timeout: 30_000 });
    await inRows.click();
    await expect(summary).toHaveText(whole, { timeout: 30_000 });

    // A wrong rule says so and blocks the import; Auto puts it right in the same window.
    const encoding = rules.getByRole("combobox", { name: "Text encoding" });
    await encoding.selectOption("utf-16");
    await expect(panel.getByRole("alert")).toBeVisible({ timeout: 30_000 });
    await expect(submit(panel)).toBeDisabled();
    await encoding.selectOption("");
    await expect(panel.getByRole("alert")).toHaveCount(0, { timeout: 30_000 });
    await expect(summary).toHaveText(whole);
    await submit(panel).click();
    await expect(panel).toHaveCount(0, { timeout: 30_000 });
    expect(await projectDatasets(window, folder)).toMatchObject([
      { n_samples: 24, n_variables: 31, y_columns: ["protein"] },
    ]);
  });
});

test("two overlapping named ranges become two ports that feed a cross-validated PLS", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    const api = await engineApi(window);
    const { project_id } = await post<{ project_id: string }>(api, "/projects", {
      path: folder,
      name: "Ranges",
    });
    await seedPipeline(
      api,
      `/projects/${project_id}`,
      [
        node("nd_src", "data.dataset", {}, 40, 100),
        node("nd_snv", "preprocess.snv", { ddof: 1 }, 320, 40),
        node("nd_pls", "model.pls", { n_components: 2 }, 580, 40, "1.1.0"),
        node("nd_folds", "validate.kfold", { k: 4 }, 320, 240),
        node("nd_cv", "validate.cv", {}, 840, 140, "1.1.0"),
        node("nd_full", "preprocess.snv", { ddof: 1 }, 320, 400),
      ],
      [
        edge("nd_snv", "spectra", "nd_pls", "spectra"),
        edge("nd_pls", "model", "nd_cv", "model"),
        edge("nd_folds", "folds", "nd_cv", "folds"),
      ],
    );
    await autoRunOff(window);
    await openProject(window);
    await expect(outPort(window, "nd_src", "spectra")).toHaveCount(1);

    const panel = await openImport(app, window, await writeHarvest(folder));
    const ranges = panel.getByRole("region", { name: "Feature range" });
    const names = ranges.getByRole("textbox", { name: "Range name" });
    await expect(names).toHaveCount(0); // one range is one output: it needs no name
    await ranges.getByRole("button", { name: "Add range" }).click();
    await expect(names).toHaveCount(2);
    await expect(names.first()).toHaveValue(""); // its automatic name shows instead
    await expect(names.first()).toHaveAttribute("placeholder", "Series 1");
    await names.first().fill("NIR full");

    // Two ranges of one name cannot be told apart.
    await names.nth(1).fill("NIR full");
    await expect(ranges.getByRole("alert")).toContainText("Two ranges have the same name.");
    await expect(submit(panel)).toBeDisabled();
    await names.nth(1).fill("NIR short");
    await expect(ranges.getByRole("alert")).toHaveCount(0);

    // The ends are picked from the columns of the file.
    const first = ranges.getByRole("slider", { name: "From, NIR short" });
    await expect(first).toHaveAttribute("aria-valuetext", "1050");
    const firstInput = ranges.getByRole("textbox", { name: "From, NIR short" });
    await firstInput.fill("1100");
    await firstInput.press("Enter");
    await expect(first).toHaveAttribute("aria-valuetext", "1100");
    await expect(ranges.getByText("11 variables")).toBeVisible();
    await expect(ranges.getByText("31 variables")).toBeVisible();
    await panel.getByRole("combobox", { name: "Axis unit" }).selectOption("nm");
    await submit(panel).click();
    await expect(panel).toHaveCount(0, { timeout: 30_000 });

    // The empty Dataset block took the dataset, with a port for each range. The folds went into the
    // Validation block when the project opened.
    await expect(blocks(window)).toHaveCount(5);
    await expect(outPort(window, "nd_src", "spectra")).toHaveCount(0);
    await expect(nodeOnCanvas(window, "nd_src").locator(".react-flow__handle.source")).toHaveCount(
      2,
    );
    expect(await projectDatasets(window, folder)).toMatchObject([
      {
        outputs: [
          { port_id: "nir_full", name: "NIR full", n_variables: 31 },
          { port_id: "nir_short", name: "NIR short", n_variables: 11 },
        ],
      },
    ]);

    const edges = window.locator(".react-flow__edge");
    await expect(edges).toHaveCount(2);
    for (const [i, [port, to]] of (
      [
        ["nir_short", "nd_snv"],
        ["nir_full", "nd_full"],
      ] as const
    ).entries()) {
      await drawEdge(window, outPort(window, "nd_src", port), inPort(window, to, "spectra"));
      await expect(edges).toHaveCount(3 + i);
    }
    await expect
      .poll(async () =>
        (await savedPipeline(folder)).edges
          .filter((e) => e.from_node === "nd_src")
          .map((e) => `${e.from_port} > ${e.to_node}`)
          .sort(),
      )
      .toEqual(["nir_full > nd_full", "nir_short > nd_snv"]);

    await runAll(window, await engineEvents(window));
    await expect(nodeOnCanvas(window, "nd_cv").locator('[data-state="done"]')).toBeVisible();
    // Each port carried its own range.
    for (const [id, shape, from] of [
      ["nd_snv", "24 × 11", "1100"],
      ["nd_full", "24 × 31", "900"],
    ] as const) {
      await expectOutputShape(window, nodeOnCanvas(window, id).getByText("SNV"), shape);
      // Both blocks have the same name in the Data tab; Results shows the selected one.
      const results = await openDrawerTab(window, "Results");
      await expect(
        results.getByText(new RegExp(`^24 samples, Wavelength.* ${from} to 1200;`)),
      ).toBeVisible({ timeout: 30_000 });
      await closeDrawer(window);
    }
  });
});

test("a double-click on a Dataset block opens its settings, where Change data source changes its data source", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    const api = await engineApi(window);
    const { at, datasetId } = await importCsv(api, folder);
    await seedPipeline(
      api,
      at,
      [
        node("nd_src", "data.dataset", { dataset_id: datasetId }, 40),
        node("nd_snv", "preprocess.snv", { ddof: 1 }, 320),
      ],
      [edge("nd_src", "spectra", "nd_snv", "spectra")],
    );
    await autoRunOff(window);
    await openProject(window);
    const dataset = nodeOnCanvas(window, "nd_src");
    const sources = sourceWindow(window);
    const settings = blockPanel(window);
    const openSource = async () => {
      await inspect(window, dataset, settings.getByRole("combobox", { name: "Dataset" }));
      await settings.getByRole("button", { name: "Change data source…" }).click();
      await expect(sources).toBeVisible();
    };

    await openSource();
    const gasoline = sources.getByRole("button", { name: /^Gasoline NIR/ });
    await expect(gasoline).toHaveAttribute("aria-current", "true");
    await expect(gasoline).toContainText("60 samples.");
    await window.keyboard.press("Escape");
    await expect(sources).toHaveCount(0);
    await expect(settings.getByRole("button", { name: "Change data source…" })).toBeFocused();
    await expectDataset({ app, window }, dataset, datasetId);

    // "Import other data…" fills this block; it does not add a second one.
    await openSource();
    await answerDialog(app, await writeHarvest(folder));
    await sources.getByRole("button", { name: "Import other data…" }).click();
    const panel = importWindow(window);
    await expect(sources).toHaveCount(0);
    await panel.getByRole("button", { name: "Add files…" }).click();
    await expect(submit(panel)).toBeEnabled({ timeout: 30_000 });
    await submit(panel).click();
    await expect(panel).toHaveCount(0, { timeout: 30_000 });
    await expect(blocks(window)).toHaveCount(2);
    if ((await settings.count()) > 0) await closeBlockPanel(window);
    const events = await engineEvents(window);
    await runAll(window, events);
    const snv = nodeOnCanvas(window, "nd_snv").getByText("SNV");
    await expectOutputShape(window, snv, "24 × 31");

    // Back to the first dataset: the wire stays, the result follows, and it is one undo step.
    await openSource();
    await expect(sources.getByRole("listitem")).toHaveCount(2);
    await expect(sources.getByRole("button", { name: /^harvest/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await gasoline.click();
    await expect(sources).toHaveCount(0);
    await expectDataset({ app, window }, dataset, datasetId);
    await expect(window.locator(".react-flow__edge")).toHaveCount(1);
    await runAll(window, events);
    await expectOutputShape(window, snv, "60 × 401");
    // Read from the saved pipeline: undo also takes back the selection.
    const [imported] = (await projectDatasets(window, folder)).filter(
      (d) => d["dataset_id"] !== datasetId,
    );
    const saved = async () =>
      (await savedPipeline(folder)).nodes.find((n) => n.node_id === "nd_src")?.params["dataset_id"];
    await expect.poll(saved).toBe(datasetId);
    await window.keyboard.press("ControlOrMeta+z");
    await expect.poll(saved).toBe(imported?.["dataset_id"]);
    await window.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(saved).toBe(datasetId);
    await expect(window.locator(".react-flow__edge")).toHaveCount(1);
  });
});

test("two factors combine into one group: Cultivar × Farm", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    await seedHarvest(
      window,
      folder,
      (dataset_id) => [
        node("nd_src", "data.dataset", { dataset_id }, 40, 100),
        node("nd_avg", "data.average", {}, 320, 260, "1.1.0"),
        node("nd_folds", "validate.group_kfold", { k: 6 }, 320, 420, "1.1.0"),
        node("nd_pls", "model.pls", { n_components: 2 }, 320, 40, "1.1.0"),
        // A permutation test keeps its fold block; opening merges that of a CV into Validation.
        node("nd_perm", "validate.permutation", { n_permutations: 5 }, 620, 140),
      ],
      [
        edge("nd_src", "spectra", "nd_avg", "spectra"),
        edge("nd_src", "spectra", "nd_folds", "spectra"),
        edge("nd_src", "spectra", "nd_pls", "spectra"),
        edge("nd_pls", "model", "nd_perm", "model"),
        edge("nd_folds", "folds", "nd_perm", "folds"),
      ],
    );
    await autoRunOff(window);
    await openProject(window);

    const panel = blockPanel(window);
    const average = nodeOnCanvas(window, "nd_avg").getByText("Average replicates");
    for (const title of [average, nodeOnCanvas(window, "nd_folds").getByText("Group k-fold CV")]) {
      const groupBy = panel.locator('[data-param-id="group_by"]');
      await inspect(window, title, groupBy);
      // Five choices are a list, three are buttons (UI_GUIDE.md §6.3).
      if (title === average) {
        await groupBy.getByRole("combobox").selectOption({ label: "Metadata column" });
      } else {
        await groupBy.getByRole("radio", { name: "Metadata column" }).click();
      }
      const chips = panel.locator('[data-param-id="group_column"]').getByRole("group");
      for (const name of ["Cultivar", "Farm"]) {
        const chip = chips.getByRole("button", { name, exact: true });
        await chip.click();
        await expect(chip).toHaveAttribute("aria-pressed", "true");
      }
      await closeBlockPanel(window);
    }
    await expect
      .poll(async () =>
        (await savedPipeline(folder)).nodes
          .filter((n) => "group_column" in n.params)
          .map((n) => n.params["group_column"]),
      )
      .toEqual(["Cultivar, Farm", "Cultivar, Farm"]);

    // Six folds need six groups: neither column alone (2 cultivars, 3 farms) has them.
    await runAll(window, await engineEvents(window));
    await expect(nodeOnCanvas(window, "nd_perm").locator('[data-state="done"]')).toBeVisible();
    await expectOutputShape(window, average, "6 × 31");
  });
});

test("axe: no violation in the import and data source windows, day and night", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await seedHarvest(
      window,
      folder,
      (dataset_id) => [node("nd_src", "data.dataset", { dataset_id }, 40)],
      [],
    );
    await autoRunOff(window);
    await openProject(window);

    const scan = async (what: string) => {
      // Legacy mode: Electron cannot open the blank page axe otherwise collects its results in.
      const { violations, passes } = await new AxeBuilder({ page: window })
        .include('[role="dialog"][aria-modal="true"]')
        .setLegacyMode()
        .analyze();
      const bad = violations.map(
        (v) => `${v.id} (${String(v.impact)}): ${v.nodes.map((n) => n.html).join(" | ")}`,
      );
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

      const panel = await openImport(app, window, join(folder, "harvest.csv"));
      await expect(panel).toHaveCSS("opacity", "1");
      await scan(`${theme}, import window, folded`);
      await panel.getByRole("button", { name: "Add range" }).click();
      await panel.getByRole("checkbox", { name: "Select Farm" }).check();
      await panel.getByRole("combobox", { name: "protein", exact: true }).selectOption("skip");
      await panel.getByRole("button", { name: "Show columns" }).first().click();
      await scan(`${theme}, import window, edited and unfolded`);
      await window.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);

      const sources = sourceWindow(window);
      const settings = blockPanel(window);
      await inspect(
        window,
        nodeOnCanvas(window, "nd_src"),
        settings.getByRole("combobox", { name: "Dataset" }),
      );
      await settings.getByRole("button", { name: "Change data source…" }).click();
      await expect(sources).toHaveCount(1);
      await expect(sources.getByRole("listitem")).toHaveCount(1);
      await expect(sources).toHaveCSS("opacity", "1");
      await scan(`${theme}, change data source`);
      await window.keyboard.press("Escape");
      await expect(sources).toHaveCount(0);
      if ((await settings.count()) > 0) await closeBlockPanel(window);
    }
  });
});
