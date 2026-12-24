// Shared driver of the UI audit: starts the built app (app/out) on its own profile.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "..", "..");
export const APP = join(ROOT, "app");
const { _electron } = createRequire(join(APP, "package.json"))("@playwright/test");
export const SHOTS = join(ROOT, ".cache", "fable", "shots");
mkdirSync(SHOTS, { recursive: true });
const LOG = join(ROOT, ".cache", "fable", `${basename(process.argv[1], ".mjs")}${process.argv[2] ? `.${process.argv[2]}` : ""}.jsonl`);
writeFileSync(LOG, "");
let ok = 0;
let bad = 0;

/** Run one check; `fn` returns true, or [passed, detail]; an exception is a failure. */
export async function check(func, kind, fn) {
  let passed = false;
  let detail = "";
  try {
    const r = await fn();
    [passed, detail] = Array.isArray(r) ? r : [r, ""];
  } catch (error) {
    detail = String(error.message ?? error).split("\n").slice(0, 4).join(" | ");
  }
  if (passed) ok++;
  else bad++;
  appendFileSync(LOG, `${JSON.stringify({ area: "app", function: func, kind, ok: Boolean(passed), detail: String(detail).slice(0, 400) })}\n`);
  if (!passed) console.log(`BAD ${func} [${kind}] ${String(detail).slice(0, 330)}`);
}
export const done = () => console.log(`${ok} ok, ${bad} bad`);

export function seed(chain = 0, ...more) {
  const dir = mkdtempSync(join(tmpdir(), "fable-ui-"));
  const out = execFileSync("uv", ["run", "--no-sync", "python", "-W", "ignore", join(import.meta.dirname, "ui_seed.py"), dir, String(chain), ...more], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return { dir, ...JSON.parse(out.trim().split("\n").at(-1)) };
}

/** Start the app; open/save dialogs answer with `answers.open` / `answers.save`. */
export async function launch(profile = mkdtempSync(join(tmpdir(), "fable-prof-")), size = [1400, 900]) {
  const env = { ...process.env, VIBECHEM_E2E: "1", VIBECHEM_CACHE_DIR: join(profile, "cache") };
  delete env.ELECTRON_RENDERER_URL;
  const t0 = performance.now();
  const app = await _electron.launch({ args: [".", `--user-data-dir=${profile}`], cwd: APP, env });
  await app.evaluate(({ dialog, shell }) => {
    globalThis.audit = { open: [], save: "", urls: [], boxes: [] };
    const a = globalThis.audit;
    dialog.showOpenDialog = () => Promise.resolve({ canceled: a.open.length === 0, filePaths: a.open });
    dialog.showSaveDialog = () => Promise.resolve({ canceled: a.save === "", filePath: a.save });
    dialog.showMessageBox = (...args) => {
      a.boxes.push(JSON.stringify(args.at(-1)));
      return Promise.resolve({ response: 0, checkboxChecked: false });
    };
    shell.openExternal = (url) => {
      a.urls.push(url);
      return Promise.resolve();
    };
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror ${error.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console ${m.text().slice(0, 300)}`);
  });
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setSize(w, h);
    win.center();
  }, size);
  await page.getByRole("banner").getByRole("button", { name: "Open project" }).waitFor({ timeout: 90_000 });
  const set = (values) => app.evaluate((_e, v) => Object.assign(globalThis.audit, v), values);
  const got = () => app.evaluate(() => globalThis.audit);
  const item = (id) => app.evaluate(({ Menu }, i) => {
    const m = Menu.getApplicationMenu()?.getMenuItemById(i);
    return m ? { enabled: m.enabled, checked: m.checked, label: m.label } : null;
  }, id);
  const menu = async (id, waitMs = 4000) => {
    const end = Date.now() + waitMs;
    let m = await item(id);
    while ((!m || !m.enabled) && Date.now() < end) {
      await page.waitForTimeout(50);
      m = await item(id);
    }
    if (!m) throw new Error(`no menu item ${id}`);
    if (!m.enabled) throw new Error(`menu item ${id} (${m.label}) is disabled`);
    await app.evaluate(({ Menu }, i) => Menu.getApplicationMenu().getMenuItemById(i).click({}), id);
  };
  return { app, page, errors, set, got, item, menu, profile, readyMs: performance.now() - t0 };
}

export const node = (page, id) => page.locator(`.react-flow__node[data-id="nd_${id}"]`);
/** The run state of a block; Radix puts its own data-state ("closed") on some elements. */
export const state = (page, id) => node(page, id).locator("[data-state]").evaluateAll((els) => els.map((e) => e.dataset.state).find((v) => !["open", "closed", "on", "off", "checked", "unchecked", "delayed-open", "instant-open"].includes(v)) ?? "none");
export const until = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 60));
  }
};
export const doc = (s) => JSON.parse(readFileSync(join(s.project, "pipelines", `${s.pipeline}.vcp.json`), "utf8"));
export const shot = (page, name) => page.screenshot({ path: join(SHOTS, `${name}.png`) });

export async function openSeed(a, s) {
  await a.set({ open: [s.project] });
  await a.menu("file.open_project", 60_000);
  await node(a.page, "src").waitFor({ timeout: 30_000 });
}
export async function select(page, id) {
  await node(page, id).focus();
  await page.keyboard.press("Space");
  await until(() => node(page, id).evaluate((e) => e.classList.contains("selected")));
}
