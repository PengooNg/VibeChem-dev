// Pass 3: times of the app itself: start, opening, canvas with many blocks, theme, panel, run feedback.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch, node, openSeed, ROOT, seed, select, shot, state, until } from "./ui_lib.mjs";

const chain = Number(process.argv[2] ?? 0);
const s = seed(chain);
const out = [];
const log = (name, ms) => { out.push([ms / 1000, name]); console.log(`${(ms / 1000).toFixed(2).padStart(7)} s  ${name}`); };
const a = await launch();
const { page, menu } = a;
page.setDefaultTimeout(20_000);
log("app start until the window answers", a.readyMs);
const time = async (name, fn) => { const t = performance.now(); await fn(); log(name, performance.now() - t); };
await time(`open a project with ${chain + 7} blocks`, () => openSeed(a, s));
await until(async () => (await page.locator(".react-flow__node").count()) >= chain + 7, 15_000);
await menu("run.auto_run");
await page.waitForTimeout(1000);
/** Median and worst frame time while `move` runs. */
const frames = async (name, move) => {
  await page.evaluate(() => { globalThis.ft = []; globalThis.go = true; let l = performance.now(); const f = (t) => { globalThis.ft.push(t - l); l = t; if (globalThis.go) requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await move();
  const v = (await page.evaluate(() => { globalThis.go = false; return globalThis.ft.slice(2); })).sort((x, y) => x - y);
  console.log(`          ${name}: median frame ${v[Math.floor(v.length / 2)]?.toFixed(0)} ms, 95th ${v[Math.floor(v.length * 0.95)]?.toFixed(0)} ms, worst ${v.at(-1)?.toFixed(0)} ms`);
  out.push([v[Math.floor(v.length * 0.95)] / 1000, `${name} with ${chain + 7} blocks (95th-percentile frame)`]);
};
await menu("view.fit");
await page.waitForTimeout(600);
const b = await node(page, "snv").boundingBox();
await frames("drag a block", async () => { await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); for (let i = 0; i < 40; i++) await page.mouse.move(b.x + b.width / 2 + i * 3, b.y + b.height / 2 + i * 2); await page.mouse.up(); });
await menu("edit.undo").catch(() => undefined);
await frames("zoom with the wheel", async () => { await page.mouse.move(700, 250); for (let i = 0; i < 24; i++) { await page.mouse.wheel(0, i < 12 ? -120 : 120); await page.waitForTimeout(16); } });
await time("select all blocks", async () => { await menu("edit.select_all"); await until(async () => (await page.locator(".react-flow__node.selected").count()) >= chain + 7); });
await page.locator(".react-flow__pane").click({ position: { x: 300, y: 20 } });
await until(async () => (await page.locator(".react-flow__node.selected").count()) === 0);
await time("open the Block panel", async () => { await select(page, "pls"); await menu("block.open_settings"); await page.locator('[role="dialog"][data-expanded]').waitFor(); });
await page.keyboard.press("Escape");
await time("run everything until Validation shows done", async () => { await menu("run.all"); await until(async () => (await state(page, "val")) === "done", 90_000); });
await time("change the language to Japanese", async () => { await menu("edit.settings"); await page.waitForTimeout(100); await page.locator("select").filter({ hasText: "日本語" }).first().selectOption({ label: "日本語" }); await until(async () => (await page.evaluate(() => document.documentElement.lang)).startsWith("ja")); });
if (chain) await shot(page, `canvas_${chain}`);
writeFileSync(join(ROOT, ".cache", "fable", `speed_ui_${chain}.json`), JSON.stringify(out));
await a.app.close().catch(() => undefined);
process.exit(0);
