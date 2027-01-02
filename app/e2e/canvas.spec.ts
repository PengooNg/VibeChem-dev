// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/canvas.spec.ts — typed connections: a compatible edge is drawn, an incompatible one is
// refused with the engine's reason (TASKS.md T4.06a); port hit area and multi-selection (T4.06c).
import { resolve } from "node:path";

import { _electron as electron, expect, type Locator, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";
import { box, drawEdge, roomy } from "./pointer";

const APP_DIR = resolve(import.meta.dirname, "..");

/** A block's entry in its class group (not its star or a Recent/Favourites copy). */
const entry = (library: Locator, group: string, name: string) =>
  library.getByRole("region", { name: group }).getByRole("button", { name, exact: true });

test("a compatible connection is drawn; an incompatible one is refused with its reason", async () => {
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  try {
    const window = await roomy(app);
    const library = window.getByRole("complementary", { name: "Nodes" });
    await entry(library, "Preprocessing", "Savitzky–Golay").press("Enter", { timeout: 90_000 });
    await entry(library, "Model", "Partial least squares (PLS)").press("Enter");

    const canvas = window.locator(".react-flow");
    const port = (block: string, side: "source" | "target", id: string) =>
      canvas
        .getByRole("group", { name: block, exact: true })
        .locator(`.react-flow__handle.${side}[data-handleid="${id}"]`);
    const edges = canvas.locator(".react-flow__edge");
    await expect(edges).toHaveCount(0);
    await expect(port("Partial least squares (PLS)", "source", "model")).toBeVisible();

    // Model → Spectra: refused, with the reason in the engine's terms.
    await drawEdge(
      window,
      port("Partial least squares (PLS)", "source", "model"),
      port("Savitzky–Golay", "target", "spectra"),
    );
    await expect(window.getByRole("alert")).toHaveText(
      "This output gives a model, but the input needs features. Connect a node that gives features.",
    );
    await expect(edges).toHaveCount(0);

    // Spectra → Spectra: drawn.
    await drawEdge(
      window,
      port("Savitzky–Golay", "source", "spectra"),
      port("Partial least squares (PLS)", "target", "spectra"),
    );
    await expect(edges).toHaveCount(1);
  } finally {
    await app.close();
  }
});

test("blocks are connected from beside a port, selected together, moved and deleted", async () => {
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  try {
    const window = await roomy(app);
    const library = window.getByRole("complementary", { name: "Nodes" });
    await entry(library, "Preprocessing", "Savitzky–Golay").press("Enter", { timeout: 90_000 });
    await entry(library, "Model", "Partial least squares (PLS)").press("Enter");

    const canvas = window.locator(".react-flow");
    const edges = canvas.locator(".react-flow__edge");
    const selected = canvas.locator(".react-flow__node.selected");
    const blocks = ["Savitzky–Golay", "Partial least squares (PLS)"].map((name) =>
      canvas.getByRole("group", { name, exact: true }),
    ) as [Locator, Locator];
    const handle = (block: Locator, side: "source" | "target") =>
      block.locator(`.react-flow__handle.${side}[data-handleid="spectra"]`);
    const from = handle(blocks[0], "source");
    const to = handle(blocks[1], "target");
    await expect(to).toBeVisible();
    await expect(edges).toHaveCount(0);

    // A small window leaves little room between the two ports: pull the second block aside.
    const grab = await box(blocks[1]);
    await window.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2);
    await window.mouse.down();
    await window.mouse.move(grab.x + grab.width / 2 + 90, grab.y + grab.height / 2, { steps: 8 });
    await window.mouse.up();

    // Start just right of the drawn port and release well left of the other: both miss the shapes.
    // Offsets are in port widths (10 canvas px), so they hold at any zoom the window size gives.
    const [a, b] = [await box(from), await box(to)];
    // Esc drops the wire in hand, also over a port that would take it.
    const wire = canvas.locator(".react-flow__connection");
    await window.mouse.move(a.x + 1.4 * a.width, a.y + a.height / 2);
    await window.mouse.down();
    await window.mouse.move(b.x - 2 * b.width, b.y + b.height / 2, { steps: 12 });
    await expect(wire).toHaveCount(1);
    await window.keyboard.press("Escape");
    await expect(wire).toHaveCount(0);
    await window.mouse.up();
    await expect(window.getByRole("listbox")).toHaveCount(0);
    await expect(edges).toHaveCount(0);

    await window.mouse.move(a.x + 1.4 * a.width, a.y + a.height / 2);
    await window.mouse.down();
    await window.mouse.move(b.x - 2 * b.width, b.y + b.height / 2, { steps: 12 });
    await window.mouse.up();
    await expect(edges).toHaveCount(1);

    // Ctrl (macOS: Cmd) + click adds to the selection; dragging one then moves both.
    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    await blocks[0].click();
    await window.keyboard.down(modifier);
    await blocks[1].click();
    await window.keyboard.up(modifier);
    await expect(selected).toHaveCount(2);
    const before = [await box(blocks[0]), await box(blocks[1])] as const;
    const [x, y] = [before[1].x + before[1].width / 2, before[1].y + before[1].height / 2];
    await window.mouse.move(x, y);
    await window.mouse.down();
    await window.mouse.move(x + 20, y + 60, { steps: 8 });
    await window.mouse.up();
    const after = [await box(blocks[0]), await box(blocks[1])] as const;
    expect(after[0].y - before[0].y).toBeGreaterThan(30);
    expect(after[0].y - before[0].y).toBeCloseTo(after[1].y - before[1].y, 0);

    // A click on the empty canvas clears; Shift + drag selects what the box encloses.
    const pane = await box(canvas);
    await window.mouse.click(pane.x + 5, pane.y + 5);
    await expect(selected).toHaveCount(0);
    await window.keyboard.down("Shift");
    await window.mouse.move(
      Math.min(after[0].x, after[1].x) - 25,
      Math.min(after[0].y, after[1].y) - 15,
    );
    await window.mouse.down();
    await window.mouse.move(
      Math.max(after[0].x + after[0].width, after[1].x + after[1].width) + 25,
      Math.max(after[0].y + after[0].height, after[1].y + after[1].height) + 15,
      { steps: 8 },
    );
    await window.mouse.up();
    await window.keyboard.up("Shift");
    await expect(selected).toHaveCount(2);

    // Delete removes the selected blocks and their edge.
    await window.keyboard.press("Delete");
    await expect(canvas.locator(".react-flow__node")).toHaveCount(0);
    await expect(edges).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("move, undo, redo; F fits; / focuses search; shortcuts sleep in fields and IME input", async () => {
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  try {
    const window = await roomy(app);
    const library = window.getByRole("complementary", { name: "Nodes" });
    await entry(library, "Preprocessing", "Savitzky–Golay").press("Enter", { timeout: 90_000 });
    const canvas = window.locator(".react-flow");
    const block = canvas.getByRole("group", { name: "Savitzky–Golay", exact: true });
    const viewport = canvas.locator(".react-flow__viewport");
    const transform = () => viewport.evaluate((el) => (el as HTMLElement).style.transform);
    await expect(block).toBeVisible();
    // Adding the first block creates the scratch project and mounts the tab bar; wait for it and
    // for React Flow's ResizeObserver to flush the shorter canvas height before measuring F.
    await expect(window.getByRole("tab").first()).toBeVisible({ timeout: 30_000 });
    await window.evaluate(
      () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    );
    const pane = await box(canvas);
    await window.mouse.click(pane.x + 5, pane.y + 5); // focus leaves the library entry

    // F fits all blocks: zoom away, F, back to the same fitted view.
    await window.keyboard.press("f");
    const fitted = await transform();
    await window.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2);
    await window.mouse.wheel(0, -400);
    await expect.poll(transform).not.toBe(fitted);
    await window.keyboard.press("f");
    await expect.poll(transform).toBe(fitted);

    // Move → undo → redo: a whole drag is one undo entry.
    const start = await box(block);
    await window.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await window.mouse.down();
    await window.mouse.move(start.x + start.width / 2 + 120, start.y + start.height / 2, {
      steps: 8,
    });
    await window.mouse.up();
    const moved = await box(block);
    expect(moved.x - start.x).toBeGreaterThan(60);
    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    await window.keyboard.press(`${modifier}+z`);
    await expect.poll(async () => (await box(block)).x).toBeCloseTo(start.x, 0);
    await window.keyboard.press(`${modifier}+Shift+z`);
    await expect.poll(async () => (await box(block)).x).toBeCloseTo(moved.x, 0);

    // `/` focuses the library search without typing into it.
    const search = library.getByRole("searchbox");
    await window.keyboard.press("/");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");

    // In a text field the keys type text: no fit, no undo.
    await window.mouse.wheel(0, -200); // the pointer is still over the canvas
    const zoomed = await transform();
    await search.press("f");
    await search.press(`${modifier}+z`);
    expect(await transform()).toBe(zoomed);
    await expect(block).toBeVisible();
    await expect.poll(async () => (await box(block)).x).not.toBeCloseTo(start.x, 0);

    // During an IME composition (JA input) nothing fires, even outside a field.
    await search.blur();
    await window.evaluate(
      (mod) => {
        const composing = { bubbles: true, isComposing: true };
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ...composing }));
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", { key: "z", [mod]: true, ...composing }),
        );
      },
      modifier === "Meta" ? "metaKey" : "ctrlKey",
    );
    expect(await transform()).toBe(zoomed);
    await expect(block).toBeVisible();

    // `?` opens the shortcut sheet; Esc closes it.
    await window.keyboard.press("Shift+?");
    const sheet = window.getByRole("dialog", { name: "Keyboard shortcuts" });
    await expect(sheet).toBeVisible();
    await window.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("quick insert from a dropped wire, align from the selection bar, Fit from the palette", async () => {
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  try {
    const window = await roomy(app);
    const library = window.getByRole("complementary", { name: "Nodes" });
    await entry(library, "Preprocessing", "Savitzky–Golay").press("Enter", { timeout: 90_000 });
    const canvas = window.locator(".react-flow");
    const edges = canvas.locator(".react-flow__edge");
    const savgol = canvas.getByRole("group", { name: "Savitzky–Golay", exact: true });
    const output = savgol.locator('.react-flow__handle.source[data-handleid="spectra"]');
    await expect(output).toBeVisible();
    await expect(edges).toHaveCount(0);

    // Let a Spectra wire go on the empty canvas: the picker lists only blocks with a Spectra input.
    const from = await box(output);
    await window.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await window.mouse.down();
    await window.mouse.move(from.x + 260, from.y + 40, { steps: 12 });
    await window.mouse.up();
    const picker = window.getByRole("listbox");
    await expect(picker).toBeVisible();
    await expect(window.getByRole("combobox", { name: "Add node" })).toBeFocused();
    const offered = await picker.getByRole("option").allTextContents();
    expect(offered).toContain("Partial least squares (PLS)");
    for (const noSpectraInput of [
      "Dataset",
      "Cross-validation",
      "Preprocessing grid search",
      "Nested cross-validation",
    ]) {
      expect(offered).not.toContain(noSpectraInput);
    }
    await window.keyboard.type("pls regr");
    await window.keyboard.press("Enter");
    await expect(picker).toHaveCount(0);
    const pls = canvas.getByRole("group", { name: "Partial least squares (PLS)", exact: true });
    await expect(pls).toBeVisible();
    await expect(edges).toHaveCount(1); // the new block came connected

    // Select both; the bar lines their top edges up.
    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    const pane = await box(canvas);
    await window.mouse.click(pane.x + 5, pane.y + 5);
    await window.keyboard.press(`${modifier}+a`);
    const bar = window.getByRole("toolbar", { name: "Arrange selected nodes" });
    await expect(bar).toBeVisible();
    expect((await box(pls)).y).not.toBeCloseTo((await box(savgol)).y, 0);
    await bar.getByRole("button", { name: "Align top edges" }).click();
    await expect.poll(async () => (await box(pls)).y).toBeCloseTo((await box(savgol)).y, 0);

    // The palette runs Fit: zoom away, Ctrl/⌘+K, "fit", Enter, back to the fitted view.
    const viewport = canvas.locator(".react-flow__viewport");
    const transform = () => viewport.evaluate((el) => (el as HTMLElement).style.transform);
    await window.mouse.click(pane.x + 5, pane.y + 5);
    await expect(bar).toHaveCount(0);
    // fitView may wait a frame for measured nodes: read the view once it has settled.
    const settled = async () => {
      for (let last = await transform(); ;) {
        await window.waitForTimeout(150);
        const now = await transform();
        if (now === last) return now;
        last = now;
      }
    };
    await window.keyboard.press("f");
    const fitted = await settled();
    await window.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2);
    await window.mouse.wheel(0, -400);
    await expect.poll(transform).not.toBe(fitted);
    await window.keyboard.press(`${modifier}+k`);
    await expect(window.getByRole("combobox", { name: "Find a node or action" })).toBeFocused();
    await window.keyboard.type("fit all");
    await expect(picker.getByRole("option", { selected: true })).toHaveText(
      "Fit all nodes in view",
    );
    await window.keyboard.press("Enter");
    await expect.poll(transform).toBe(fitted);
    await expect(canvas.locator(".react-flow__node")).toHaveCount(2); // nothing was added

    // Right-click a block → Duplicate.
    await pls.click({ button: "right" });
    await window.getByRole("menuitem", { name: "Duplicate" }).click();
    await expect(
      canvas.getByRole("group", { name: "Partial least squares (PLS)", exact: true }),
    ).toHaveCount(2);
  } finally {
    await app.close();
  }
});
