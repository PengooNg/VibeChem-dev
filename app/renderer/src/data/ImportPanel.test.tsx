// SPDX-License-Identifier: GPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { EngineRequestError } from "@/api/client";
import { resetPredict, usePredict } from "@/predict/predictData";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";

import { importFile, useImport } from "./importData";
import { ImportPanel } from "./ImportPanel";

const mockRequest = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: mockRequest,
}));

const PREVIEW = {
  import_id: "imp_1",
  detected_format: "csv",
  n_rows: 60,
  n_columns: 404,
  columns: ["sample", "octane", "year", "origin", "900", "1498", "1700"],
  preview_rows: [["sample-01", "92.1", "2021", "lab", "0.1", "0.2", "0.3"]],
  suggested_roles: {
    sample_id: "sample",
    group_id: null,
    y: ["octane", "year"],
    class_label: null,
    metadata: ["origin"],
    spectral_columns: { from: "900", to: "1700", count: 401, axis_unit: "nm" },
  },
  warnings: [{ code: "IMPORT_DUPLICATE_SAMPLE_IDS", params: { count: 3 } }],
  needs_interpolation: false,
};

const select = (name: string) => screen.getByRole<HTMLSelectElement>("combobox", { name });
const choose = (name: string, value: string) => {
  fireEvent.change(select(name), { target: { value } });
};

async function open(preview: object = PREVIEW) {
  window.vibechem = {
    pickDataFile: () => Promise.resolve("C:\\data\\gasoline.csv"),
  } as unknown as NonNullable<Window["vibechem"]>;
  mockRequest.mockResolvedValueOnce(preview);
  await importFile("prj_1", "title", "CSV");
  const pending = useImport.getState().pending;
  if (pending === null) throw new Error("no pending import");
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ImportPanel pending={pending} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockRequest.mockReset();
  useImport.setState({ pending: null, opener: null });
  resetPredict();
  useProject.setState({ project: { project_id: "prj_1" } as never });
  usePipeline.setState({ meta: null, nodes: [], edges: [], unplaced: 0, next: 1 });
});

afterEach(() => {
  cleanup();
  delete window.vibechem;
});

describe("import panel", () => {
  it("shows the suggested roles and sends the corrected ones", async () => {
    await open();
    expect(mockRequest.mock.calls[0]?.[3]).toEqual({
      path: { project_id: "prj_1" },
      body: { paths: ["C:\\data\\gasoline.csv"], format_hint: "auto" },
    });
    expect(select("sample").value).toBe("sample_id");
    expect(select("octane").value).toBe("y");
    expect(select("origin").value).toBe("metadata");
    expect(screen.getByText("sample-01")).toBeTruthy();
    expect(screen.getByText(/Repeated sample IDs: 3\./)).toBeTruthy();

    choose("year", "ignore");
    choose("origin", "sample_id"); // one sample ID column: "sample" gives it up
    expect(select("sample").value).toBe("metadata");

    mockRequest.mockResolvedValueOnce({ dataset_id: "ds_9" });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => {
      expect(useImport.getState().pending).toBeNull();
    });
    expect(mockRequest.mock.calls[1]?.[3]).toEqual({
      path: { project_id: "prj_1", import_id: "imp_1" },
      body: {
        name: "gasoline",
        roles: {
          sample_id: "origin",
          group_id: null,
          y: ["octane"],
          class_label: null,
          metadata: ["sample"],
          spectral_columns: { from: "900", to: "1700" },
          axis_unit: "nm",
          signal_unit: "absorbance",
        },
        interpolate_to: null,
      },
    });
    expect(usePipeline.getState().nodes.map((n) => n.data)).toEqual([
      { blockId: "data.dataset", params: { dataset_id: "ds_9" } },
    ]);
  });

  it("says why the engine refused and stays open", async () => {
    await open();
    mockRequest.mockRejectedValueOnce(
      new EngineRequestError(422, {
        code: "REQUEST_INVALID",
        message_key: "errors.request.invalid",
        params: { errors: [{ location: "body.roles.y", detail: "not numeric" }] },
      } as never),
    );
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "A reference value column holds text. Give it another role.",
    );
    expect(useImport.getState().pending).not.toBeNull();
    expect(usePipeline.getState().nodes).toEqual([]);
  });

  it("says that a changed spectral range leaves columns out", async () => {
    await open();
    expect(screen.queryByText(/are not imported/)).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Last column" }), {
      target: { value: "1498" },
    });
    expect(screen.getByText(/left out of the spectral range: 1700/)).toBeTruthy();
  });

  it("cannot be cancelled mid-import, and adds no block to another project", async () => {
    await open();
    let finish: (dataset: object) => void = () => undefined;
    mockRequest.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(true);
    });
    useProject.setState({ project: { project_id: "prj_2" } as never });
    const newer = { ...useImport.getState().pending, projectId: "prj_2" } as never;
    useImport.setState({ pending: newer });
    finish({ dataset_id: "ds_9" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(false);
    });
    expect(usePipeline.getState().nodes).toEqual([]);
    expect(useImport.getState().pending).toBe(newer);
  });

  it("closes on Esc and gives focus back to the button that opened the import (R127 (b))", async () => {
    const opener = document.createElement("button");
    opener.textContent = "Open import";
    document.body.append(opener);
    opener.focus();
    await open();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useImport.getState().pending).toBeNull();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("returns focus to the opener on Cancel (R127 (b))", async () => {
    const opener = document.createElement("button");
    opener.textContent = "Open import";
    document.body.append(opener);
    opener.focus();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(useImport.getState().pending).toBeNull();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("falls back to the Import button when no opener was remembered (R127 (b))", async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    const importButton = document.createElement("button");
    importButton.setAttribute("aria-label", "Import data");
    document.body.append(importButton);
    await open();
    expect(useImport.getState().opener).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.activeElement).toBe(importButton);
    importButton.remove();
  });

  it("cannot import a file without spectral columns", async () => {
    await open({
      ...PREVIEW,
      suggested_roles: { ...PREVIEW.suggested_roles, spectral_columns: null },
    });
    expect(screen.getByRole("alert").textContent).toContain("No spectral columns");
    expect(screen.getByRole("button", { name: "Import" }).hasAttribute("disabled")).toBe(true);
  });

  it("selects the dataset in Predict mode without adding a canvas block when purpose is predict", async () => {
    window.vibechem = {
      pickDataFile: () => Promise.resolve("C:\\data\\unknowns.csv"),
    } as unknown as NonNullable<Window["vibechem"]>;
    mockRequest.mockResolvedValueOnce(PREVIEW);
    await importFile("prj_1", "title", "CSV", "predict");
    const pending = useImport.getState().pending;
    if (pending === null) throw new Error("no pending import");
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ImportPanel pending={pending} />
      </QueryClientProvider>,
    );
    mockRequest.mockResolvedValueOnce({ dataset_id: "ds_pred" });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => {
      expect(useImport.getState().pending).toBeNull();
    });
    expect(usePredict.getState().datasetId).toBe("ds_pred");
    expect(usePipeline.getState().nodes).toEqual([]);
  });
});
