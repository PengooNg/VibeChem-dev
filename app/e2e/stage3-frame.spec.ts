// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/stage3-frame.spec.ts — the Phase 7 Stage 3 window frame in the real app: Edit → Undo on
// the canvas and in a text field (U02), 12 readable tabs at 800 × 600 (U03), Stop switches Auto-run
// off (plan_phase7.md §6.5), the title bar (DC-14) and the menu bar under it, and axe on the tabs with an open template menu.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { box } from "./pointer";
import { autoRunSwitch, clickAppMenu, engineEvents, openProject, withApp } from "./qa";
import { engineApi, importCsv, post, seedSnvProject } from "./seed";

const LOGO = resolve(import.meta.dirname, "..", "renderer", "src", "assets", "logo.svg");
/** Smallest tab with a readable name, px (CanvasTabs.tsx). */
const MIN_TAB = 96;

const pipelineTabs = (window: Page) =>
  window.getByRole("tablist", { name: "Pipelines" }).getByRole("tab");

test("U02: Edit → Undo takes back a block on the canvas and typing in a text field", async () => {
  await withApp(async (_folder, launch) => {
    const { app, window } = await launch();
    const library = window.getByRole("complementary", { name: "Nodes" });
    const nodes = window.locator(".react-flow__node");
    await library
      .getByRole("button", { name: "Standard normal variate (SNV)", exact: true })
      .click({ timeout: 90_000 });
    await expect(nodes).toHaveCount(1);

    const label = (id: string) =>
      app.evaluate(({ Menu }, item) => Menu.getApplicationMenu()?.getMenuItemById(item)?.label, id);
    await expect.poll(() => label("edit.undo")).toBe("Undo add Standard normal variate (SNV)");
    await clickAppMenu(app, "edit.undo");
    await expect(nodes).toHaveCount(0);
    await clickAppMenu(app, "edit.redo");
    await expect(nodes).toHaveCount(1);

    // In a text field the same item undoes the typing and leaves the canvas alone.
    const search = library.getByRole("searchbox", { name: "Search nodes" });
    await search.click();
    await window.keyboard.type("pls");
    await expect(search).toHaveValue("pls");
    await expect.poll(() => label("edit.undo")).toBe("Undo");
    // Chromium decides how much of the typing one step takes back.
    await clickAppMenu(app, "edit.undo");
    await expect(search).toHaveValue(/^(|p|pl)$/);
    await expect(async () => {
      if ((await search.inputValue()) !== "") await clickAppMenu(app, "edit.undo");
      await expect(search).toHaveValue("", { timeout: 250 });
    }).toPass({ timeout: 5000 });
    await expect(nodes).toHaveCount(1);
  });
});

test("U03: 12 tabs at 800 × 600 stay readable; the rest are in the +N menu", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    const api = await engineApi(window);
    const { at } = await importCsv(api, folder);
    const names = Array.from({ length: 12 }, (_, i) => `Run ${String(i + 1).padStart(2, "0")}`);
    for (const name of names) await post(api, `${at}/pipelines`, { name, template_id: null });
    await post(api, `${at}/close`, {});
    await openProject(window);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(800, 600);
    });
    await window.waitForFunction(() => globalThis.innerWidth <= 800);

    const more = window.getByRole("button", { name: /^More pipelines: / });
    await expect(more).toBeVisible();
    const tabs = pipelineTabs(window);
    /** Every tab in the bar is wide enough, shows its whole name and overlaps no other. */
    const readable = async () => {
      let right = 0;
      for (const tab of await window.getByTestId("canvas-tab").all()) {
        const bounds = await box(tab);
        expect(bounds.width).toBeGreaterThanOrEqual(MIN_TAB);
        expect(bounds.x).toBeGreaterThanOrEqual(right - 0.5);
        right = bounds.x + bounds.width;
        const name = tab.getByText(/^Run \d\d$/);
        expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      }
      expect(right).toBeLessThanOrEqual((await box(more)).x + 0.5);
    };
    await expect(readable).toPass({ timeout: 5000 }); // the tabs glide to their places

    const shown = await tabs.allInnerTexts();
    const hidden = names.filter((name) => !shown.includes(name));
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length + hidden.length).toBe(12);
    await expect(more).toHaveText(`+${String(hidden.length)}`);

    // The menu holds exactly the others (beside their Rename/Close actions); picking one brings it into the bar.
    await more.click();
    const items = window.getByRole("menu").getByRole("menuitem", { name: /^Run \d\d$/ });
    await expect(items).toHaveText(hidden);
    await items.last().click();
    const picked = tabs.filter({ hasText: names.at(-1) ?? "" });
    await expect(picked).toHaveAttribute("aria-selected", "true");
    await expect(more).toHaveText(`+${String(hidden.length)}`);
    await expect(readable).toPass({ timeout: 5000 });
  });
});

