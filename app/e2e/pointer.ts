// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference lib="dom" />
// app/e2e/pointer.ts — pointer helpers shared by the canvas e2e tests.
import { type ElectronApplication, expect, type Locator, type Page } from "@playwright/test";

export async function box(target: Locator) {
  const found = await target.boundingBox();
  if (found === null) throw new Error("element has no box");
  return found;
}

function sameBox(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    Math.abs(a.x - b.x) < 0.5 &&
    Math.abs(a.y - b.y) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

/** Press on one port handle and release on another, as a user draws an edge. */
export async function drawEdge(window: Page, from: Locator, to: Locator) {
  // Wait for both handles to settle (e.g. after `fitView` runs on the next animation frame).
  let [a, b] = [await box(from), await box(to)];
  for (let i = 0; i < 10; i++) {
    await window.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              resolve();
            });
          });
        }),
    );
    const [nextA, nextB] = [await box(from), await box(to)];
    if (sameBox(a, nextA) && sameBox(b, nextB)) {
      [a, b] = [nextA, nextB];
      break;
    }
    [a, b] = [nextA, nextB];
  }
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

/**
 * Double-click a block's title until `field` of its Block panel shows. A project that has just opened
 * fits its blocks a frame after they appear, so a first double-click can land on the empty canvas,
 * which opens quick insert instead (`Escape` closes it).
 */
export async function inspect(window: Page, title: Locator, field: Locator) {
  await expect(async () => {
    await window.keyboard.press("Escape");
    await title.dblclick({ timeout: 2000 });
    await expect(field).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
}
