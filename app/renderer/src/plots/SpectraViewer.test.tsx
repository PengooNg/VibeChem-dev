// SPDX-License-Identifier: GPL-3.0-or-later
// SpectraViewer: toolbar toggles, keyboard zoom and read-out, and the row list linked to the chart
// (T6.11b). The chart itself is drawn and timed in e2e/spectra-viewer.spec.ts; here it is a stub.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SpectraPreview } from "@/api/client";
import "@/i18n";
import { useViewState } from "@/state/viewState";

import type { ChartInput } from "./spectraChart";
import type { RowMeta } from "./spectraStats";
import { SpectraViewer } from "./SpectraViewer";

const createSpectraChart = vi.hoisted(() => vi.fn());
vi.mock("./spectraChart", () => ({ createSpectraChart }));

const chart = {
  plot: {
    setSize: vi.fn(),
    setScale: vi.fn(),
    batch: (run: () => void) => {
      run();
    },
    scales: { x: { min: 1200, max: 1400 }, y: { min: 0, max: 1 } },
  },
  setDisplay: vi.fn(),
  reset: vi.fn(),
  zoomBy: vi.fn(),
  moveCursor: vi.fn(),
  cursorRow: vi.fn(() => 1),
  clearCursor: vi.fn(),
  setLocked: vi.fn(),
  setRange: vi.fn(),
  fitHeight: vi.fn(),
  destroy: vi.fn(),
};

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

const x = Float32Array.from([1100, 1500, 2500]);
const lines: SpectraPreview = {
  mode: "lines",
  x,
  y: [Float32Array.from([0.1, 0.2, 0.3]), Float32Array.from([0.4, 0.5, 0.6])],
  rows: [0, 1],
};
const meta: RowMeta = {
  rows: [0, 1],
  sampleIds: ["s1", "s2"],
  variables: [
    {
      name: "group",
      kind: "categorical",
      values: ["A", "B"],
      categories: ["A", "B"],
      min: Number.NaN,
      max: Number.NaN,
    },
  ],
};

function Viewer({
  preview = lines,
  xUnit = "nm",
  withMeta = false,
  colourBy,
}: {
  preview?: SpectraPreview;
  xUnit?: string;
  withMeta?: boolean;
  colourBy?: string;
}) {
  const [selectedRows, setSelectedRows] = useState<number[]>([]);
  return (
    <SpectraViewer
      preview={preview}
      xUnit={xUnit}
      yLabel="Absorbance"
      selectedRows={selectedRows}
      onSelectedRowsChange={setSelectedRows}
      onModeChange={vi.fn()}
      {...(withMeta ? { meta } : {})}
      {...(colourBy === undefined ? {} : { colourBy })}
    />
  );
}

/** The input the viewer handed to the chart when it was built. */
function chartInput(): ChartInput {
  const call = createSpectraChart.mock.calls.at(-1);
  return (call?.[1] ?? {}) as ChartInput;
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  Element.prototype.scrollIntoView ??= () => undefined;
  createSpectraChart.mockReset();
  createSpectraChart.mockImplementation(() => chart);
  for (const spy of Object.values(chart)) {
    if (typeof spy === "function" && "mockClear" in spy) spy.mockClear();
  }
  chart.cursorRow.mockReturnValue(1);
});

