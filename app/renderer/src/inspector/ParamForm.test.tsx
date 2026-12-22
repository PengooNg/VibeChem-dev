// SPDX-License-Identifier: GPL-3.0-or-later
// Generated test over every P0 block in `vibechem_core.blocks.default_registry()` (TASKS.md T4.07):
// every block's parameters render and validate, `visible_if` toggles visibility, invalid values
// stay in the field, and engine `BLOCK_PARAM_INVALID` issues render on their field.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import i18next, { LANGUAGES } from "@/i18n";

import { ParamForm } from "./ParamForm";
import { type BlockDetail, type Issue, isVisible, resolvedValues, validateParam } from "./schema";

function loadRegistryBlocks(): BlockDetail[] {
  const repoRoot = resolve(process.cwd(), "..");
  const script =
    "import json; from vibechem_core.blocks import default_registry; " +
    "print(json.dumps([m.to_detail_dict() for m in default_registry().metadata()]))";
  const raw = execFileSync("uv", ["run", "--no-sync", "python", "-c", script], {
    cwd: repoRoot,
    encoding: "utf-8",
  });
  return JSON.parse(raw) as BlockDetail[];
}

const REGISTRY_BLOCKS = loadRegistryBlocks();

afterEach(() => {
  cleanup();
});

describe("ParamForm — generated over every P0 block in the registry", () => {
  it("loads all P0 blocks from vibechem_core", () => {
    expect(REGISTRY_BLOCKS.length).toBeGreaterThanOrEqual(20);
  });

  it.each(REGISTRY_BLOCKS.map((b) => [b.block_id, b] as const))(
    "renders and validates default parameters for %s",
    (_id, detail) => {
      const defaults = resolvedValues(detail.params, undefined);
      for (const param of detail.params) {
        expect(validateParam(param, defaults[param.param_id], defaults)).toBeNull();
      }
      const { container } = render(
        <ParamForm
          nodeId="nd_1"
          detail={detail}
          storedParams={{}}
          issues={[]}
          onChange={vi.fn()}
          onReset={vi.fn()}
        />,
      );
      const visibleBasic = detail.params.filter(
        (p) => !p.advanced && isVisible(p, defaults, detail.params),
      );
      for (const param of visibleBasic) {
        expect(container.querySelector(`[data-param-id="${param.param_id}"]`)).not.toBeNull();
      }
    },
  );
});

describe("parameter strings (R106 (5), DATA_MODEL.md §5.1)", () => {
  // Labels and option values; tooltips stay optional until the Learn content (Phase 6).
  const needed = REGISTRY_BLOCKS.flatMap((b) =>
    b.params.flatMap((p) => [
      p.label_key,
      ...(p.type === "enum" ? p.choices.map((c) => `${p.label_key}.options.${String(c)}`) : []),
    ]),
  );

  it.each(LANGUAGES)("has a %s key for every label and option value of every block", (lng) => {
    expect(needed.length).toBeGreaterThan(80);
    const missing = needed.filter((key) => !i18next.exists(key, { lng, fallbackLng: false }));
    expect(missing).toEqual([]);
  });

  it("shows labels and option values in words", () => {
    const savgol = REGISTRY_BLOCKS.find((b) => b.block_id === "preprocess.savgol");
    if (savgol === undefined) throw new Error("savgol missing");
    render(
      <ParamForm
        nodeId="nd_1"
        detail={savgol}
        storedParams={{}}
        issues={[]}
        onChange={vi.fn()}
        onReset={vi.fn()}
      />,
    );
    expect(screen.getByRole("option", { name: "Fit polynomial at edges" })).toBeDefined();
    expect(screen.getByText("Window (points)")).toBeDefined();
  });
});

