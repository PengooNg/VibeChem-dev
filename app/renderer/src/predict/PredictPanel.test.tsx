// SPDX-License-Identifier: GPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { EngineRequestError, type PredictionTable } from "@/api/client";
import { useProject } from "@/state/project";

import * as predictData from "./predictData";
import { PredictPanel } from "./PredictPanel";

const mockRequest = vi.hoisted(() => vi.fn());
const mockPickModel = vi.hoisted(() => vi.fn());
const mockRunPrediction = vi.hoisted(() => vi.fn());
const mockDownloadCsv = vi.hoisted(() => vi.fn());

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: mockRequest,
}));

const DATASETS = {
  datasets: [
    {
      dataset_id: "ds_1",
      name: "unknowns",
      n_samples: 2,
      n_variables: 401,
      axis_unit: "nm",
      signal_unit: "absorbance",
      y_columns: [],
      has_classes: false,
      has_groups: false,
      has_spatial: false,
      created_at: "2026-12-12T00:00:00Z",
    },
  ],
};

const TABLE: PredictionTable = {
  sampleIds: ["unk_1", "unk_outlier"],
  columns: [{ name: "octane", values: new Float64Array([87.5, 105.2]) }],
  t2: new Float64Array([1.2, 42.8]),
  q: new Float64Array([0.004, 1.5]),
  outsideT2: [false, true],
  outsideQ: [false, true],
  outsideYRange: [false, true],
};

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <PredictPanel projectId="prj_1" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  predictData.resetPredict();
  predictData.openPredict();
  useProject.setState({
    project: { project_id: "prj_1" } as never,
    save: null,
    error: null,
    checked: null,
  });
  mockRequest.mockReset().mockResolvedValue(DATASETS);
  mockPickModel.mockReset().mockResolvedValue("C:\\models\\gasoline.vcm");
  mockRunPrediction.mockReset().mockResolvedValue({
    result: {
      prediction_id: "prd_1",
      status: "succeeded",
      model: {
        name: "gasoline",
        vibechem_version: "0.1.0",
        trained_at: "2026-12-12T00:00:00Z",
      },
      result_key: "res_1",
      applicability: {
        n_samples: 2,
        n_outside_t2: 1,
        n_outside_q: 1,
        axis_check: "ok",
        y_range_warning: true,
      },
      warnings: [],
    },
    table: TABLE,
  });
  mockDownloadCsv.mockReset();
  vi.spyOn(predictData, "pickModelPackage").mockImplementation(mockPickModel);
  vi.spyOn(predictData, "runPrediction").mockImplementation(mockRunPrediction);
  vi.spyOn(predictData, "downloadPredictionsCsv").mockImplementation(mockDownloadCsv);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PredictPanel", () => {
  it("starts with the dataset imported last", async () => {
    const [first] = DATASETS.datasets;
    const older = { ...first, dataset_id: "ds_0", name: "training", created_at: "2026-12-01" };
    mockRequest.mockResolvedValue({ datasets: [older, first] });
    renderPanel();
    await screen.findByText(/training/);
    expect(screen.getByRole<HTMLSelectElement>("combobox").value).toBe("ds_1");
  });

  it("marks nothing in the table when all spectra are like the training data", async () => {
    const outcome = (await mockRunPrediction()) as predictData.PredictOutcome;
    const none = [false, false];
    mockRunPrediction.mockResolvedValueOnce({
      ...outcome,
      table: { ...TABLE, outsideT2: none, outsideQ: none, outsideYRange: none },
    });
    predictData.setPredictModelPath("C:\\models\\gasoline.vcm");
    renderPanel();
    await screen.findByText(/unknowns/);
    fireEvent.click(screen.getByRole("button", { name: "Predict" }));
    expect((await screen.findByRole("status")).textContent).toBe(
      "All 2 samples are within the model's applicability domain.",
    );
    expect(screen.queryByRole("columnheader", { name: "Applicability" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Flagged only" })).toBeNull();
  });

  it("loads a model and dataset, shows applicability flags in text, filters flagged rows and exports CSV", async () => {
    renderPanel();
    await screen.findByText(/unknowns \(2 samples\)/);

    const runBtn = screen.getByRole("button", { name: "Predict" });
    expect(runBtn.hasAttribute("disabled")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Choose model…" }));
    expect(await screen.findByText("gasoline.vcm")).toBeDefined();
    expect(runBtn.hasAttribute("disabled")).toBe(false);

    fireEvent.click(runBtn);
    expect((await screen.findByRole("status")).textContent).toContain(
      "1 of 2 samples exceeds T² or Q limits",
    );
    expect(screen.getByRole("status").textContent).toContain(
      "1 predicted value is outside the range",
    );
    expect(screen.getByText("gasoline · v0.1.0 · 2026-12-12")).toBeDefined();
    expect(screen.getByText("Outside T²: 1 · Outside Q: 1")).toBeDefined();
    expect(
      screen.getByText("Outside T², Outside Q, Value outside the training range"),
    ).toBeDefined();
    expect(screen.getAllByTitle("Above the limit of the model.")).toHaveLength(2); // T² and Q

    // Filter to flagged samples only.
    fireEvent.click(screen.getByRole("button", { name: "Flagged only" }));
    expect(screen.queryByText("unk_1")).toBeNull();
    expect(screen.getByText("unk_outlier")).toBeDefined();

    // Export CSV exports the full decoded table.
    fireEvent.click(screen.getByRole("button", { name: "Export predictions (CSV)" }));
    expect(mockDownloadCsv).toHaveBeenCalledWith(TABLE, "gasoline");
  });

  it("says when a block changed since the export or a unit could not be checked (audit R1)", async () => {
    const outcome = (await mockRunPrediction()) as predictData.PredictOutcome;
    mockRunPrediction.mockResolvedValueOnce({
      ...outcome,
      result: {
        ...outcome.result,
        warnings: [
          {
            code: "PIPELINE_BLOCK_VERSION_CHANGED",
            params: { block_id: "preprocess.normalise", found: "1.0.0", installed: "1.1.0" },
          },
          {
            code: "MODEL_SIGNAL_UNIT_MISMATCH",
            params: { expected: "absorbance", found: "arbitrary" },
          },
        ],
      },
    });
    predictData.setPredictModelPath("C:\\models\\gasoline.vcm");
    renderPanel();
    await screen.findByText(/unknowns/);
    fireEvent.click(screen.getByRole("button", { name: "Predict" }));
    const status = (await screen.findByRole("status")).textContent;
    expect(status).toContain("“Normalization” calculates differently since this model was saved");
    expect(status).toContain("measured in the same way as the training data");
  });

  it("shows a translated MODEL_AXIS_MISMATCH alert when the dataset axis disagrees", async () => {
    mockRunPrediction.mockRejectedValueOnce(
      new EngineRequestError(422, {
        type: "https://vibechem.org/errors/model-axis-mismatch",
        title: "Axis mismatch",
        status: 422,
        code: "MODEL_AXIS_MISMATCH",
        message_key: "errors.model.axis_mismatch",
        params: { expected: "401 points, 900 to 1700 nm", found: "200 points, 400 to 800 nm" },
      }),
    );
    predictData.setPredictModelPath("C:\\models\\gasoline.vcm");
    renderPanel();
    await screen.findByText(/unknowns/);
    fireEvent.click(screen.getByRole("button", { name: "Predict" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("900 to 1700 nm");
    });
  });
});
