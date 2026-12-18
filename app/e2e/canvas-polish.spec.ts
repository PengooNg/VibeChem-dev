// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/canvas-polish.spec.ts — favourites after a restart, focus mode, auto-layout with undo
// and the smallest-window Open project / refused Run affordances (TASKS.md T6.17a).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { _electron as electron, expect, type Locator, type Page, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { box, drawEdge, roomy } from "./pointer";

const APP_DIR = resolve(import.meta.dirname, "..");

function launch(userDataDir: string) {
  return electron.launch({
    args: [".", `--user-data-dir=${userDataDir}`],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
}

async function tempProfile(): Promise<string> {
  return mkdtemp(join(tmpdir(), "vibechem-canvas-polish-"));
}

/** Overlap of two boxes by more than `tolerance` px in both axes. */
function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  tolerance = 0,
): boolean {
  return (
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > tolerance &&
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > tolerance
  );
}

/** A block's flow position from its React Flow node transform (independent of the viewport). */
async function flowPosition(node: Locator): Promise<{ x: number; y: number }> {
  const transform = await node.evaluate((el) => (el as HTMLElement).style.transform);
  const match = /translate\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\s*\)/.exec(transform);
  if (match === null) throw new Error(`unexpected node transform: ${transform}`);
  return { x: Number(match[1]), y: Number(match[2]) };
}

function flowPositions(dataset: Locator, snv: Locator, savgol: Locator) {
  return Promise.all([flowPosition(dataset), flowPosition(snv), flowPosition(savgol)]);
}

