// SPDX-License-Identifier: GPL-3.0-or-later
// ValidationPlots: lazy scatter fetch, toggling both plots, PLS2 column switch, error state (T6.00b).
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Predictions } from "@/api/client";
import { useProject } from "@/state/project";
import { useViewState } from "@/state/viewState";

import { ValidationPlots } from "./ValidationPlots";

const mockRequestArrow = vi.hoisted(() => vi.fn());
const mockDecodePredictions = vi.hoisted(() => vi.fn());
const mockCreateScatterChart = vi.hoisted(() => vi.fn());
const setSelected = vi.hoisted(() => vi.fn());

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  requestArrow: mockRequestArrow,
  decodePredictions: mockDecodePredictions,
}));

vi.mock("./scatterChart", () => ({
  createScatterChart: (...args: unknown[]) => {
    mockCreateScatterChart(...args);
    return {
      plot: { setSize: vi.fn() },
      setSelected,
      reset: vi.fn(),
      destroy: vi.fn(),
    };
  },
}));

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

const SAMPLE_PREDICTIONS: Predictions = {
  sampleIds: ["s1", "s2", "s3"],
  repeats: [0, 0, 0],
  columns: [
    {
      name: "octane",
      measured: Float64Array.from([84.0, 86.0, 89.0]),
      predicted: Float64Array.from([84.2, 85.8, 88.9]),
      residual: Float64Array.from([0.2, -0.2, -0.1]),
    },
    {
      name: "moisture",
      measured: Float64Array.from([1.0, 2.0, 3.0]),
      predicted: Float64Array.from([1.1, 1.9, 3.0]),
      residual: Float64Array.from([0.1, -0.1, 0.0]),
    },
  ],
};

function renderPlots(yUnit: string | null = "%") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ValidationPlots resultKey="res_cv" yUnit={yUnit} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  mockRequestArrow.mockReset();
  mockDecodePredictions.mockReset();
  mockCreateScatterChart.mockReset();
  useProject.setState({ project: { project_id: "prj_1" } as never });
});

afterEach(() => {
  cleanup();
  useViewState.getState().reset();
  vi.unstubAllGlobals();
});

describe("ValidationPlots", () => {
  it("shows predicted against measured, adds the residuals from the same request, and switches PLS2 columns", async () => {
    mockRequestArrow.mockResolvedValue(new Uint8Array([1]));
    mockDecodePredictions.mockReturnValue(SAMPLE_PREDICTIONS);

    renderPlots("%");
    const predImg = await screen.findByRole("img", {
      name: "Predicted against measured (octane)",
    });
    expect(predImg.getAttribute("aria-describedby")).toBeTruthy();
    const predSummaryId = predImg.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(predSummaryId)?.textContent).toContain("3 cross-validated");

    fireEvent.click(screen.getByRole("button", { name: "Residuals" }));
    const resImg = await screen.findByRole("img", {
      name: "Residuals against predicted (octane)",
    });
    const resSummaryId = resImg.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(resSummaryId)?.textContent).toContain("zero-error line");
    // One shared scatter request serves both plots.
    expect(mockRequestArrow).toHaveBeenCalledTimes(1);

    // PLS2 response selector switches both plots.
    const select = screen.getByLabelText("Y column");
    fireEvent.change(select, { target: { value: "moisture" } });
    await waitFor(() => {
      expect(
        screen.getByRole("img", { name: "Predicted against measured (moisture)" }),
      ).toBeDefined();
      expect(
        screen.getByRole("img", { name: "Residuals against predicted (moisture)" }),
      ).toBeDefined();
    });
  });

  it("marks a sample picked in one plot in the other", async () => {
    mockRequestArrow.mockResolvedValue(new Uint8Array([1]));
    mockDecodePredictions.mockReturnValue(SAMPLE_PREDICTIONS);
    renderPlots();
    fireEvent.click(await screen.findByRole("button", { name: "Residuals" }));
    await waitFor(() => {
      expect(mockCreateScatterChart).toHaveBeenCalledTimes(2);
    });
    const options = mockCreateScatterChart.mock.calls[0]?.[1] as {
      onPick: (indices: number[], how: "toggle" | "add") => void;
    };
    act(() => {
      options.onPick([1], "toggle");
    });
    expect(screen.getAllByText("1 selected")).toHaveLength(2);
    expect(setSelected).toHaveBeenLastCalledWith([1]);
  });

  it("shows an alert when the scatter preview request fails", async () => {
    mockRequestArrow.mockRejectedValue(new Error("boom"));
    renderPlots(null);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Could not load the prediction plots.",
    );
  });
});
