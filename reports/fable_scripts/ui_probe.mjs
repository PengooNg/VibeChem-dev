// Narrow look at failures of ui_menus.mjs: Duplicate, the pipeline export, a parameter edit.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { check, doc, done, launch, node, openSeed, seed, select, shot, until } from "./ui_lib.mjs";

const s = seed();
const a = await launch();
const { page, menu, item } = a;
page.setDefaultTimeout(5000);
await openSeed(a, s);
await menu("run.auto_run");
const count = () => page.locator(".react-flow__node[data-id^='nd_']").count();
const sel = () => page.locator(".react-flow__node.selected").evaluateAll((e) => e.map((x) => x.dataset.id));
await check("Edit > Duplicate", "directly after a click on the block", async () => {
  await select(page, "snv");
  const before = [await sel(), (await item("edit.duplicate")).enabled];
  await menu("edit.duplicate");
  await page.waitForTimeout(800);
  return [(await count()) === 8, `selected ${JSON.stringify(before)}, after: ${await count()} blocks, selected ${await sel()}`];
});
await check("Edit > Duplicate", "with Ctrl+D", async () => {
  const n = await count();
  await select(page, "pca");
  await page.keyboard.press("Control+d");
  await page.waitForTimeout(800);
  return [(await count()) === n + 1, `${n} -> ${await count()}`];
});
await check("Edit > Duplicate", "after Select all and Esc", async () => {
  const n = await count();
  await menu("edit.select_all");
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const left = await sel();
  await select(page, "snv");
  const chosen = await sel();
  await menu("edit.duplicate");
  await page.waitForTimeout(800);
  return [(await count()) === n + 1, `after Esc selected ${left.length}, then ${chosen}; ${n} -> ${await count()}`];
});
await check("Block panel", "controls of the PLS panel", async () => {
  await select(page, "pls");
  await menu("block.open_settings");
  const p = page.locator('[role="dialog"][data-expanded]');
  await p.waitFor();
  await page.waitForTimeout(800);
  const c = await p.evaluate((e) => [...e.querySelectorAll("input,select,button,[role=slider],[role=radio]")].map((x) => `${x.tagName}:${x.getAttribute("role") ?? x.getAttribute("type") ?? ""}:${x.getAttribute("aria-label") ?? x.textContent.slice(0, 30)}:${x.value ?? ""}`));
  return [false, c.join(" ; ")];
});
await check("Export pipeline", "what happens", async () => {
  await page.evaluate(() => { globalThis.dl = []; const c = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { globalThis.dl.push([this.download, this.href.slice(0, 40)]); c.call(this); }; });
  await a.app.evaluate(({ session }) => { globalThis.audit.dl = []; session.defaultSession.on("will-download", (_e, i) => { globalThis.audit.dl.push([i.getFilename(), i.getSavePath()]); i.once("done", (_x, st) => globalThis.audit.dl.push(st)); }); });
  await a.set({ save: join(s.dir, "x.vcp.json") });
  await menu("file.export_pipeline");
  await page.waitForTimeout(2500);
  return [false, JSON.stringify([await page.evaluate(() => globalThis.dl), (await a.got()).dl, existsSync(join(s.dir, "x.vcp.json"))])];
});
await shot(page, "probe");
await until(() => doc(s));
await node(page, "src").count();
await a.app.close().catch(() => undefined);
done();