afterEach(() => {
  cleanup();
  useViewState.getState().reset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("SpectraViewer", () => {
  it("reverses x for cm⁻¹ by default and offers to turn it around (UI_GUIDE §0 C15)", () => {
    const { unmount } = render(<Viewer xUnit="cm-1" />);
    expect(chartInput().invertX).toBe(true);
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain(
      "Wavenumber (cm⁻¹) (reversed)",
    );
    const invert = screen.getByRole("button", { name: "Reverse X axis" });
    expect(invert.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(invert);
    expect(chartInput().invertX).toBe(false);
    expect(screen.getByRole("img").getAttribute("aria-label")).not.toContain("reversed");
    unmount();

    render(<Viewer xUnit="nm" />);
    expect(chartInput().invertX).toBe(false);
  });

  it("moves the keyboard cursor, zooms and resets from the keyboard (R107)", () => {
    render(<Viewer />);
    const plot = screen.getByRole("img");
    fireEvent.keyDown(plot, { key: "ArrowRight" });
    expect(chart.moveCursor).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(plot, { key: "ArrowLeft", shiftKey: true });
    expect(chart.moveCursor).toHaveBeenLastCalledWith(-10);
    fireEvent.keyDown(plot, { key: "ArrowDown" });
    expect(chart.moveCursor).toHaveBeenLastCalledWith(0, 1);
    fireEvent.keyDown(plot, { key: "ArrowUp" });
    expect(chart.moveCursor).toHaveBeenLastCalledWith(0, -1);
    fireEvent.keyDown(plot, { key: "+" });
    expect(chart.zoomBy).toHaveBeenLastCalledWith(0.7);
    fireEvent.keyDown(plot, { key: "-" });
    expect(chart.zoomBy).toHaveBeenLastCalledWith(1.4);
    for (const key of ["0", "r", "f", "Home"]) {
      fireEvent.keyDown(plot, { key });
      expect(chart.reset).toHaveBeenCalledTimes(1);
      chart.reset.mockClear();
    }
    expect(chart.plot.setSize).not.toHaveBeenCalled();
  });

  it("ignores shortcuts during an IME composition and unknown keys (UI_GUIDE §0 C12)", () => {
    render(<Viewer />);
    const plot = screen.getByRole("img");
    fireEvent.keyDown(plot, { key: "ArrowRight", isComposing: true });
    fireEvent.keyDown(plot, { key: "q" });
    expect(chart.moveCursor).not.toHaveBeenCalled();
    expect(chart.zoomBy).not.toHaveBeenCalled();
  });

  it("keeps the row list, the chart click and the keyboard selection in step (R101 b)", () => {
    render(<Viewer withMeta />);
    // The list shows the sample IDs of the table preview.
    fireEvent.click(screen.getByRole("button", { name: "s1" }));
    expect(screen.getByText("1 selected")).toBeDefined();
    expect(screen.getByRole("button", { name: "s1" }).getAttribute("aria-pressed")).toBe("true");
    expect(chart.setDisplay).toHaveBeenLastCalledWith(
      expect.objectContaining({ selectedRows: [0] }),
    );
    // A click on the chart toggles the row under the pointer.
    act(() => {
      chartInput().onSelectRow?.(1);
    });
    expect(screen.getByText("2 selected")).toBeDefined();
    // Enter toggles the row under the keyboard cursor; Escape clears the selection.
    fireEvent.keyDown(screen.getByRole("img"), { key: "Enter" });
    expect(screen.getByText("1 selected")).toBeDefined();
    fireEvent.keyDown(screen.getByRole("img"), { key: "Escape" });
    expect(chart.clearCursor).toHaveBeenCalled();
    // Nothing selected: the line says how to select instead.
    expect(screen.getByText(/^Click a line to select its sample/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Clear selection" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "s1" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByText(/selected$/)).toBeNull();
  });

  it("shows the rows as Row n without the table preview", () => {
    render(<Viewer />);
    expect(screen.getByRole("button", { name: "Row 0" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Row 1" })).toBeDefined();
  });

  it("draws the mean ± SD and the peak labels only when asked", () => {
    render(<Viewer withMeta colourBy="group" />);
    expect(chart.setDisplay).toHaveBeenLastCalledWith(
      expect.objectContaining({ groups: undefined, peakLabels: false }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Mean ± SD" }));
    expect(chart.setDisplay).toHaveBeenLastCalledWith(
      expect.objectContaining({
        groups: [
          { mean: expect.any(Float64Array), sd: expect.any(Float64Array), colour: "#0072B2" },
          { mean: expect.any(Float64Array), sd: expect.any(Float64Array), colour: "#E69F00" },
        ],
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Peak labels" }));
    expect(chart.setDisplay).toHaveBeenLastCalledWith(
      expect.objectContaining({ peakLabels: true }),
    );
  });

  it("colours the lines by the chosen variable and lists its classes (UI_GUIDE §0 C6)", () => {
    render(<Viewer withMeta colourBy="group" />);
    expect(chart.setDisplay).toHaveBeenLastCalledWith(
      expect.objectContaining({ lineColours: ["#0072B2", "#E69F00"] }),
    );
    // The class labels stand next to their colour in the legend; the rows show the value too.
    for (const label of ["A", "B"]) {
      const inLegend = screen.getAllByText(label).filter((el) => el.closest("button") === null);
      expect(inLegend).toHaveLength(1);
    }
  });

  it("moves the chart with the range slider and fits its height (Stage 8.1)", () => {
    render(<Viewer />);
    act(() => {
      chartInput().onArea?.({ min: 1200, max: 1400, left: 60, width: 500 });
    });
    const low = screen.getByRole("slider", { name: /^Lowest visible value/ });
    expect(low.getAttribute("aria-valuetext")).toBe("1200 nm");
    fireEvent.keyDown(low, { key: "ArrowRight" });
    expect(chart.setRange).toHaveBeenLastCalledWith(1214, 1400);
    fireEvent.click(screen.getByRole("button", { name: "Fit height" }));
    expect(chart.fitHeight).toHaveBeenCalledTimes(1);
  });

  it("keeps a locked view for new data, and frees it when unlocked", () => {
    const next: SpectraPreview = { ...lines, x: Float32Array.from([1100, 1300, 2500]) };
    const { rerender } = render(<Viewer />);
    const lock = screen.getByRole("button", { name: "Lock view" });
    fireEvent.click(lock);
    expect(lock.getAttribute("aria-pressed")).toBe("true");
    expect(chart.setLocked).toHaveBeenLastCalledWith(true);
    for (const name of ["Fit height", "Zoom in", "Zoom out", "Reset zoom"]) {
      expect(screen.getByRole("button", { name }).hasAttribute("disabled")).toBe(true);
    }
    act(() => {
      chartInput().onArea?.({ min: 1200, max: 1400, left: 60, width: 500 });
    });
    chart.plot.setScale.mockClear();
    rerender(<Viewer preview={next} />);
    expect(chartInput().locked).toBe(true);
    expect(chart.plot.setScale).toHaveBeenCalledWith("x", { min: 1200, max: 1400 });
    fireEvent.click(lock);
    chart.plot.setScale.mockClear();
    rerender(<Viewer />);
    expect(chart.plot.setScale).not.toHaveBeenCalled();
  });

  it("reports a Shift+drag selection to onSelectionChange, also when it keeps it itself", () => {
    const onSelectionChange = vi.fn();
    render(
      <SpectraViewer preview={lines} xUnit="nm" yLabel="A" onSelectionChange={onSelectionChange} />,
    );
    act(() => {
      chartInput().onBrushRows?.([1, 0]);
    });
    expect(onSelectionChange).toHaveBeenLastCalledWith([0, 1]);
    expect(screen.getByText("2 selected")).toBeDefined();
  });

  it("offers no Density or mean for a single spectrum (R101 e)", () => {
    const single: SpectraPreview = { mode: "lines", x, y: [Float32Array.from([0.1, 0.2, 0.3])] };
    render(<Viewer preview={single} />);
    for (const name of ["Density", "Lines", "Mean ± SD"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("persists toggles and visible x-range via viewKey and supports custom palette prop", () => {
    const { unmount } = render(
      <SpectraViewer
        preview={lines}
        xUnit="nm"
        yLabel="Absorbance"
        meta={meta}
        colourBy="group"
        palette="tableau10"
        viewKey="viewer:rk_persist"
      />,
    );
    expect(chart.setDisplay).toHaveBeenLastCalledWith(
      expect.objectContaining({ lineColours: ["#4E79A7", "#F28E2B"] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Mean ± SD" }));
    fireEvent.click(screen.getByRole("button", { name: "Peak labels" }));
    act(() => {
      chartInput().onArea?.({ min: 1300, max: 1800, left: 60, width: 500 });
    });
    unmount();

    chart.plot.setScale.mockClear();
    render(
      <SpectraViewer
        preview={lines}
        xUnit="nm"
        yLabel="Absorbance"
        meta={meta}
        colourBy="group"
        viewKey="viewer:rk_persist"
      />,
    );
    expect(screen.getByRole("button", { name: "Mean ± SD" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Peak labels" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(chart.plot.setScale).toHaveBeenCalledWith("x", { min: 1300, max: 1800 });
  });

  it("writes down the height of a zoom and the lock too, for a pop-out window", () => {
    const view = <SpectraViewer preview={lines} xUnit="nm" yLabel="A" viewKey="viewer:rk_lock" />;
    const { unmount } = render(view);
    act(() => {
      chartInput().onArea?.({ min: 1300, max: 1800, y: [0.2, 0.4], left: 60, width: 500 });
    });
    fireEvent.click(screen.getByRole("button", { name: "Lock view" }));
    unmount();
    chart.plot.setScale.mockClear();
    render(view);
    expect(chartInput().locked).toBe(true);
    expect(screen.getByRole("button", { name: "Lock view" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(chart.plot.setScale).toHaveBeenCalledWith("y", { min: 0.2, max: 0.4 });
  });

  it("repeats zoom steps while holding the Zoom in / Zoom out buttons", () => {
    vi.useFakeTimers();
    render(<Viewer />);
    const zoomIn = screen.getByRole("button", { name: "Zoom in" });
    fireEvent.pointerDown(zoomIn, { button: 0 });
    expect(chart.zoomBy).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(600);
    });
    fireEvent.pointerUp(zoomIn);
    expect(chart.zoomBy.mock.calls.length).toBeGreaterThanOrEqual(3);
  });
});