test("Stop cancels the run and switches Auto-run off; Turn back on restores it", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    await seedSnvProject(window, folder, { longRun: true });
    await openProject(window);
    const events = await engineEvents(window);
    const controls = window.getByRole("toolbar", { name: "Execution controls" });
    const auto = autoRunSwitch(window);
    await expect(auto).toHaveAttribute("aria-pressed", "true");

    await controls.getByRole("button", { name: "Run", exact: true }).click();
    await expect(window.getByTestId("progress-pill")).toContainText("Running", { timeout: 30_000 });
    // Segmented pill: Auto + Run/Stop.
    await expect(controls.getByRole("button")).toHaveCount(2);
    await controls.getByRole("button", { name: "Stop", exact: true }).click();

    await expect(auto).toHaveAttribute("aria-pressed", "false");
    const notice = window.getByRole("status").filter({ hasText: "Stopped." });
    await expect(notice).toContainText("Stopped. Auto-run is now off.");
    await expect
      .poll(async () => (await events()).find((e) => e.type === "run.finished")?.data["status"], {
        timeout: 30_000,
      })
      .toBe("cancelled");
    await expect(controls.getByRole("button", { name: "Run", exact: true })).toBeEnabled();

    await notice.getByRole("button", { name: "Turn back on" }).click();
    await expect(auto).toHaveAttribute("aria-pressed", "true");
    await expect(notice).toHaveCount(0);
  });
});

test("DC-14: the title bar shows the VibeChem logo and the project name on the accent colour", async () => {
  await withApp(async (folder, launch) => {
    const { window } = await launch();
    await seedSnvProject(window, folder);
    await openProject(window);

    const title = window.getByRole("banner").getByRole("heading", { name: "VibeChem" });
    const logo = title.locator("img");
    await expect(logo).toBeVisible();
    const drawn = await logo.evaluate(async (el) => {
      const img = el as HTMLImageElement;
      return { width: img.naturalWidth, svg: await (await fetch(img.src)).text() };
    });
    expect(drawn.width).toBeGreaterThan(0);
    expect(drawn.svg).toBe(await readFile(LOGO, "utf8"));

    const project = window.getByRole("banner").getByRole("button", { name: "SNV demo" });
    await expect(project).toBeVisible();
    // Both sit on one bar, painted with the accent token.
    const accent = await title.evaluate((el) => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(--titlebar)";
      document.body.append(probe);
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [color, getComputedStyle(el.parentElement as HTMLElement).backgroundColor];
    });
    expect(accent[0]).not.toBe("rgba(0, 0, 0, 0)");
    expect(accent[1]).toBe(accent[0]);

    // The name says where the project lives.
    await project.click();
    await expect(window.getByRole("dialog", { name: "Project", exact: true })).toContainText(
      folder.replaceAll("\\", "/"),
    );
  });
});

