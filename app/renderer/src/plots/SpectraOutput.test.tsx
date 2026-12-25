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
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  requestArrow: arrowRequest,
  decodePreview: previewOf,
  decodeArrowTable: () => ({ numRows: 0, columns: [] }),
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
});
