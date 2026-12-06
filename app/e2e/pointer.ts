// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/pointer.ts — pointer helpers shared by the canvas e2e tests.
import type { ElectronApplication, Locator, Page } from "@playwright/test";

export async function box(target: Locator) {
  const found = await target.boundingBox();
  if (found === null) throw new Error("element has no box");
  return found;
}

/** Press on one port handle and release on another, as a user draws an edge. */
export async function drawEdge(window: Page, from: Locator, to: Locator) {
  const [a, b] = [await box(from), await box(to)];
  await window.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await window.mouse.down();
  await window.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await window.mouse.up();
}

/**
 * Give the window the room of a desktop screen where the OS allows it (a short canvas clips the lower
 * port rows behind the previews and the pointer tests then miss).
 */
export async function roomy(app: ElectronApplication): Promise<Page> {
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 1000);
  });
  // macOS keeps the window inside a small runner screen: take what it gives.
  await page
    .waitForFunction(() => window.innerHeight >= 1000, null, { timeout: 2000 })
    .catch(() => undefined);
  return page;
}