test("the menu bar of the page: Edit acts on the field in use; Alt and the zoom work", async () => {
  test.skip(process.platform === "darwin", "macOS has its menu at the top of the screen");
  await withApp(async (_folder, launch) => {
    const { app, window } = await launch();
    const bar = window.getByRole("menubar", { name: "Main menu" });
    await expect(bar.getByRole("menuitem")).toHaveText([
      ...["File", "Edit", "View", "Node", "Run", "Window", "Help"],
    ]);
    // The system draws the window buttons: the name in the title bar stays clear of them.
    const room = await window.evaluate(() => {
      const overlay = (
        navigator as unknown as {
          windowControlsOverlay: { visible: boolean; getTitlebarAreaRect(): DOMRect };
        }
      ).windowControlsOverlay;
      return { visible: overlay.visible, width: overlay.getTitlebarAreaRect().width };
    });
    expect(room.visible).toBe(true);
    expect(room.width).toBeLessThan(await window.evaluate(() => globalThis.innerWidth));

    // Not Paste, which means the same field: the clipboard is the user's.
    const search = window.getByRole("searchbox", { name: "Search nodes" });
    await search.fill("SNV");
    await bar.getByRole("menuitem", { name: "Edit" }).click();
    await window.getByRole("menuitem", { name: "Select all", exact: true }).click();
    await expect(search).toBeFocused();
    await expect.poll(() => search.evaluate((el) => (el as HTMLInputElement).selectionEnd)).toBe(3);
    await window.keyboard.type("PLS");
    await expect(search).toHaveValue("PLS");

    // Alt goes to the bar and back; a role of Electron works from the page's menu too.
    await window.keyboard.press("Alt");
    await expect(bar.getByRole("menuitem", { name: "File" })).toBeFocused();
    await window.keyboard.press("Alt");
    await expect(search).toBeFocused();
    const zoom = () =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]?.webContents.getZoomLevel(),
      );
    await window.keyboard.press("Alt+v");
    await window.getByRole("menuitem", { name: "Zoom in" }).click();
    await expect.poll(zoom).toBeGreaterThan(0);
    await window.keyboard.press("Alt+v");
    await window.getByRole("menuitem", { name: "Actual size" }).click();
    await expect.poll(zoom).toBe(0);
  });
});

test("axe: tabs and the open template menu pass aria-required-children and label-content-name-mismatch, day and night", async () => {
  await withApp(async (folder, launch) => {
    const { app, window } = await launch();
    await seedSnvProject(window, folder);
    await openProject(window);
    await window.getByRole("button", { name: "New pipeline" }).click();
    await expect(pipelineTabs(window)).toHaveCount(2);
    // Tab 1 has blocks (stage4-canvas.spec.ts scans the start screen). The resource chip before its
    // first reading still fails label-content-name-mismatch (reported with Task 3.6).
    await pipelineTabs(window).first().click();
    await expect(window.getByRole("heading", { name: "Start from a template" })).toHaveCount(0);
    await expect(window.getByTestId("meter-cpu")).toContainText(/\d+%/, { timeout: 15_000 });

    for (const theme of ["daylight", "moonlight"]) {
      if (theme === "moonlight") await clickAppMenu(app, "view.toggle_theme");
      await expect(window.locator("html")).toHaveAttribute("data-theme", theme);
      await window.getByRole("button", { name: "New from template" }).click();
      const menu = window.getByRole("menu", { name: "New from template" });
      await expect(menu.getByRole("menuitem").first()).toBeVisible();

      // Legacy mode: Electron cannot open the blank page axe otherwise collects its results in.
      const { violations, passes } = await new AxeBuilder({ page: window })
        .setLegacyMode()
        .withRules(["aria-required-children", "label-content-name-mismatch"])
        .analyze();
      const found = violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`);
      expect(found, theme).toEqual([]);
      // Both rules had something to check.
      expect(passes.map((p) => p.id).sort(), theme).toEqual([
        "aria-required-children",
        "label-content-name-mismatch",
      ]);
      await window.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    }
  });
});
