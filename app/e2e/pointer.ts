// SPDX-License-Identifier: GPL-3.0-or-later
// app/e2e/pointer.ts — pointer helpers shared by the canvas e2e tests.
import type { Locator, Page } from "@playwright/test";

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
