// Narrow look at Try several and the fold map after an edit.
import { doc, launch, openSeed, seed, select, shot, state, until } from "./ui_lib.mjs";

const s = seed();
const a = await launch();
const { page, menu } = a;
page.setDefaultTimeout(5000);
await openSeed(a, s);
await menu("run.auto_run");
await menu("run.all");
await until(async () => (await state(page, "val")) === "done", 60_000);
const panel = page.locator('[role="dialog"][data-expanded]');
const params = (id) => { const n = doc(s).nodes.find((q) => q.node_id === `nd_${id}`); return JSON.stringify({ p: n.params, t: n.try, tests: n.tests }); };
await select(page, "pls");
await menu("block.open_settings");
const f = panel.getByRole("textbox", { name: /^Try several: Latent/ });
for (const text of ["1, 2, 3", "1..3", "1..3 step 1"]) {
  await f.fill(text);
  await f.press("Enter");
  await page.waitForTimeout(1200);
  console.log(text, "->", params("pls"), "| field", await f.inputValue(), "| alert", (await panel.getByRole("alert").allInnerTexts()).join(" / "));
}
await shot(page, "look_try");
await page.keyboard.press("Escape");
await select(page, "val");
await menu("block.open_settings");
const map = () => panel.getByRole("img").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")).filter((q) => /fold/i.test(q)));
console.log("map before", await map());
const k = panel.getByRole("textbox", { name: "Folds (k)" });
await k.fill("4");
await k.press("Enter");
for (const ms of [500, 1500, 3000]) {
  await page.waitForTimeout(ms);
  console.log("map after", ms, await map(), params("val"));
}
await menu("run.all").catch((e) => console.log(e.message));
await until(async () => (await state(page, "val")) === "done", 30_000);
await page.waitForTimeout(800);
console.log("map after a run", await map(), "state", await state(page, "val"));
await shot(page, "look_map");
await a.app.close().catch(() => undefined);
process.exit(0);
