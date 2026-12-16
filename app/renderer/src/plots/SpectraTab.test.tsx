// SPDX-License-Identifier: GPL-3.0-or-later
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

const node = (id: string, selected: boolean) => ({
  id,
  type: "library",
  position: { x: 0, y: 0 },
  data: { blockId: "preprocess.snv" },
  selected,
});

const spectra = (portId: string, resultKey: string, unit = "cm-1") => ({
  port_id: portId,
  port_type: "Spectra",
  result_key: resultKey,
  summary: { axis: { unit }, signal_unit: "A" },
});

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SpectraTab", () => {
  it("asks for a selection when no block or several blocks are selected", () => {
    usePipeline.setState({ nodes: [node("a", false), node("b", false)] as never });
    render(<SpectraTab />);
    expect(screen.getByText(/Select a block with a Spectra output/)).toBeDefined();
  });

  it("shows the viewer of the one selected block's Spectra output with its axis unit", () => {
    outputs.mockReturnValue({ ready: true, list: [spectra("spectra", "res_9")] });
    usePipeline.setState({ nodes: [node("a", true), node("b", false)] as never });
    render(<SpectraTab />);
    expect(screen.getByTestId("viewer").textContent).toBe("res_9 cm-1");
    expect(screen.queryByLabelText("Spectra output")).toBeNull();
  });

  it("offers a picker when the block has several Spectra outputs (R101 f)", () => {
    outputs.mockReturnValue({
      ready: true,
      list: [spectra("raw", "res_1", "nm"), spectra("snv", "res_2", "cm-1")],
    });
    usePipeline.setState({ nodes: [node("a", true)] as never });
    render(<SpectraTab />);
    const picker = screen.getByLabelText("Spectra output");
    expect(screen.getByTestId("viewer").textContent).toBe("res_1 nm");
    fireEvent.change(picker, { target: { value: "snv" } });
    expect(screen.getByTestId("viewer").textContent).toBe("res_2 cm-1");
  });

  it("ignores the outputs of other port types", () => {
    outputs.mockReturnValue({
      ready: true,
      list: [
        { port_id: "model", port_type: "Model", result_key: "res_m", summary: {} },
        spectra("spectra", "res_9"),
      ],
    });
    usePipeline.setState({ nodes: [node("a", true)] as never });
    render(<SpectraTab />);
    expect(screen.getByTestId("viewer").textContent).toBe("res_9 cm-1");
    expect(screen.queryByLabelText("Spectra output")).toBeNull();
  });
});
