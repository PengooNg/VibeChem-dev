// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pickers/pickerInput.test.tsx — whose data a block's settings are picked from.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";

import { readColumns, useBlockInput } from "./pickerInput";

const mocks = vi.hoisted(() => ({ request: vi.fn(), columns: vi.fn() }));
vi.mock("@/api/client", async (actual) => ({
  ...(await actual<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: mocks.request,
}));
vi.mock("@/drawer/compareModels", async (actual) => ({
  ...(await actual<object>()),
  resultColumns: mocks.columns,
}));

const dataset = (id: string, metadata: string[]) => ({
  dataset_id: id,
  result_key: `res_${id}`,
  y_columns: ["Protein"],
  class_columns: [],
  factor_columns: ["Farm"],
  metadata_columns: ["Farm", ...metadata],
  has_groups: id === "ds_1",
  axis: { unit: "nm", min: 1000, max: 1100, step: 100 },
});
const node = (id: string, blockId: string, params = {}) => ({
  id,
  type: "library" as const,
  position: { x: 0, y: 0 },
  data: { blockId, params },
});
const wire = (source: string, target: string, port = "spectra", to = "spectra") => ({
  id: `${source}-${target}`,
  source,
  sourceHandle: port,
  target,
  targetHandle: to,
});
const TABLE = {
  sample_id: ["a", "b"],
  Protein: Float64Array.of(1, 2),
  "1000.0": Float64Array.of(1, 3),
  "1100.0": Float64Array.of(Number.NaN, 4),
  row_index: Float64Array.of(0, 1),
};

const input = (nodeId: string, wanted = true) => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useBlockInput(nodeId, wanted), { wrapper }).result;
};

beforeEach(() => {
  mocks.request.mockReset();
  mocks.columns.mockReset().mockResolvedValue(TABLE);
  mocks.request.mockImplementation((_c: unknown, _m: unknown, route: string) =>
    Promise.resolve(
      route.endsWith("/datasets")
        ? { datasets: [dataset("ds_1", ["Year"]), dataset("ds_2", ["Batch"])] }
        : {
            outputs: [
              {
                port_id: "scores",
                port_type: "Table",
                result_key: "res_scores",
                summary: { shape: [2, 1], columns: [{ name: "pc_1", dtype: "float64" }] },
              },
            ],
          },
    ),
  );
  useProject.setState({ project: { project_id: "prj_1" } as never });
  useRun.setState({ nodes: {} });
  usePipeline.setState({
    meta: { pipeline_id: "ppl_1" } as never,
    execGroups: [],
    nodes: [
      node("data", "data.dataset", { dataset_id: "ds_1" }),
      node("snv", "preprocess.snv"),
      node("avg", "data.average"),
      node("pca", "explore.pca"),
      node("plot", "plot.scatter"),
      node("alone", "data.select"),
    ],
    edges: [
      wire("data", "snv"),
      wire("snv", "avg"),
      wire("snv", "pca"),
      wire("pca", "plot", "scores", "table"),
    ],
  });
});

describe("the input of a block", () => {
  it("names the columns of the dataset that feeds it, without reading any values", async () => {
    const result = input("avg", false);
    await waitFor(() => {
      expect(result.current.columns.length).toBeGreaterThan(0);
    });
    // ds_2 does not feed the block.
    expect(result.current.columns.map((c) => c.name)).toEqual([
      "sample_id",
      "__replicate__",
      "Protein",
      "Farm",
      "Year",
    ]);
    expect(mocks.columns).not.toHaveBeenCalled();
  });

  it("reads the dataset while the block before has not run", async () => {
    const result = input("avg");
    await waitFor(() => {
      expect(result.current.status).toBe("ready");
    });
    expect(mocks.columns).toHaveBeenCalledWith("prj_1", "res_ds_1");
    expect(result.current.spectrum).toEqual({ axis: [1000, 1100], signal: [2, 4], unit: "nm" });
  });

  it("is a table only after the block before has run", async () => {
    const before = input("plot");
    await waitFor(() => {
      expect(before.current.status).toBe("not_run");
    });
    useRun.setState({ nodes: { pca: { state: "done", warning: false, stored: true } } });
    mocks.columns.mockResolvedValue({ pc_1: Float64Array.of(1, 2) });
    const after = input("plot");
    await waitFor(() => {
      expect(after.current.status).toBe("ready");
    });
    expect(mocks.columns).toHaveBeenLastCalledWith("prj_1", "res_scores");
    expect(after.current.columns).toEqual([{ name: "pc_1", kind: "value", numeric: true }]);
  });

  it("names the columns behind a model that has not run", async () => {
    usePipeline.setState((s) => ({
      nodes: [...s.nodes, node("pls", "model.pls"), node("val", "validate.validation")],
      edges: [...s.edges, wire("snv", "pls"), wire("pls", "val", "model", "model")],
    }));
    const result = input("val", false);
    await waitFor(() => {
      expect(result.current.columns.map((c) => c.name)).toEqual(
        expect.arrayContaining(["__replicate__", "Farm", "Year"]),
      );
    });
    expect(result.current.columns.map((c) => c.name)).not.toContain("Batch");
    expect(result.current).toMatchObject({ status: "not_run", sourceId: "pls" });
  });

  it("says when nothing is connected, and when the data cannot be read", async () => {
    expect(input("alone").current.status).toBe("none");
    mocks.columns.mockRejectedValue(new Error("too large"));
    const result = input("avg");
    await waitFor(() => {
      expect(result.current.status).toBe("failed");
    });
    expect(result.current.columns.map((c) => c.name)).toContain("Year");
  });
});

describe("readColumns", () => {
  it("does not take a column of the user with a number as its name for a wavelength", () => {
    const table = { ...TABLE, "2024": Float64Array.of(5, 6) };
    const named = { ...dataset("ds_1", ["2024"]) };
    const read = readColumns(table, [named], { min: 1000, max: 1100, unit: "nm" }, true);
    expect(read.columns.map((c) => c.name).sort()).toEqual(["2024", "Protein", "sample_id"]);
    expect(read.spectrum?.axis).toEqual([1000, 1100]);
  });
});
