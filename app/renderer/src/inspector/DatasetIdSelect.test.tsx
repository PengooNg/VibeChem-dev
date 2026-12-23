// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/DatasetIdSelect.test.tsx — export polling, xlsx save dialog,
// metadata merge column picker and alert rendering for `data.dataset.dataset_id`; the ports and wires
// that follow a new dataset; the columns offered for `group_column`.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";

import { useDataSourceChange } from "@/data/importData";
import { usePipeline } from "@/state/pipeline";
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
  usePipeline.setState({ nodes: [], edges: [] });
  useDataSourceChange.setState({ nodeId: null, opener: null });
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

describe("fields that know their block", () => {
  const dataset = (dataset_id: string, over: object) => ({
    dataset_id,
    name: dataset_id,
    n_samples: 10,
    n_variables: 50,
    factor_columns: [],
    metadata_columns: [],
    has_groups: false,
    outputs: [{ port_id: "spectra" }],
    ...over,
  });
  const node = (
    id: string,
    blockId: string,
    params: Record<string, unknown>,
    selected = false,
  ) => ({
    id,
    type: "library" as const,
    position: { x: 0, y: 0 },
    data: { blockId, params },
    selected,
  });
  const edge = {
    id: "e1",
    source: "data",
    sourceHandle: "spectra",
    target: "avg",
    targetHandle: "spectra",
  };
  const DATASETS = [
    dataset("ds_1", { factor_columns: ["Farm"], metadata_columns: ["Farm", "Year"] }),
    dataset("ds_2", {
      metadata_columns: ["Batch"],
      has_groups: true,
      outputs: [{ port_id: "nir" }, { port_id: "ch" }],
    }),
  ];
  const draw = (selected: "data" | "avg") => {
    mockRequest.mockResolvedValue({ datasets: DATASETS });
    usePipeline.setState({
      nodes: [
        node("data", "data.dataset", { dataset_id: "ds_1" }, selected === "data"),
        node("avg", "data.average", { group_by: "metadata" }, selected === "avg"),
      ],
      edges: [edge],
    });
    usePipeline.temporal.getState().clear();
  };

  it("changes ports and wires with the dataset, as one undo entry", async () => {
    draw("data");
    renderField(
      "ds_1",
      vi.fn((id: string) => {
        usePipeline.getState().setParam("data", "dataset_id", id);
      }),
    );
    await screen.findByText(/^ds_2/);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "ds_2" } });
    const { nodes, edges } = usePipeline.getState();
    expect(nodes[0]?.data.params).toEqual({ dataset_id: "ds_2", output_ports: "nir,ch" });
    expect(edges[0]?.sourceHandle).toBe("nir");
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
  });

  it("opens Change data source for the block", () => {
    draw("data");
    renderField();
    fireEvent.click(screen.getByRole("button", { name: "Change data source…" }));
    expect(useDataSourceChange.getState().nodeId).toBe("data");
  });

  const renderGroup = (block: string, onChange = vi.fn()) => {
    render(
      <ParamField
        param={{
          ...DATASET_PARAM,
          param_id: "group_column",
          label_key: `blocks.${block}.params.group_column`,
        }}
        value="Farm"
        allValues={{ group_by: "metadata", group_column: "Farm" }}
        engineErrors={[]}
        engineWarnings={[]}
        onChange={onChange}
        onReset={vi.fn()}
      />,
    );
    return onChange;
  };

  it("offers the columns of the dataset upstream for a combined group", async () => {
    draw("avg");
    const onChange = renderGroup("data.average");
    fireEvent.click(await screen.findByRole("button", { name: "Year" }));
    expect(onChange).toHaveBeenCalledWith("Farm, Year");
    expect(screen.getAllByRole("button", { name: "Farm" })).toHaveLength(1);
    // ds_2 does not feed the block: neither its column nor its replicates are offered.
    expect(screen.queryByRole("button", { name: /Batch|Replicate/ })).toBeNull();
  });

  it("offers those of the project while no dataset is connected", async () => {
    draw("avg");
    usePipeline.setState({ edges: [] });
    renderGroup("data.average");
    expect(await screen.findByRole("button", { name: "Batch" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Replicate" })).toBeTruthy();
  });

  it("keeps a plain field for a block that takes one column", () => {
    draw("avg");
    renderGroup("stats.describe");
    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(screen.queryByTestId("group-preview")).toBeNull();
  });
});