describe("ParamForm — behaviour", () => {
  const splitRandom = REGISTRY_BLOCKS.find((b) => b.block_id === "split.random");
  const savgol = REGISTRY_BLOCKS.find((b) => b.block_id === "preprocess.savgol");

  it("hides and shows fields according to visible_if", () => {
    expect(splitRandom).toBeDefined();
    if (splitRandom === undefined) return;
    const block = splitRandom;
    function Harness() {
      const [params, setParams] = useState<Record<string, unknown>>({});
      return (
        <ParamForm
          nodeId="nd_1"
          detail={block}
          storedParams={params}
          issues={[]}
          onChange={(k, v) => {
            setParams((p) => ({ ...p, [k]: v }));
          }}
          onReset={(k) => {
            setParams((p) => Object.fromEntries(Object.entries(p).filter(([key]) => key !== k)));
          }}
        />
      );
    }
    const { container } = render(<Harness />);
    // Default size_by is "fraction" -> test_fraction visible, n_test hidden.
    expect(container.querySelector('[data-param-id="test_fraction"]')).not.toBeNull();
    expect(container.querySelector('[data-param-id="n_test"]')).toBeNull();

    const sizeBySelect = container.querySelector(
      '[data-param-id="size_by"] select',
    ) as HTMLSelectElement;
    // Index 1 is "count"
    fireEvent.change(sizeBySelect, { target: { value: "1" } });
    expect(container.querySelector('[data-param-id="test_fraction"]')).toBeNull();
    expect(container.querySelector('[data-param-id="n_test"]')).not.toBeNull();
  });

  it("keeps invalid raw input in the field and shows BLOCK_PARAM_INVALID reason", () => {
    expect(savgol).toBeDefined();
    if (savgol === undefined) return;
    const onChange = vi.fn();
    const issues: Issue[] = [
      {
        code: "BLOCK_PARAM_INVALID",
        message_key: "errors.block.param_invalid",
        node_id: "nd_1",
        port_id: null,
        severity: "error",
        params: { param_id: "window", reason: "not_odd" },
      },
      {
        code: "BLOCK_PARAM_CAUTION",
        message_key: "warnings.block.caution",
        node_id: "nd_1",
        port_id: null,
        severity: "warning",
        params: { param_id: "polyorder" },
      },
    ];
    const { container } = render(
      <ParamForm
        nodeId="nd_1"
        detail={savgol}
        storedParams={{ window: 12 }}
        issues={issues}
        onChange={onChange}
        onReset={vi.fn()}
      />,
    );
    const windowField = container.querySelector('[data-param-id="window"]');
    expect(windowField?.querySelector('[role="alert"]')?.textContent).toMatch(/odd integer/i);
    const polyField = container.querySelector('[data-param-id="polyorder"]');
    expect(polyField?.querySelector('[role="status"]')).not.toBeNull();

    // Typing malformed text keeps it in the input (never silently corrected).
    const input = windowField?.querySelector("input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "abc" } });
    expect(input.value).toBe("abc");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("resets an overridden field to default and opens per-parameter help", () => {
    expect(savgol).toBeDefined();
    if (savgol === undefined) return;
    const onReset = vi.fn();
    const { container } = render(
      <ParamForm
        nodeId="nd_1"
        detail={savgol}
        storedParams={{ window: 15 }}
        issues={[]}
        onChange={vi.fn()}
        onReset={onReset}
      />,
    );
    const windowField = container.querySelector('[data-param-id="window"]');
    const resetBtn = windowField?.querySelector('button[aria-label^="Reset"]') as HTMLButtonElement;
    expect(resetBtn.disabled).toBe(false);
    fireEvent.click(resetBtn);
    expect(onReset).toHaveBeenCalledWith("window");

    const helpBtn = windowField?.querySelector('button[aria-label^="Help"]') as HTMLButtonElement;
    fireEvent.click(helpBtn);
    expect(screen.getByText("Default")).toBeDefined();
  });
});

describe("ParamForm — focus and issue text (F-10, U06)", () => {
  // Written out, not from the registry: only the first field matters here.
  const block = {
    block_id: "preprocess.savgol",
    params: [
      {
        param_id: "window",
        type: "int",
        default: 15,
        label_key: "params.window",
        tooltip_key: "params.window_tip",
        advanced: false,
      },
    ],
  } as unknown as BlockDetail;
  const form = (nodeId: string, focusSignal: number, issues: Issue[] = []) => (
    <>
      <button type="button">canvas</button>
      <ParamForm
        nodeId={nodeId}
        detail={block}
        storedParams={{}}
        issues={issues}
        onChange={vi.fn()}
        onReset={vi.fn()}
        focusSignal={focusSignal}
      />
    </>
  );
  const canvas = () => screen.getByRole("button", { name: "canvas" });
  const field = (container: HTMLElement) =>
    container.querySelector('[data-param-id="window"] input');

  it("focuses the first field on a double-click only, not when another block is picked", () => {
    const { container, rerender } = render(form("nd_1", 0));
    canvas().focus();
    rerender(form("nd_1", 1)); // double-click
    expect(document.activeElement).toBe(field(container));
    canvas().focus();
    rerender(form("nd_2", 1)); // single click on another block
    expect(document.activeElement).toBe(canvas());
    rerender(form("nd_2", 2));
    expect(document.activeElement).toBe(field(container));
  });

  it("focuses a form that appears after the double-click, once", () => {
    const first = render(form("nd_1", 0));
    first.unmount(); // e.g. the Docs tab is shown, or the block's detail is loading
    const second = render(form("nd_1", 1));
    expect(document.activeElement).toBe(field(second.container));
    second.unmount();
    const third = render(form("nd_2", 1));
    expect(document.activeElement).not.toBe(field(third.container));
  });

  it("names the port in an issue text", () => {
    const issue = (severity: "error" | "warning"): Issue => ({
      code: "PIPELINE_REQUIRED_INPUT_MISSING",
      message_key: "errors.pipeline.required_input_missing",
      node_id: "nd_1",
      port_id: "spectra",
      severity,
      params: { param_id: "window" },
    });
    render(form("nd_1", 0, [issue("error"), issue("warning")]));
    expect(screen.getByRole("alert").textContent).toContain("“spectra”");
    expect(document.body.textContent).not.toContain("{{port}}");
  });
});
