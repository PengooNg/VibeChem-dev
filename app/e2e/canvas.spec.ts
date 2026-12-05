// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/canvas.spec.ts — typed connections: a compatible edge is drawn, an incompatible one is
// refused with the engine's reason (TASKS.md T4.06a).
import { resolve } from "node:path";

import { _electron as electron, expect, type Locator, type Page, test } from "@playwright/test";

import { RENDERER_PORT } from "../playwright.config";

const APP_DIR = resolve(import.meta.dirname, "..");

/** Press on one port handle and release on another, as a user draws an edge. */
async function drawEdge(window: Page, from: Locator, to: Locator) {
  const [a, b] = [await from.boundingBox(), await to.boundingBox()];
  if (a === null || b === null) throw new Error("port handle has no box");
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