test("favourites survive an Electron restart", async () => {
  const userData = await tempProfile();
  try {
    const first = await launch(userData);
    try {
      const window = await roomy(first);
      const library = window.getByRole("complementary", { name: "Blocks" });
      const star = library.getByRole("button", { name: "Add SNV to favourites" });
      await expect(star).toBeVisible({ timeout: 90_000 });
      await expect(library.getByRole("region", { name: "Favourites" })).toHaveCount(0);

      await star.click();
      const favourites = library.getByRole("region", { name: "Favourites" });
      await expect(favourites.getByRole("button", { name: "SNV", exact: true })).toBeVisible();
      await expect(
        favourites.getByRole("button", { name: "Remove SNV from favourites" }),
      ).toHaveAttribute("aria-pressed", "true");
    } finally {
      await first.close();
    }

    const second = await launch(userData);
    try {
      const window = await roomy(second);
      const library = window.getByRole("complementary", { name: "Blocks" });
      const favourites = library.getByRole("region", { name: "Favourites" });
      await expect(favourites).toBeVisible({ timeout: 90_000 });
      await expect(favourites.getByRole("button", { name: "SNV", exact: true })).toBeVisible();
      await expect(
        favourites.getByRole("button", { name: "Remove SNV from favourites" }),
      ).toHaveAttribute("aria-pressed", "true");
    } finally {
      await second.close();
    }
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
});

test("focus mode hides the block library and bottom drawer, then restores them", async () => {
  const userData = await tempProfile();
  const app = await launch(userData);
  try {
    const window = await roomy(app);
    const library = window.getByRole("complementary", { name: "Blocks" });
    const drawer = window.getByRole("tablist", { name: "Bottom drawer" });
    await expect(library.getByRole("button", { name: "SNV", exact: true })).toBeVisible({
      timeout: 90_000,
    });
    await expect(drawer).toBeVisible();

    const focus = window.getByRole("button", { name: "Focus mode" });
    await expect(focus).toHaveAttribute("aria-pressed", "false");
    await focus.click();

    const exit = window.getByRole("button", { name: "Leave focus mode" });
    await expect(exit).toHaveAttribute("aria-pressed", "true");
    await expect(library).toHaveCount(0);
    await expect(drawer).toHaveCount(0);

    await exit.click();
    await expect(window.getByRole("button", { name: "Focus mode" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(library).toBeVisible();
    await expect(drawer).toBeVisible();
  } finally {
    await app.close();
    await rm(userData, { recursive: true, force: true });
  }
});

test("auto-layout separates overlapping blocks as one undoable action", async () => {
  const userData = await tempProfile();
  const app = await launch(userData);
  try {
    const window = await roomy(app);
    const library = window.getByRole("complementary", { name: "Blocks" });
    await library.getByRole("button", { name: "Dataset", exact: true }).click({ timeout: 90_000 });
    await library.getByRole("button", { name: "SNV", exact: true }).click();
    await library.getByRole("button", { name: "Savitzky–Golay", exact: true }).click();

    const canvas = window.locator(".react-flow");
    const block = (name: string) => canvas.getByRole("group", { name, exact: true });
    const dataset = block("Dataset");
    const snv = block("SNV");
    const savgol = block("Savitzky–Golay");
    await expect(dataset).toBeVisible();
    await expect(snv).toBeVisible();
    await expect(savgol).toBeVisible();

    const port = (node: Locator, side: "source" | "target") =>
      node.locator(`.react-flow__handle.${side}[data-handleid="spectra"]`);
    await drawEdge(window, port(dataset, "source"), port(snv, "target"));
    await drawEdge(window, port(snv, "source"), port(savgol, "target"));
    await expect(canvas.locator(".react-flow__edge")).toHaveCount(2);

    // Drag Savitzky–Golay directly over SNV so their boxes overlap.
    const grab = await box(savgol);
    const onto = await box(snv);
    await window.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2);
    await window.mouse.down();
    await window.mouse.move(onto.x + onto.width / 2, onto.y + onto.height / 2, { steps: 12 });
    await window.mouse.up();
    await expect.poll(async () => overlaps(await box(snv), await box(savgol))).toBe(true);

    const pane = await box(canvas);
    await window.mouse.click(pane.x + 5, pane.y + 5);
    const before = await flowPositions(dataset, snv, savgol);

    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    await window.keyboard.press(`${modifier}+Shift+L`);
    await expect
      .poll(async () => {
        const [d, s, g] = await Promise.all([box(dataset), box(snv), box(savgol)]);
        return !overlaps(d, s) && !overlaps(d, g) && !overlaps(s, g) && d.x < s.x && s.x < g.x;
      })
      .toBe(true);
    const [d, s, g] = await Promise.all([box(dataset), box(snv), box(savgol)]);
    expect(overlaps(d, s)).toBe(false);
    expect(overlaps(d, g)).toBe(false);
    expect(overlaps(s, g)).toBe(false);
    expect(d.x).toBeLessThan(s.x);
    expect(s.x).toBeLessThan(g.x);

    await window.keyboard.press(`${modifier}+z`);
    await expect
      .poll(async () => JSON.stringify(await flowPositions(dataset, snv, savgol)))
      .toBe(JSON.stringify(before));
  } finally {
    await app.close();
    await rm(userData, { recursive: true, force: true });
  }
});

test("Open project is clickable at 800×600 and a refused Run shows a dismissible banner", async () => {
  const userData = await tempProfile();
  const app = await launch(userData);
  try {
    const window: Page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow, dialog }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(800, 600);
      dialog.showOpenDialog = (() =>
        Promise.resolve({ canceled: true, filePaths: [] })) as typeof dialog.showOpenDialog;
    });
    await window
      .waitForFunction(() => globalThis.innerWidth === 800 && globalThis.innerHeight <= 600, null, {
        timeout: 3000,
      })
      .catch(() => undefined);

    const openProject = window.getByRole("button", { name: "Open project" });
    await expect(openProject).toBeVisible({ timeout: 90_000 });
    await expect(window.locator(".react-flow")).toBeVisible();

    // A Run with no project explains itself in a visible banner that can be dismissed (R101 (h)).
    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    await window.keyboard.press(`${modifier}+Enter`);
    const alert = window.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Open or create a project first.");
    await alert.getByRole("button", { name: "Dismiss" }).click();
    await expect(alert).toHaveCount(0);

    // At the smallest window the Run HUD never covers Open project (R101 (i)).
    const bounds = await box(openProject);
    const viewport = await window.evaluate(() => ({
      width: globalThis.innerWidth,
      height: globalThis.innerHeight,
    }));
    expect(bounds.width).toBeGreaterThan(0);
    expect(bounds.height).toBeGreaterThan(0);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
    const hitOpenProject = await window.evaluate(
      ({ x, y }) => {
        const hit = document.elementFromPoint(x, y);
        const button = document.querySelector('button[aria-label="Open project"]');
        return hit !== null && button !== null && (hit === button || button.contains(hit));
      },
      { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
    );
    expect(hitOpenProject).toBe(true);
    await openProject.click();
  } finally {
    await app.close();
    await rm(userData, { recursive: true, force: true });
  }
});
