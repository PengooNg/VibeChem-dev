// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ImportPanel.test.tsx — the import as App.tsx mounts it: from the picked file
// to the dataset on the canvas or in Predict mode, and where the focus goes (R127 (b)).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18n from "@/i18n";
import { EngineRequestError } from "@/api/client";
import { resetPredict, usePredict } from "@/predict/predictData";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";

import { type ImportPurpose, importFile, useImport } from "./importData";
import { ImportPanel } from "./ImportPanel";

const mockRequest = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: mockRequest,
}));

const WAVELENGTHS = Array.from({ length: 401 }, (_, i) => String(900 + 2 * i));
/** What an engine without the Stage 5 fields answers. */
const PREVIEW = {
  import_id: "imp_1",
  detected_format: "csv",
  n_rows: 60,
  n_columns: 405,
  columns: ["sample", "octane", "year", "origin", ...WAVELENGTHS],
  preview_rows: [["sample-01", "92.1", "2021", "lab", ...WAVELENGTHS.map(() => "0.1")]],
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
const importButton = () => screen.getByRole("button", { name: /^Import/ });

/** As App.tsx: one window per `preview.import_id`. */
function Host() {
  const pending = useImport((s) => s.pending);
  return pending === null ? null : (
    <ImportPanel key={pending.preview.import_id} pending={pending} />
  );
}

async function open(preview: object = PREVIEW, purpose: ImportPurpose = "canvas") {
  window.vibechem = {
    pickDataFile: () => Promise.resolve("C:\\data\\gasoline.csv"),
  } as unknown as NonNullable<Window["vibechem"]>;
  mockRequest.mockResolvedValueOnce(preview);
  await importFile("prj_1", "title", "CSV", purpose);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Host />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockRequest.mockReset();
  localStorage.clear();
  useImport.setState({ pending: null, opener: null });
  resetPredict();
  useProject.setState({ project: { project_id: "prj_1" } as never });
  usePipeline.setState({ meta: null, nodes: [], edges: [], unplaced: 0, next: 1 });
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  delete window.vibechem;
});

describe("import window", () => {
  it("shows the suggested roles and sends the corrected ones", async () => {
    await open();
    expect(mockRequest.mock.calls[0]?.[3]).toEqual({
      path: { project_id: "prj_1" },
      body: { paths: ["C:\\data\\gasoline.csv"], format_hint: "auto" },
    });
    expect(select("sample").value).toBe("sample_id");
    expect(select("octane").value).toBe("y");
    expect(select("origin").value).toBe("info");
    expect(screen.getByText("sample-01")).toBeTruthy();
    expect(screen.getByText(/Repeated sample IDs: 3\./)).toBeTruthy();
    // The window asks nothing about the signal type; the axis unit starts as the reader's.
    expect(screen.queryByText(/Signal/)).toBeNull();
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Axis unit" }).value).toBe("nm");

    choose("year", "skip");
    choose("origin", "sample_id"); // one sample ID column: "sample" gives it up
    expect(select("sample").value).toBe("info");

    mockRequest.mockResolvedValueOnce({ dataset_id: "ds_9" });
    fireEvent.click(importButton());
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
          info: ["sample"],
          spectral_columns: { from: "900", to: "1700" },
          ranges: [{ name: "Series 1", from: "900", to: "1700", role: "features" }],
          axis_unit: "nm",
          signal_unit: "arbitrary",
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
    fireEvent.click(importButton());
    expect((await screen.findByRole("alert")).textContent).toBe(i18n.t("errors.import.refused.y"));
    expect(useImport.getState().pending).not.toBeNull();
    expect(usePipeline.getState().nodes).toEqual([]);
  });

  it("cannot be closed mid-import, and adds no block to another project", async () => {
    await open();
    let finish: (dataset: object) => void = () => undefined;
    mockRequest.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    fireEvent.click(importButton());
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(true);
    });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    const { pending } = useImport.getState();
    expect(pending).not.toBeNull();
    const newer = { ...pending, projectId: "prj_2", preview: { import_id: "other" } } as never;
    act(() => {
      useProject.setState({ project: { project_id: "prj_2" } as never });
      useImport.setState({ pending: newer });
    });
    await act(async () => {
      finish({ dataset_id: "ds_9" });
      await Promise.resolve();
    });
    expect(usePipeline.getState().nodes).toEqual([]);
    expect(useImport.getState().pending).toBe(newer);
  });

  it.each(["Escape", "Cancel"])("gives focus back to the opener on %s (R127 (b))", async (how) => {
    const opener = document.createElement("button");
    opener.textContent = "Open import";
    document.body.append(opener);
    opener.focus();
    await open();
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    if (how === "Escape") fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    else fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(useImport.getState().pending).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });

  it("waits for an opener that is disabled while the read ends (R127 (b))", async () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    await open();
    opener.disabled = true;
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(document.activeElement).not.toBe(opener);
    opener.disabled = false;
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });

  it("falls back to the Import button when no opener is left (R127 (b))", async () => {
    const button = document.createElement("button");
    button.textContent = "Import data";
    document.body.append(button);
    await open();
    expect(useImport.getState().opener).toBeNull();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => {
      expect(document.activeElement).toBe(button);
    });
  });

  it("cannot import a file without spectral columns", async () => {
    await open({
      ...PREVIEW,
      columns: PREVIEW.columns.slice(0, 4),
      suggested_roles: { ...PREVIEW.suggested_roles, spectral_columns: null },
    });
    expect(screen.getByRole("alert").textContent).toContain("No variable columns found");
    expect(importButton().hasAttribute("disabled")).toBe(true);
  });

  it("selects the dataset in Predict mode without adding a canvas block", async () => {
    await open(PREVIEW, "predict");
    mockRequest.mockResolvedValueOnce({ dataset_id: "ds_pred" });
    fireEvent.click(importButton());
    await waitFor(() => {
      expect(useImport.getState().pending).toBeNull();
    });
    expect(usePredict.getState().datasetId).toBe("ds_pred");
    expect(usePipeline.getState().nodes).toEqual([]);
  });
});
