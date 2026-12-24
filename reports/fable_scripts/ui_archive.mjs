// F11 in the real app: save the project as a .vcz, open the copy, run it; a broken copy is refused.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, doc, done, launch, node, openSeed, seed, select, shot, state, until } from "./ui_lib.mjs";

const s = seed();
const a = await launch();
const { app, page, menu } = a;
await openSeed(a, s);
const blocks = await page.locator(".react-flow__node").count();
const copy = join(s.dir, "Copy of it.vcz");
await a.set({ save: copy });
await check("File > Open project copy", "the project is saved as a .vcz", async () => {
  await menu("file.export_project");
  return until(() => existsSync(copy), 15_000);
});
const target = join(s.dir, "restored");
mkdirSync(target);
/** The file dialog answers with `file`, the folder dialog with the target folder. */
const answer = (file) => app.evaluate(({ dialog }, [f, t]) => {
  dialog.showOpenDialog = (...args) => Promise.resolve({ canceled: false, filePaths: [args.at(-1).properties.includes("openFile") ? f : t] });
}, [file, target]);
await check("File > Open project copy", "a broken copy is refused, named, and leaves nothing; the project stays open", async () => {
  const bad = join(s.dir, "bad.vcz");
  writeFileSync(bad, "not a zip");
  await answer(bad);
  await menu("file.open_archive");
  await page.waitForTimeout(1500);
  await shot(page, "archive_refused");
  const said = await page.getByText(/cannot be read/).count();
  return [said > 0 && readdirSync(target).length === 0 && (await page.locator(".react-flow__node").count()) === blocks, `message ${said}, left ${readdirSync(target)}`];
});
await check("File > Open project copy", "the copy opens in a new folder with every block, and runs", async () => {
  await answer(copy);
  await menu("file.open_archive");
  const made = join(target, "Copy of it");
  if (!(await until(() => existsSync(join(made, "project.json")), 15_000))) return [false, "no new folder"];
  await node(page, "src").waitFor({ timeout: 20_000 });
  await page.waitForTimeout(800);
  const n = await page.locator(".react-flow__node").count();
  await menu("run.all", 15_000);
  const end = await until(async () => (await state(page, "val")) === "done", 60_000);
  // the canvas now saves into the copy, not into the project it came from
  const file = () => readFileSync(join(made, "pipelines", `${s.pipeline}.vcp.json`), "utf8");
  const [was, original] = [file(), JSON.stringify(doc(s))];
  await select(page, "pls");
  await menu("edit.duplicate");
  const saved = await until(() => file() !== was, 10_000);
  if (!saved || JSON.stringify(doc(s)) !== original) return [false, `saved into the copy: ${saved}`];
  await shot(page, "archive_opened");
  return [n === blocks && end, `${n} of ${blocks} blocks, run ${end}`];
});
await app.close().catch(() => undefined);
done();
process.exit(0);
