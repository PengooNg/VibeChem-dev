// SPDX-License-Identifier: GPL-3.0-or-later
import { tableFromArrays, tableToIPC } from "apache-arrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EngineRequestError, type PredictionTable } from "@/api/client";
import * as projectState from "@/state/project";

import {
  EXPORTABLE_MODEL_BLOCKS,
  downloadPredictionsCsv,
  fileBasename,
  predictionsToCsv,
  resetPredict,
  runPrediction,
  saveModelPackage,
} from "./predictData";

const connection = { port: 4321, token: "tok" };

function setBridge(overrides: Partial<NonNullable<Window["vibechem"]>> = {}) {
  window.vibechem = {
    engine: () => Promise.resolve(connection),
    pickFolder: () => Promise.resolve(null),
    saveFile: vi.fn().mockResolvedValue("C:\\models\\pls.vcm"),
    pickDataFile: () => Promise.resolve(null),
    pickModelFile: vi.fn().mockResolvedValue("C:\\models\\pls.vcm"),
    setTheme: () => Promise.resolve(),
    ...overrides,
  };
}

function predictionArrow(): Uint8Array {
  const table = tableFromArrays({
    row_index: new BigInt64Array([0n, 1n]),
    sample_id: ["s1", "s2"],
    y_pred_octane: new Float64Array([87.25, 92.5]),
    t2: new Float64Array([1.2, 18.4]),
    q: new Float64Array([0.002, 0.45]),
    outside_t2: [false, true],
    outside_q: [false, true],
    outside_y_range: [false, false],
  });
  return tableToIPC(table, "stream");
}

beforeEach(() => {
  resetPredict();
  setBridge();
  projectState.useProject.setState({ project: null, save: null, error: null, checked: null });
  vi.spyOn(projectState, "flush").mockResolvedValue(undefined);
});

afterEach(() => {
  delete window.vibechem;
  vi.restoreAllMocks();
});

