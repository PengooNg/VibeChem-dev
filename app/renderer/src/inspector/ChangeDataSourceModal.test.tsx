// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/ChangeDataSourceModal.test.tsx — the list of imported datasets, what
// picking one writes to the block (one undo entry), and where focus goes on closing.
import "@/i18n";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { notifyDatasetsChanged } from "@/data/importData";
import { type PipelineNode, usePipeline } from "@/state/pipeline";

const mockRequest = vi.hoisted(() => vi.fn());
const markStale = vi.hoisted(() => vi.fn());

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: vi.fn().mockResolvedValue({ port: 9999, token: "tok" }),
  request: mockRequest,
}));
vi.mock("@/state/run", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  markStale,
}));

import { ChangeDataSourceModal } from "./ChangeDataSourceModal";

const dataset = (dataset_id: string, name: string, over: object = {}) => ({
  dataset_id,
  name,
  n_samples: 240,
  n_variables: 1557,
  y_columns: [],
  class_columns: [],
  metadata_columns: [],
  has_groups: false,
  n_groups: 0,
  ...over,
});
const HONEY = dataset("ds_1", "Honey"); // as an engine without `outputs` sends it
const WHEAT = dataset("ds_2", "Wheat", {
  y_columns: ["Protein", "Moisture"],
  class_columns: ["Origin"],
  has_groups: true,
  n_groups: 80,
  outputs: [{ port_id: "nir" }, { port_id: "ch" }],
});
const MILK = dataset("ds_3", "Milk", { outputs: [{ port_id: "spectra" }] });

const onClose = vi.fn();
const onImportNew = vi.fn();

function Host() {
  const [open, setOpen] = useState(false);
  const params = usePipeline((s) => s.nodes[0]?.data.params);
  return (
    <>
      <button
        onClick={() => {
          setOpen(true);
        }}
      >
        opener
      </button>
      <ChangeDataSourceModal
        open={open}
        nodeId="data"
        currentDatasetId={String(params?.["dataset_id"])}
        projectId="prj_1"
        onClose={() => {
          onClose();
          setOpen(false);
        }}
        onImportNew={onImportNew}
      />
    </>
  );
}
function openModal() {
  render(<Host />);
  const opener = screen.getByRole("button", { name: "opener" });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}
const row = (name: string) => screen.findByRole("button", { name: new RegExp(`^${name}`) });
const params = () => usePipeline.getState().nodes[0]?.data.params;
const history = () => usePipeline.temporal.getState();

beforeEach(() => {
  mockRequest.mockReset().mockResolvedValue({ datasets: [HONEY, WHEAT, MILK] });
  const node = (id: string, blockId: string, over: Record<string, unknown> = {}): PipelineNode => ({
    id,
    type: "library",
    position: { x: 0, y: 0 },
    data: { blockId, params: over },
  });
  usePipeline.setState({
    nodes: [node("data", "data.dataset", { dataset_id: "ds_1" }), node("snv", "preprocess.snv")],
    edges: [
      {
        id: "e1",
        source: "data",
        sourceHandle: "spectra",
        target: "snv",
        targetHandle: "spectra",
      },
    ],
  });
  history().clear();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ChangeDataSourceModal", () => {
  it("lists the project's datasets with what they hold, and marks the current one", async () => {
    openModal();
    const honey = await row("Honey");
    expect(mockRequest).toHaveBeenCalledWith(
      expect.anything(),
      "get",
      "/api/v1/projects/{project_id}/datasets",
      { path: { project_id: "prj_1" } },
    );
    expect(honey.getAttribute("aria-current")).toBe("true");
    expect(within(honey).getByText("In use")).toBeDefined();
    expect(within(honey).getByText("240 samples.")).toBeDefined();

    const wheat = await row("Wheat");
    expect(wheat.getAttribute("aria-current")).toBeNull();
    expect(wheat.textContent).toContain(
      "Reference values (Y): Protein and Moisture. Class: Origin.",
    );
    expect(within(wheat).queryByText("In use")).toBeNull();
  });

  it("writes the dataset and its ports as one undo entry, then closes", async () => {
    openModal();
    fireEvent.click(await row("Wheat"));
    expect(params()).toEqual({ dataset_id: "ds_2", output_ports: "nir,ch" });
    expect(markStale).toHaveBeenCalledExactlyOnceWith(["data", "snv"]);
    expect(onClose).toHaveBeenCalledOnce();
    expect(history().pastStates).toHaveLength(1);
    history().undo();
    expect(params()).toEqual({ dataset_id: "ds_1" });
  });

  it.each(["Honey", "Milk"])(
    "clears the ports for a dataset with one output (%s)",
    async (name) => {
      usePipeline.getState().setParam("data", "dataset_id", "ds_2");
      usePipeline.getState().setParam("data", "output_ports", "nir,ch");
      openModal();
      fireEvent.click(await row(name));
      expect(params()).not.toHaveProperty("output_ports");
    },
  );

  it("leaves a wire on its port when the dataset has other outputs, for the engine to report", async () => {
    openModal();
    const wires = () => usePipeline.getState().edges.map((e) => [e.id, e.sourceHandle]);
    fireEvent.click(await row("Wheat"));
    expect(wires()).toEqual([["e1", "spectra"]]);
    history().undo();
    expect(wires()).toEqual([["e1", "spectra"]]);
  });

  it("changes nothing when the current dataset is picked again", async () => {
    openModal();
    fireEvent.click(await row("Honey"));
    expect(params()).toEqual({ dataset_id: "ds_1" });
    expect(history().pastStates).toHaveLength(0);
    expect(markStale).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes on Esc and gives focus back", async () => {
    const opener = openModal();
    await row("Honey");
    expect(document.activeElement).not.toBe(opener);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });

  it("gives focus to the block when the element that had it is gone", async () => {
    const opener = openModal();
    await row("Honey");
    const block = document.createElement("div");
    block.className = "react-flow__node";
    block.dataset["id"] = "data";
    block.tabIndex = 0;
    document.body.append(block);
    const isConnected = vi.spyOn(opener, "isConnected", "get").mockReturnValue(false);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => {
      expect(document.activeElement).toBe(block);
    });
    isConnected.mockRestore();
    block.remove();
  });

  it("asks for a new source for this block", async () => {
    mockRequest.mockResolvedValue({ datasets: [] });
    openModal();
    expect(await screen.findByText("This project has no data yet.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Import other data…" }));
    expect(onImportNew).toHaveBeenCalledExactlyOnceWith("data");
  });

  it("says why the list cannot be read, and reads it again after an import", async () => {
    mockRequest.mockRejectedValueOnce(new Error("offline"));
    openModal();
    expect((await screen.findByRole("alert")).textContent).not.toBe("");
    notifyDatasetsChanged();
    expect(await row("Honey")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
