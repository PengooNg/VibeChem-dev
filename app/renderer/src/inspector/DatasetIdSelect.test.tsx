// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/DatasetIdSelect.test.tsx — export polling, xlsx save dialog,
// metadata merge column picker and alert rendering for `data.dataset.dataset_id`.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";

import { useProject } from "@/state/project";

import { ParamField } from "./ParamField";
import type { ParamSpec } from "./schema";

const mockRequest = vi.fn();

vi.mock("@/api/client", async (actual) => {
  const real = await actual<typeof import("@/api/client")>();
  return {
    ...real,
    getEngineConnection: vi.fn().mockResolvedValue({ port: 9999, token: "tok" }),
    request: (...args: unknown[]) => mockRequest(...args) as Promise<unknown>,
  };
});

const DATASET_PARAM: ParamSpec = {
  type: "string",
  param_id: "dataset_id",
  default: "",
  label_key: "blocks.data.dataset.params.dataset_id",
  tooltip_key: "blocks.data.dataset.params.dataset_id.tip",
  advanced: false,
};

function renderField(value = "ds_1", onChange = vi.fn()) {
  return render(
    <ParamField
      param={DATASET_PARAM}
      value={value}
      allValues={{ dataset_id: value }}
      engineErrors={[]}
      engineWarnings={[]}
      onChange={onChange}
      onReset={vi.fn()}
    />,
  );
}

beforeEach(() => {
  mockRequest.mockReset();
  useProject.setState({ project: { project_id: "prj_1" } as never });
});

afterEach(() => {
  cleanup();
  delete window.vibechem;
});

describe("DatasetIdSelect (export polling & metadata merge UX)", () => {
  it("polls background export and reports failure as an alert instead of success", async () => {
    const saveFile = vi.fn().mockResolvedValue("C:\\out\\spectra.xlsx");
    window.vibechem = { saveFile } as unknown as NonNullable<typeof window.vibechem>;
    mockRequest
      .mockResolvedValueOnce({
        datasets: [{ dataset_id: "ds_1", name: "Honey", n_samples: 10, n_variables: 50 }],
      })
      .mockResolvedValueOnce({
        export_id: "exp_1",
        status: "queued",
        output_path: "C:\\out\\spectra.xlsx",
        error: null,
      })
      .mockResolvedValueOnce({
        export_id: "exp_1",
        status: "failed",
        output_path: "C:\\out\\spectra.xlsx",
        error: {
          type: "https://vibechem.org/errors/project-path-not-writable",
          title: "Cannot write",
          status: 422,
          code: "PROJECT_PATH_NOT_WRITABLE",
          message_key: "errors.project.path_not_writable",
          params: { path: "C:\\out\\spectra.xlsx" },
        },
      });

    renderField();
    await waitFor(() => {
      expect(screen.getByText(/Honey/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Export data…" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy();
    });
    expect(saveFile).toHaveBeenCalledWith("Export dataset", "Honey.csv", "data");
    expect(mockRequest).toHaveBeenCalledWith(
      expect.anything(),
      "post",
      "/api/v1/projects/{project_id}/exports",
      expect.objectContaining({
        body: expect.objectContaining({ format: "xlsx", output_path: "C:\\out\\spectra.xlsx" }),
      }),
    );
    expect(screen.queryByText("Data exported.")).toBeNull();
  });

  it("inspects metadata file, lets user pick columns, and sends explicit options", async () => {
    const onChange = vi.fn();
    const pickDataFile = vi.fn().mockResolvedValue(["C:\\data\\meta.csv"]);
    window.vibechem = { pickDataFile } as unknown as NonNullable<typeof window.vibechem>;
    mockRequest
      .mockResolvedValueOnce({
        datasets: [{ dataset_id: "ds_1", name: "Honey", n_samples: 10, n_variables: 50 }],
      })
      .mockResolvedValueOnce({
        import_id: "imp_meta",
        detected_format: "csv",
        n_rows: 10,
        n_columns: 3,
        columns: ["id_col", "temp", "origin"],
        preview_rows: [["1", "22.5", "FR"]],
        suggested_roles: {
          sample_id: "id_col",
          group_id: null,
          class_label: null,
          y: ["temp"],
          metadata: ["origin"],
          spectral_columns: null,
        },
        warnings: [],
        needs_interpolation: false,
      })
      .mockResolvedValueOnce({
        dataset_id: "ds_2",
        name: "Honey + metadata",
        n_samples: 10,
        n_variables: 50,
        merge: {
          matched: 10,
          unmatched_dataset: [],
          unmatched_table: [],
          columns: ["temp", "origin"],
        },
      });

    renderField("ds_1", onChange);
    await waitFor(() => {
      expect(screen.getByText(/Honey/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Merge metadata…" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Sample ID column")).toBeTruthy();
    });
    expect((screen.getByLabelText("temp") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("origin") as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith("ds_2");
    });
    expect(mockRequest).toHaveBeenCalledWith(
      expect.anything(),
      "post",
      "/api/v1/projects/{project_id}/datasets/{dataset_id}/metadata",
      {
        path: { project_id: "prj_1", dataset_id: "ds_1" },
        body: {
          paths: ["C:\\data\\meta.csv"],
          format_hint: "auto",
          name: "Honey + metadata",
          options: { sample_id: "id_col", metadata: ["temp", "origin"] },
        },
      },
    );
  });
});
