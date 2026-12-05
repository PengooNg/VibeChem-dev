// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/canvas.spec.ts — typed connections: a compatible edge is drawn, an incompatible one is
// refused with the engine's reason (TASKS.md T4.06a); port hit area and multi-selection (T4.06c).
import { resolve } from "node:path";

import { _electron as electron, expect, type Locator, type Page, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";

const APP_DIR = resolve(import.meta.dirname, "..");

async function box(target: Locator) {
  const found = await target.boundingBox();
  if (found === null) throw new Error("element has no box");
  return found;
}

/** Press on one port handle and release on another, as a user draws an edge. */
async function drawEdge(window: Page, from: Locator, to: Locator) {
  const [a, b] = [await box(from), await box(to)];
  await window.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await window.mouse.down();
  await window.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await window.mouse.up();
}

test("a compatible connection is drawn; an incompatible one is refused with its reason", async () => {
  const app = await electron.launch({
    args: ["."],
    cwd: APP_DIR,
    env: { ...process.env, ELECTRON_RENDERER_URL: `http://localhost:${String(RENDERER_PORT)}` },
  });
  try {
    const window = await app.firstWindow();
    const library = window.getByRole("complementary", { name: "Blocks" });
    await library.getByRole("button", { name: "Savitzky–Golay" }).press("Enter", {
      timeout: 90_000,
    });
    await library.getByRole("button", { name: "PLS regression" }).press("Enter");

    const canvas = window.locator(".react-flow");
    const port = (block: string, side: "source" | "target", id: string) =>
      canvas
        .getByRole("group", { name: block })
        .locator(`.react-flow__handle.${side}[data-handleid="${id}"]`);
    const edges = canvas.locator(".react-flow__edge");
    await expect(edges).toHaveCount(1); // the skeleton's Dataset → SNV
    await expect(port("PLS regression", "source", "model")).toBeVisible();

    // Model → Spectra: refused, with the reason in the engine's terms.
    await drawEdge(
      window,
      port("PLS regression", "source", "model"),
      port("Savitzky–Golay", "target", "spectra"),
    );
    await expect(window.getByRole("alert")).toHaveText(
      "A Model output (“model”) cannot feed a Spectra input (“spectra”).",
    );
    await expect(edges).toHaveCount(1);

    // Spectra → Spectra: drawn.
    await drawEdge(
      window,
      port("Savitzky–Golay", "source", "spectra"),
      port("PLS regression", "target", "spectra"),
    );
    await expect(edges).toHaveCount(2);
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
    const window = await app.firstWindow();
    const library = window.getByRole("complementary", { name: "Blocks" });
    await library.getByRole("button", { name: "Savitzky–Golay" }).press("Enter", {
      timeout: 90_000,
    });
    await library.getByRole("button", { name: "PLS regression" }).press("Enter");

    const canvas = window.locator(".react-flow");
    const edges = canvas.locator(".react-flow__edge");
    const selected = canvas.locator(".react-flow__node.selected");
    const blocks = ["Savitzky–Golay", "PLS regression"].map((name) =>
      canvas.getByRole("group", { name }),
    ) as [Locator, Locator];
    const handle = (block: Locator, side: "source" | "target") =>
      block.locator(`.react-flow__handle.${side}[data-handleid="spectra"]`);
    const from = handle(blocks[0], "source");
    const to = handle(blocks[1], "target");
    await expect(to).toBeVisible();
    await expect(edges).toHaveCount(1);

    // A small window leaves little room between the two ports: pull the second block aside.
    const grab = await box(blocks[1]);
    await window.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2);
    await window.mouse.down();
    await window.mouse.move(grab.x + grab.width / 2 + 90, grab.y + grab.height / 2, { steps: 8 });
    await window.mouse.up();

    // Start just right of the drawn port and release well left of the other: both miss the shapes.
    // Offsets are in port widths (10 canvas px), so they hold at any zoom the window size gives.
    const [a, b] = [await box(from), await box(to)];
    await window.mouse.move(a.x + 1.4 * a.width, a.y + a.height / 2);
    await window.mouse.down();
    await window.mouse.move(b.x - 2 * b.width, b.y + b.height / 2, { steps: 12 });
    await window.mouse.up();
    await expect(edges).toHaveCount(2);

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

    // Delete removes the selected blocks and their edge; the fixed skeleton pipeline stays.
    await window.keyboard.press("Delete");
    await expect(canvas.locator(".react-flow__node")).toHaveCount(2);
    await expect(edges).toHaveCount(1);
  } finally {
    await app.close();
  }
});
