// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/BlockPage.test.tsx — the default, bounds and unit of every setting on the page
// of its block, from the engine's own schema (`vibechem_core.blocks.default_registry()`).
import "@/i18n";

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { BlockDetail } from "@/inspector/schema";

import { BlockPage } from "./BlockPage";
import { ensureLearnI18n } from "./registry";

const BLOCKS = JSON.parse(
  execFileSync(
    "uv",
    [
      ...["run", "--no-sync", "python", "-c"],
      "import json; from vibechem_core.blocks import default_registry; " +
        "print(json.dumps([m.to_detail_dict() for m in default_registry().metadata()]))",
    ],
    { cwd: resolve(import.meta.dirname, "../../../.."), encoding: "utf-8" },
  ),
) as BlockDetail[];

afterEach(cleanup);

async function show(blockId: string) {
  await ensureLearnI18n();
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(["blocks"], []);
  client.setQueryData(
    ["block", blockId],
    BLOCKS.find((b) => b.block_id === blockId),
  );
  render(
    <QueryClientProvider client={client}>
      <BlockPage blockId={blockId} />
    </QueryClientProvider>,
  );
  return screen.findByRole("article");
}
/** The facts under a setting, by its name on the page. */
const factsOf = (page: HTMLElement, name: string) =>
  [
    ...(within(page)
      .getByText(name, { selector: "dt" })
      .parentElement?.querySelectorAll("[data-fact]") ?? []),
  ].map((f) => f.textContent);

describe("BlockPage", () => {
  it("names the family, and gives default, bounds, unit and rules of a setting", async () => {
    const page = await show("preprocess.savgol");
    expect(
      within(page.querySelector("header") as HTMLElement).getByText("Preprocessing"),
    ).toBeTruthy();
    expect(factsOf(page, "Smoothing window")).toEqual([
      "Default:11\u2009points",
      "Allowed:\u2265 3",
      "Unit:points",
      "Rule:Odd numbers only.",
    ]);
    expect(factsOf(page, "Polynomial degree").at(-1)).toBe(
      "Rule:\u201cPolynomial degree\u201d must be smaller than \u201cSmoothing window\u201d.",
    );
  });

  it.each(BLOCKS.map((b) => [b.block_id, b] as const))(
    "%s has the schema's facts for every setting",
    async (blockId, { params }) => {
      const page = await show(blockId);
      // A number always has a default, and it is the one the engine uses.
      const numbers = params.filter((p) => p.type === "int" || p.type === "float");
      const defaults = [...page.querySelectorAll('[data-fact="default"] dd')].map(
        (e) => e.textContent,
      );
      expect(defaults.length).toBeGreaterThanOrEqual(numbers.length);
      for (const { default: value } of numbers) {
        const text = String(value).replace(/^-/, "\u2212");
        expect(
          defaults.some((d) => d === text || d.startsWith(`${text}\u2009`)),
          text,
        ).toBe(true);
      }
      const bounded = numbers.filter((p) => p.min != null || p.max != null);
      expect(page.querySelectorAll('[data-fact="range"]')).toHaveLength(bounded.length);
      // Never a bound that stands for "open", nor JSON.
      expect(defaults.filter((d) => /1000000000|[[{]/.test(d))).toEqual([]);
    },
  );
});
