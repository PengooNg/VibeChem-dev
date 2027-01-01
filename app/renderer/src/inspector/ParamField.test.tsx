// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/ParamField.test.tsx — one parameter field: one control per value, no
// per-field reset, and seeds typed higher than the dice range.
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { usePipeline } from "@/state/pipeline";

import { ParamField } from "./ParamField";

const param = (id: string, block: string, rest: object) => ({
  param_id: id,
  label_key: `blocks.${block}.params.${id}`,
  tooltip_key: `blocks.${block}.params.${id}.tip`,
  advanced: false,
  ...rest,
});

const windowParam = param("window", "preprocess.savgol", {
  type: "int",
  default: 15,
  min: 5,
  max: 101,
  odd_only: true,
  control: "slider",
});

const seedParam = param("seed", "split.random", { type: "int", default: 0, min: 0 });

function show(paramSpec: object, value: unknown, onChange: (value: unknown) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ParamField
        nodeId={null}
        param={paramSpec as never}
        value={value}
        allValues={{ [String((paramSpec as { param_id: string }).param_id)]: value }}
        engineErrors={[]}
        engineWarnings={[]}
        onChange={onChange}
        onReset={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  Element.prototype.setPointerCapture = vi.fn();
});

describe("ParamField", () => {
  it("shows one readout and one slider for a slider setting, with no per-field reset", () => {
    const onChange = vi.fn();
    show(windowParam, 15, onChange);
    expect(screen.getAllByRole("slider")).toHaveLength(1);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Reset/ })).toBeNull();
    fireEvent.click(screen.getByTitle("Click to type a value"));
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "20" } });
    fireEvent.blur(field);
    expect(onChange).toHaveBeenCalledWith(21);
  });

  it("has a list of choices on the line of the name, as wide as its longest choice", () => {
    const onChange = vi.fn();
    const mode = param("mode", "preprocess.x", {
      type: "enum",
      default: "a",
      choices: ["a", "b"],
    });
    show(mode, "a", onChange);
    const select = screen.getByRole("combobox");
    expect(select.classList.contains("w-full")).toBe(false);
    expect(select.closest(".contents")).not.toBeNull();
    fireEvent.change(select, { target: { value: "1" } });
    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("makes one undo step of a typed text, not one per letter", () => {
    const at = (title: string) => ({
      nodes: [
        { id: "nd_1", type: "library" as const, position: { x: 0, y: 0 }, data: { blockId: "plot.bar", params: { title } } },
      ],
    }); // prettier-ignore
    usePipeline.setState(at(""));
    usePipeline.temporal.getState().clear();
    show(param("title", "plot.bar", { type: "string", default: "" }), "", (text) => {
      usePipeline.getState().setParam("nd_1", "title", text);
    });
    const field = screen.getByRole("textbox");
    for (const text of ["P", "Pr", "Pro"]) fireEvent.change(field, { target: { value: text } });
    fireEvent.blur(field);
    expect(usePipeline.getState().nodes[0]?.data.params).toEqual({ title: "Pro" });
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
  });

  it("keeps a higher seed typed by hand without clamping it to the dice range", () => {
    const onChange = vi.fn();
    show(seedParam, 0, onChange);
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "2026" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(2026);
  });
});
