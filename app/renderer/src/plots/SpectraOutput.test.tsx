// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/SpectraOutput.test.tsx — the viewer's own controls: the manual display
// resolution is offered again (Auto, 512, 1024, 2048) and asks the engine for that width.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { useProject } from "@/state/project";

import { SpectraOutput } from "./SpectraOutput";

const arrowRequest = vi.hoisted(() => vi.fn());
const previewOf = vi.hoisted(() => vi.fn());
const decodedTable = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  requestArrow: arrowRequest,
  decodePreview: previewOf,
  decodeArrowTable: decodedTable,
}));
vi.mock("./SpectraViewer", () => ({
  SpectraViewer: () => <p>spectra viewer</p>,
  MAX_LINES: 100,
}));

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  useProject.setState({ project: { project_id: "prj_1" } as never });
  arrowRequest.mockResolvedValue(new Uint8Array([1]));
  decodedTable.mockReturnValue({ numRows: 0, columns: [] });
  previewOf.mockReturnValue({
    mode: "lines",
    x: Float32Array.from([1000, 1100]),
    y: [Float32Array.from([0.1, 0.2])],
    rows: [0],
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  arrowRequest.mockReset();
  previewOf.mockReset();
  decodedTable.mockReset();
  useProject.setState({ project: null });
});

describe("SpectraOutput display resolution", () => {
  it("offers Auto, 512, 1024 and 2048 and requests the chosen width", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <SpectraOutput resultKey="rk_1" xUnit="nm" yLabel="Absorbance" />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("spectra viewer")).toBeDefined();
    const select = screen.getByRole<HTMLSelectElement>("combobox", {
      name: "Display resolution",
    });
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "Auto",
      "512",
      "1024",
      "2048",
    ]);
    fireEvent.change(select, { target: { value: "512" } });
    await vi.waitFor(() => {
      expect(
        arrowRequest.mock.calls.some(
          (call) => (call[3] as { query?: { width?: number } }).query?.width === 512,
        ),
      ).toBe(true);
    });
  });

  it("shows a compact Palette select with smart defaults whenever Colour by is active", async () => {
    decodedTable.mockReturnValue({
      numRows: 9,
      columns: [
        { name: "group", kind: "string", values: ["A", "B", "A", "B", "A", "B", "A", "B", "A"] },
        {
          name: "temp",
          kind: "number",
          values: Float64Array.from([20, 21, 22, 23, 24, 25, 26, 27, 28]),
        },
      ],
    });
    const onPaletteChange = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <SpectraOutput
          resultKey="rk_1"
          xUnit="nm"
          yLabel="Absorbance"
          onPaletteChange={onPaletteChange}
        />
      </QueryClientProvider>,
    );
    const colourSelect = await screen.findByRole<HTMLSelectElement>("combobox", {
      name: "Colour by",
    });
    expect(screen.queryByRole("combobox", { name: "Palette" })).toBeNull();

    // Choosing a continuous variable defaults to viridis.
    fireEvent.change(colourSelect, { target: { value: "temp" } });
    const paletteSelect = screen.getByRole<HTMLSelectElement>("combobox", { name: "Palette" });
    expect(paletteSelect.value).toBe("viridis");
    expect([...paletteSelect.options].map((option) => option.textContent)).toEqual([
      "Viridis",
      "Plasma",
      "Cividis",
      "RdBu",
      "Okabe–Ito",
      "Tableau 10",
      "Greys",
    ]);

    // User can override to plasma.
    fireEvent.change(paletteSelect, { target: { value: "plasma" } });
    expect(paletteSelect.value).toBe("plasma");
    expect(onPaletteChange).toHaveBeenLastCalledWith("plasma");

    // Switching to a categorical variable smart-defaults to okabe_ito.
    fireEvent.change(colourSelect, { target: { value: "group" } });
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Palette" }).value).toBe(
      "okabe_ito",
    );

    // Clearing Colour by hides Palette again.
    fireEvent.change(colourSelect, { target: { value: "" } });
    expect(screen.queryByRole("combobox", { name: "Palette" })).toBeNull();
  });
});
