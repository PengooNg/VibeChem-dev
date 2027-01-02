// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/registryBlocks.test.tsx — the Block panel over every block the engine has
// (`vibechem_core.blocks.default_registry()`): each parameter is shown and named, its default is
// valid, `visible_if` hides and shows, and a plain field keeps what the user typed.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18next, { LANGUAGES } from "@/i18n";
import {
  type BlockDetail,
  type Issue,
  isVisible,
  resolvedValues,
  validateParam,
} from "@/inspector/schema";
import { usePipeline, VALIDATION_BLOCK } from "@/state/pipeline";
import { useProject } from "@/state/project";

import { BlockPanel } from "./BlockPanel";
import { usePanel } from "./panelState";
import { controlOf, sliderTrack } from "./paramUi";

const BLOCKS = JSON.parse(
  execFileSync(
    "uv",
    [
      ...["run", "--no-sync", "python", "-c"],
      "import json; from vibechem_core.blocks import default_registry; " +
        "print(json.dumps([m.to_detail_dict() for m in default_registry().metadata()]))",
    ],
    { cwd: resolve(process.cwd(), ".."), encoding: "utf-8" },
  ),
) as BlockDetail[];

function engine(input: RequestInfo | URL): Promise<Response> {
  const url = String(input);
  const id = /\/blocks\/(.+)$/.exec(url)?.[1];
  const body = id === undefined ? { datasets: [] } : BLOCKS.find((b) => b.block_id === id);
  // A preview or a result is not what is tested here: it never comes.
  if (id === undefined && !url.endsWith("/datasets")) return new Promise(() => undefined);
  return Promise.resolve(
    new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } }),
  );
}

async function show(blockId: string, issues: Issue[] = []) {
  useProject.setState({
    project: { project_id: "prj_1" } as never,
    checked: { valid: true, leakageSafe: true, staleNodes: [], issues },
  });
  usePipeline.setState({
    meta: { pipeline_id: "ppl_1" } as never,
    nodes: [{ id: "nd_1", type: "library", position: { x: 0, y: 0 }, data: { blockId } }],
    edges: [],
  });
  usePanel.getState().openPanel("nd_1");
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BlockPanel onOpenDocs={vi.fn()} />
    </QueryClientProvider>,
  );
  if (blockId === "data.dataset") {
    await screen.findByRole("textbox", { name: "Note" }); // all its settings stand open
    return;
  }
  const more = await screen.findByRole("button", { name: "More settings" });
  if (more.getAttribute("aria-expanded") === "false") fireEvent.click(more);
}
const field = (id: string) => document.querySelector<HTMLElement>(`[data-param-id="${id}"]`);
const shown = () =>
  [...document.querySelectorAll("[data-param-id]")].map((e) => e.getAttribute("data-param-id"));
const stored = () => usePipeline.getState().nodes[0]?.data.params ?? {};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(engine));
  window.vibechem = {
    engine: () => Promise.resolve({ port: 1, token: "t" }),
  } as unknown as typeof window.vibechem;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete window.vibechem;
  usePanel.setState({ open: false, nodeId: null });
  usePipeline.setState({ meta: null, nodes: [], edges: [] });
  useProject.setState({ project: null, checked: null });
});

describe("every block of the engine", () => {
  it("is loaded", () => {
    expect(BLOCKS.length).toBeGreaterThanOrEqual(80);
  });

  it.each(BLOCKS.map((b) => [b.block_id, b] as const))(
    "%s has valid defaults and shows each setting once",
    async (blockId, { params }) => {
      const defaults = resolvedValues(params, undefined);
      for (const param of params) {
        expect(validateParam(param, defaults[param.param_id], defaults), param.param_id).toBeNull();
      }
      await show(blockId);
      const wanted = params
        .filter((p) => isVisible(p, defaults, params))
        .map((p) => p.param_id)
        // The tests of a Validation block have controls of their own.
        .filter((id) => !(blockId === VALIDATION_BLOCK && id === "tests"));
      expect(shown()).toEqual(expect.arrayContaining(wanted));
      for (const id of wanted) expect(shown().filter((x) => x === id)).toHaveLength(1);
    },
  );

  // Labels and option values (R106 (5), DATA_MODEL.md §5.1).
  it.each(LANGUAGES)("has a %s text for every label and option value", (lng) => {
    const needed = BLOCKS.flatMap((b) =>
      b.params.flatMap((p) => [
        p.label_key,
        ...(p.type === "enum" ? p.choices.map((c) => `${p.label_key}.options.${String(c)}`) : []),
      ]),
    );
    expect(needed.length).toBeGreaterThan(80);
    expect(needed.filter((key) => !i18next.exists(key, { lng, fallbackLng: false }))).toEqual([]);
  });
});

/** Numbers that can be anything: shifts, factors, cores. */
const FREE = new Set(
  ["fill_value", "offset", "scale", "popmean", "mu", "seed", "n_jobs"].concat(
    // A place on the axis has a range once there are data.
    ["start", "stop", "wavelength", "x_wavelength", "y_wavelength"],
  ),
);

describe("every number setting", () => {
  it("has a slider or buttons, with its default on it", () => {
    for (const p of BLOCKS.flatMap((b) => b.params)) {
      if ((p.type !== "int" && p.type !== "float") || FREE.has(p.param_id)) continue;
      const ends = controlOf(p) === "segmented" ? null : sliderTrack(p)?.ends;
      expect(ends, p.label_key).not.toBeUndefined();
      if (ends === null || ends === undefined) continue;
      expect(p.default, p.label_key).toBeGreaterThanOrEqual(ends[0]);
      expect(p.default, p.label_key).toBeLessThanOrEqual(ends[1]);
    }
  });
});

describe("the settings of a block", () => {
  it("are named in words, their values too", async () => {
    await show("preprocess.savgol");
    expect(screen.getByRole("option", { name: "Fit the curve to the end" })).toBeDefined();
    expect(screen.getByText("Smoothing window")).toBeDefined();
  });

  it("come and go with the setting they depend on (visible_if)", async () => {
    await show("split.random");
    expect([field("test_fraction"), field("n_test")].map((f) => f !== null)).toEqual([true, false]);
    fireEvent.click(field("size_by")?.querySelectorAll('[role="radio"]')[1] as HTMLElement);
    expect(stored()).toEqual({ size_by: "count" });
    expect([field("test_fraction"), field("n_test")].map((f) => f !== null)).toEqual([false, true]);
  });

  it("keep wrong text in a plain field, say what the engine found, and can be reset", async () => {
    const issue = (severity: "error" | "warning", params: Issue["params"]): Issue => ({
      code: "BLOCK_PARAM_INVALID",
      message_key: "errors.block.param_invalid",
      node_id: "nd_1",
      port_id: null,
      severity,
      params,
    });
    await show("split.random", [
      issue("error", { param_id: "seed", reason: "type" }),
      issue("warning", { param_id: "group_aware", reason: "type" }),
    ]);
    expect(field("seed")?.querySelector('[role="alert"]')?.textContent).toMatch(/not valid/);
    expect(field("group_aware")?.querySelector('[role="status"]')).not.toBeNull();

    const input = field("seed")?.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "abc" } });
    expect(input.value).toBe("abc"); // never corrected behind the user's back
    expect(stored()).toEqual({});

    act(() => {
      usePipeline.getState().setParam("nd_1", "seed", 7);
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset settings" }));
    expect(stored()).toEqual({});
  });
});
