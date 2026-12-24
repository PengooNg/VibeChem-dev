// The interactive plots of stored results (Results tab, enlarged panel): spectra with modes, colours and
// selection; predicted against measured with its residuals. Screenshots plots_*.png.
import { check, done, launch, openSeed, seed, select, shot, state, until } from "./ui_lib.mjs";

const small = process.argv[2] === "small";
const s = seed(0, "two");
const a = await launch(undefined, small ? [800, 600] : [1400, 900]);
const { page, menu } = a;
page.setDefaultTimeout(6000);
await openSeed(a, s);
await menu("run.auto_run");
await menu("run.all");
await until(async () => (await state(page, "val")) === "done", 60_000);
const drawer = page.getByRole("complementary", { name: "Data and results" });
const tag = small ? "small_" : "";
const results = async (id) => {
  await select(page, id);
  const open = drawer.getByRole("button", { name: /^Results/ });
  if (await open.count()) await open.first().click();
  await page.waitForTimeout(1500);
};
if (small) {
  await check("Results > low window", "keeps the small plots, so that one is seen at once", async () => {
    await results("snv");
    const plot = drawer.locator('path[data-series="after"]').first();
    await plot.waitFor({ state: "attached" });
    await shot(page, "small_plots_spectra");
    return [(await drawer.getByRole("button", { name: "Density" }).count()) === 0, ""];
  });
} else {
await check("Results > Spectra plot", "lines, colour by class, mean and SD, density, a picked spectrum", async () => {
  await results("snv");
  await drawer.getByRole("img", { name: /^Spectra|spectra/ }).first().waitFor();
  const by = drawer.getByLabel("Colour by");
  const names = await by.locator("option").allInnerTexts();
  await by.selectOption({ index: Math.min(1, names.length - 1) });
  await page.waitForTimeout(500);
  await shot(page, `${tag}plots_spectra`);
  await drawer.getByRole("button", { name: "Density" }).click();
  await page.waitForTimeout(900);
  await shot(page, `${tag}plots_density`);
  await drawer.getByRole("button", { name: "Lines" }).click();
  await page.waitForTimeout(700);
  const row = drawer.locator("ul button[aria-pressed]").first();
  await row.click();
  return [(await row.getAttribute("aria-pressed")) === "true" && (await drawer.getByText("1 selected").count()) > 0, names.join(", ")];
});
await check("Results > Predicted vs measured", "both plots, one selection", async () => {
  await results("val");
  const own = drawer.getByRole("button", { name: "This block" });
  if (await own.count()) await own.click();
  await drawer.getByRole("img", { name: /^Predicted against measured/ }).waitFor();
  await drawer.getByRole("button", { name: "Residuals" }).click();
  const residuals = drawer.getByRole("img", { name: /^Residuals against predicted/ });
  await residuals.waitFor();
  await residuals.scrollIntoViewIfNeeded();
  await residuals.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  await shot(page, `${tag}plots_validation`);
  const picked = await drawer.getByText("1 selected").count();
  return [picked === 2, `${picked} plots say "1 selected"`];
});
}
await check("Block panel > enlarged", "shows the interactive plot", async () => {
  await page.keyboard.press("Escape");
  await select(page, "val");
  await menu("block.open_settings");
  const panel = page.locator('[role="dialog"][data-expanded]');
  await panel.waitFor();
  const before = await panel.getByRole("button", { name: "Residuals" }).count();
  await panel.getByRole("button", { name: /Expand|Enlarge|larger/i }).first().click();
  if (small) await panel.getByRole("button", { name: "Results", exact: true }).click(); // one half at a time
  await panel.getByRole("button", { name: "Residuals" }).waitFor();
  await page.waitForTimeout(900);
  await shot(page, `${tag}plots_panel`);
  return [before === 0, `small panel had ${before}`];
});
console.log(a.errors.slice(0, 5).join("\n"));
await a.app.close().catch(() => undefined);
done();
process.exit(0);
