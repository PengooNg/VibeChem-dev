// Where does the time go when a project with many blocks opens? CPU profile of the page, plus milestones.
import { launch, node, openSeed, seed, until } from "./ui_lib.mjs";

const chain = Number(process.argv[2] ?? 200);
const autoRun = process.argv[3] !== "noauto";
const s = seed(chain);
const a = await launch();
const { page, menu } = a;
if (!autoRun) {
  await until(async () => (await a.item("run.auto_run"))?.enabled, 30_000);
  await menu("run.auto_run");
}
await until(async () => (await a.item("file.open_project"))?.enabled, 30_000);
await page.waitForTimeout(1500); // the engine is up
const cdp = await page.context().newCDPSession(page);
await cdp.send("Profiler.enable");
await cdp.send("Profiler.start");
const t0 = performance.now();
const at = (name) => console.log(`${((performance.now() - t0) / 1000).toFixed(1)} s  ${name}`);
await a.set({ open: [s.project] });
await menu("file.open_project");
at("menu clicked");
await until(async () => (await page.locator(".react-flow__node").count()) > 0, 60_000);
at("first block in the page");
await until(async () => (await page.locator(".react-flow__node").count()) >= chain + 7, 60_000);
at("all blocks in the page");
await node(page, "src").waitFor({ timeout: 60_000 });
at("Dataset block visible");
const t = performance.now();
await page.evaluate(() => 1);
at(`page answers (waited ${Math.round(performance.now() - t)} ms)`);
const { profile } = await cdp.send("Profiler.stop");
const self = new Map();
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const dt = profile.timeDeltas;
profile.samples.forEach((id, i) => {
  const { functionName, url, lineNumber } = byId.get(id).callFrame;
  const key = `${functionName || "(anonymous)"} ${url.split("/").at(-1)}:${lineNumber}`;
  self.set(key, (self.get(key) ?? 0) + dt[i] / 1000);
});
console.log("self time, ms:");
for (const [k, v] of [...self].sort((x, y) => y[1] - x[1]).slice(0, 14)) console.log(`${v.toFixed(0).padStart(7)}  ${k.slice(0, 120)}`);
await a.app.close().catch(() => undefined);
await openSeed.length;
process.exit(0);
