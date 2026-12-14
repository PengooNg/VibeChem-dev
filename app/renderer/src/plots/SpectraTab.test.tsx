// SPDX-License-Identifier: GPL-3.0-or-later
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { usePipeline } from "@/state/pipeline";

import { SpectraTab } from "./SpectraTab";

const outputs = vi.hoisted(() => vi.fn());
vi.mock("@/inspector/useNodeOutputs", () => ({ useNodeOutputs: outputs }));
vi.mock("./SpectraOutput", () => ({
  SpectraOutput: ({ resultKey, xUnit }: { resultKey: string; xUnit: string }) => (
    <div data-testid="viewer">{`${resultKey} ${xUnit}`}</div>
  ),
}));

const node = (id: string, selected: boolean) => ({
  id,
  type: "library",
  position: { x: 0, y: 0 },
  data: { blockId: "preprocess.snv" },
  selected,
});

afterEach(() => {
  cleanup();
});

describe("SpectraTab", () => {
  it("asks for a selection when no block or several blocks are selected", () => {
    usePipeline.setState({ nodes: [node("a", false), node("b", false)] as never });
    render(<SpectraTab />);
    expect(screen.getByText(/Select a block with a Spectra output/)).toBeDefined();
  });

  it("shows the viewer of the one selected block's Spectra output with its axis unit", () => {
    outputs.mockReturnValue({
      ready: true,
      list: [
        {
          port_id: "spectra",
          port_type: "Spectra",
          result_key: "res_9",
          summary: { axis: { unit: "cm-1" }, signal_unit: "A" },
        },
      ],
    });
    usePipeline.setState({ nodes: [node("a", true), node("b", false)] as never });
    render(<SpectraTab />);
    expect(screen.getByTestId("viewer").textContent).toBe("res_9 cm-1");
  });

  it("offers a choice between several Spectra outputs", () => {
    outputs.mockReturnValue({
      ready: true,
      list: [
        {
          port_id: "spectra",
          port_type: "Spectra",
          result_key: "res_raw",
          summary: { axis: { unit: "nm" }, signal_unit: "A" },
        },
        {
          port_id: "spectra_selected",
          port_type: "Spectra",
          result_key: "res_selected",
          summary: { axis: { unit: "cm-1" }, signal_unit: "T" },
        },
      ],
    });
    usePipeline.setState({ nodes: [node("a", true), node("b", false)] as never });
    render(<SpectraTab />);
    expect(screen.getByRole("combobox", { name: "Spectra output" })).toBeDefined();
    expect(screen.getByTestId("viewer").textContent).toBe("res_raw nm");
  });
});