describe("predictionsToCsv", () => {
  it("never writes a sample id a spreadsheet would run", () => {
    const table: PredictionTable = {
      sampleIds: ["=1+1"],
      columns: [{ name: "@x", values: new Float64Array([-2]) }],
      t2: new Float64Array([1]),
      q: new Float64Array([1]),
      outsideT2: [false],
      outsideQ: [false],
      outsideYRange: [false],
    };
    const [header, row] = predictionsToCsv(table).split("\n");
    expect(header).toContain("sample_id,y_pred_@x,"); // the prefix already makes it text
    expect(row).toBe("'=1+1,-2,1,1,false,false,false");
  });

  it("serialises headers, multi-Y columns, numbers, booleans and RFC 4180 quotes", () => {
    const table: PredictionTable = {
      sampleIds: ['sample, "1"', "s2"],
      columns: [
        { name: "octane", values: new Float64Array([87.5, Number.NaN]) },
        { name: "moisture", values: new Float64Array([12.1, 13.4]) },
      ],
      t2: new Float64Array([1.5, 19.2]),
      q: new Float64Array([0.01, 0.9]),
      outsideT2: [false, true],
      outsideQ: [false, false],
      outsideYRange: [false, true],
    };
    expect(predictionsToCsv(table)).toBe(
      [
        "sample_id,y_pred_octane,y_pred_moisture,t2,q,outside_t2,outside_q,outside_y_range",
        '"sample, ""1""",87.5,12.1,1.5,0.01,false,false,false',
        "s2,,13.4,19.2,0.9,true,false,true",
        "",
      ].join("\n"),
    );
  });

  it("downloads a sanitised .csv filename", () => {
    vi.useFakeTimers();
    const createUrl = vi.fn(() => "blob:test");
    const revokeUrl = vi.fn();
    vi.stubGlobal("URL", { createObjectURL: createUrl, revokeObjectURL: revokeUrl });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    const table: PredictionTable = {
      sampleIds: ["s1"],
      columns: [{ name: "octane", values: new Float64Array([88]) }],
      t2: new Float64Array([1]),
      q: new Float64Array([0.01]),
      outsideT2: [false],
      outsideQ: [false],
      outsideYRange: [false],
    };
    downloadPredictionsCsv(table, "My PLS / v1");
    expect(click).toHaveBeenCalledTimes(1);
    vi.runAllTimers();
    expect(revokeUrl).toHaveBeenCalledWith("blob:test");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
});

describe("saveModelPackage", () => {
  it("returns null without calling the engine when the dialog is cancelled", async () => {
    setBridge({ saveFile: vi.fn().mockResolvedValue(null) });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await expect(
      saveModelPackage({
        projectId: "prj_1",
        pipelineId: "ppl_1",
        nodeId: "nd_pls",
        suggestedName: "PLS",
        dialogTitle: "Save model package",
      }),
    ).resolves.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses to export a stale pipeline if flushing the latest edits failed", async () => {
    vi.spyOn(projectState, "flush").mockImplementation(() => {
      projectState.useProject.setState({ save: "failed", error: new EngineRequestError(500) });
      return Promise.resolve();
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await expect(
      saveModelPackage({
        projectId: "prj_1",
        pipelineId: "ppl_1",
        nodeId: "nd_pls",
        suggestedName: "PLS",
        dialogTitle: "Save model package",
      }),
    ).rejects.toMatchObject({ name: "EngineRequestError", status: 500 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("flushes, posts kind=model format=vcm, and polls until succeeded", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            export_id: "exp_1",
            status: "queued",
            output_path: "C:\\models\\pls.vcm",
            error: null,
          }),
          { status: 202, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            export_id: "exp_1",
            status: "succeeded",
            output_path: "C:\\models\\pls.vcm",
            error: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    const saved = await saveModelPackage({
      projectId: "prj_1",
      pipelineId: "ppl_1",
      nodeId: "nd_pls",
      suggestedName: "Gasoline PLS",
      dialogTitle: "Save model package",
      pollMs: 1,
    });
    expect(saved).toBe("C:\\models\\pls.vcm");
    expect(projectState.flush).toHaveBeenCalledTimes(1);
    expect(window.vibechem?.saveFile).toHaveBeenCalledWith(
      "Save model package",
      "Gasoline_PLS.vcm",
      "vcm",
    );
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const body = JSON.parse(String((fetchSpy.mock.calls[0]?.[1] as RequestInit).body)) as Record<
      string,
      unknown
    >;
    expect(body).toEqual({
      kind: "model",
      format: "vcm",
      pipeline_id: "ppl_1",
      node_id: "nd_pls",
      output_path: "C:\\models\\pls.vcm",
    });
  });

  it("throws EngineRequestError with the job problem when export fails", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          export_id: "exp_2",
          status: "failed",
          output_path: "C:\\models\\pls.vcm",
          error: {
            type: "https://vibechem.org/errors/project-path-not-writable",
            title: "Cannot write",
            status: 422,
            code: "PROJECT_PATH_NOT_WRITABLE",
            message_key: "errors.project.path_not_writable",
            params: { path: "C:\\models\\pls.vcm" },
          },
        }),
        { status: 202, headers: { "Content-Type": "application/json" } },
      ),
    );
    await expect(
      saveModelPackage({
        projectId: "prj_1",
        pipelineId: "ppl_1",
        nodeId: "nd_pls",
        suggestedName: "PLS",
        dialogTitle: "Save model package",
        pollMs: 1,
      }),
    ).rejects.toMatchObject({
      name: "EngineRequestError",
      problem: { code: "PROJECT_PATH_NOT_WRITABLE" },
    });
  });
});

describe("runPrediction", () => {
  it("posts the prediction and decodes the Arrow result table", async () => {
    const arrowBytes = predictionArrow();
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            prediction_id: "prd_1",
            status: "succeeded",
            model: {
              name: "gasoline_pls",
              vibechem_version: "0.1.0",
              trained_at: "2026-12-12T00:00:00Z",
            },
            result_key: "res_abc",
            applicability: {
              n_samples: 2,
              n_outside_t2: 1,
              n_outside_q: 1,
              axis_check: "ok",
              y_range_warning: false,
            },
          }),
          { status: 202, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(arrowBytes.slice().buffer, {
          status: 200,
          headers: { "Content-Type": "application/vnd.apache.arrow.stream" },
        }),
      );
    const outcome = await runPrediction("prj_1", "C:\\models\\pls.vcm", "ds_1");
    expect(outcome.result.model.name).toBe("gasoline_pls");
    expect(outcome.table.sampleIds).toEqual(["s1", "s2"]);
    expect(outcome.table.columns[0]?.name).toBe("octane");
    expect(Array.from(outcome.table.columns[0]?.values ?? [])).toEqual([87.25, 92.5]);
    expect(outcome.table.outsideT2).toEqual([false, true]);
    expect(outcome.table.outsideQ).toEqual([false, true]);
  });

  it("propagates MODEL_AXIS_MISMATCH as EngineRequestError", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: "https://vibechem.org/errors/model-axis-mismatch",
          title: "Axis mismatch",
          status: 422,
          code: "MODEL_AXIS_MISMATCH",
          message_key: "errors.model.axis_mismatch",
          params: { expected: "401 points, 900 to 1700 nm", found: "200 points, 400 to 800 nm" },
        }),
        { status: 422, headers: { "Content-Type": "application/problem+json" } },
      ),
    );
    await expect(runPrediction("prj_1", "C:\\models\\pls.vcm", "ds_1")).rejects.toBeInstanceOf(
      EngineRequestError,
    );
  });
});

describe("fileBasename", () => {
  it("extracts basename for Windows and POSIX paths", () => {
    expect(fileBasename("C:\\models\\pls.vcm")).toBe("pls.vcm");
    expect(fileBasename("/tmp/models/pls.vcm")).toBe("pls.vcm");
  });
});

describe("EXPORTABLE_MODEL_BLOCKS", () => {
  it("matches the engine's exportable regression models", () => {
    expect([...EXPORTABLE_MODEL_BLOCKS].sort()).toEqual([
      "model.mlr",
      "model.pcr",
      "model.pls",
      "model.plsda",
    ]);
  });
});
