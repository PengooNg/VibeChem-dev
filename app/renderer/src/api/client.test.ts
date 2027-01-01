// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/api/client.test.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  Float16,
  Int32,
  Int64,
  Table,
  tableFromArrays,
  tableFromIPC,
  tableToIPC,
  vectorFromArray,
} from "apache-arrow";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  decodeArrowTable,
  decodePredictions,
  decodePredictionTable,
  decodePreview,
  decodeRocCurves,
  decodeSpectra,
  EngineRequestError,
  getEngineConnection,
  request,
  REQUEST_TIMEOUT_MS,
  requestArrow,
} from "./client";

/** Arrow IPC stream shaped like the engine's `spectra_to_arrow` output. */
function spectraStream(): Uint8Array {
  const table = tableFromArrays({
    x: new Float32Array([900, 902, 904]),
    y_0: new Float32Array([0.1, 0.2, 0.3]),
    y_1: new Float32Array([1.5, 1.25, 1]),
  });
  return tableToIPC(table, "stream");
}

const connection = { port: 52114, token: "tok" };

afterEach(() => {
  delete window.vibechem;
});

describe("decodeSpectra", () => {
  it("returns the shared x column and one y per spectrum, in order", () => {
    const spectra = decodeSpectra(spectraStream());
    expect(Array.from(spectra.x)).toEqual([900, 902, 904]);
    expect(spectra.y).toHaveLength(2);
    expect(Array.from(spectra.y[1] ?? [])).toEqual([1.5, 1.25, 1]);
  });

  it("rejects a non-float32 column", () => {
    const table = tableFromArrays({ x: new Float64Array([1, 2]) });
    expect(() => decodeSpectra(tableToIPC(table, "stream"))).toThrow(/float32/);
  });
});

/** A `fetch` that always answers `body` (JSON text or bytes) with `status`. */
function answer(body: BodyInit | null, status = 200) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(body, { status })));
}

describe("request", () => {
  it("gives up on an engine that does not answer", async () => {
    const limit = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    // As `fetch` does with an aborted signal.
    const fetchFn = vi.fn<typeof fetch>((_url, init) =>
      init?.signal?.aborted
        ? Promise.reject(new DOMException("timed out", "TimeoutError"))
        : Promise.resolve(new Response("{}")),
    );
    await expect(request(connection, "get", "/api/v1/health", { fetchFn })).rejects.toMatchObject({
      status: 0,
    });
    expect(limit).toHaveBeenCalledWith(REQUEST_TIMEOUT_MS);
    limit.mockRestore();
  });

  it("fills path and query parameters and returns the JSON body", async () => {
    const fetchFn = answer('{"datasets":[]}');
    const body = await request(connection, "get", "/api/v1/projects/{project_id}/datasets", {
      path: { project_id: "prj_a/b" },
      fetchFn,
    });
    expect(body.datasets).toEqual([]);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(
      "http://127.0.0.1:52114/api/v1/projects/prj_a%2Fb/datasets",
    );
    expect(fetchFn.mock.calls[0]?.[1]?.method).toBe("GET");
  });

  it("sends set query parameters only, and returns nothing for 204", async () => {
    const fetchFn = answer(null, 204);
    const path = { project_id: "p", dataset_id: "d" };
    const route = "/api/v1/projects/{project_id}/datasets/{dataset_id}";
    await expect(
      request(connection, "delete", route, { path, query: { force: true }, fetchFn }),
    ).resolves.toBeUndefined();
    await request(connection, "delete", route, { path, query: {}, fetchFn });
    expect(fetchFn.mock.calls.map((call) => String(call[0]).split("/datasets/")[1])).toEqual([
      "d?force=true",
      "d",
    ]);
  });

  it("sends required headers and the body as JSON", async () => {
    const fetchFn = answer("{}");
    const body = {
      format_version: 3,
      pipeline_id: "pl_1",
      name: "n",
      revision: 12,
      created_at: "2026-12-03T00:00:00Z",
      updated_at: "2026-12-03T00:00:00Z",
      nodes: [],
      edges: [],
    } as const;
    const path = { project_id: "p", pipeline_id: "pl_1" };
    const route = "/api/v1/projects/{project_id}/pipelines/{pipeline_id}";
    await request(connection, "put", route, {
      path,
      header: { "if-match": "12" },
      body: { ...body, nodes: [], edges: [] },
      fetchFn,
    });
    const init = fetchFn.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get("If-Match")).toBe("12");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer tok");
    expect(JSON.parse(String(init?.body))).toEqual(body);
    // Never called: the header cannot be left out.
    const refused = () =>
      // @ts-expect-error missing If-Match
      request(connection, "put", route, { path, body: { ...body, nodes: [], edges: [] } });
    expect(refused).toBeTypeOf("function");
  });

  it("carries the engine's problem body on the error", async () => {
    const problem = {
      type: "about:blank",
      title: "Unknown block",
      status: 404,
      code: "BLOCK_NOT_FOUND",
      message_key: "errors.block.not_found",
      params: { block_id: "x" },
    };
    const run = request(connection, "get", "/api/v1/blocks/{block_id}", {
      path: { block_id: "x" },
      fetchFn: answer(JSON.stringify(problem), 404),
    });
    await expect(run).rejects.toMatchObject({ status: 404, problem });
  });

  it("keeps the status when the error body is not a problem", async () => {
    for (const body of ["Bad gateway", "null", '{"detail":"x"}', '{"code":"X"}']) {
      const run = request(connection, "get", "/api/v1/health", { fetchFn: answer(body, 502) });
      await expect(run).rejects.toMatchObject({ status: 502, problem: undefined });
    }
  });

  it("rejects a successful answer that is not JSON", async () => {
    const run = request(connection, "get", "/api/v1/health", { fetchFn: answer("<html>") });
    await expect(run).rejects.toMatchObject({ name: "EngineRequestError", status: 200 });
  });

  it("is typed by the generated schema", () => {
    // Never called: `pnpm typecheck` proves that these do not compile.
    const refused = () => {
      // @ts-expect-error unknown path
      void request(connection, "get", "/api/v1/nope");
      // @ts-expect-error method the path does not have
      void request(connection, "delete", "/api/v1/health");
      // @ts-expect-error missing path parameters
      void request(connection, "get", "/api/v1/blocks/{block_id}");
      // @ts-expect-error missing body
      void request(connection, "put", "/api/v1/settings");
      const preview = "/api/v1/projects/{project_id}/results/{result_key}/preview" as const;
      const at = { path: { project_id: "pj_1", result_key: "rk_1" }, query: { view: "spectra" } };
      // @ts-expect-error an Arrow route is not a JSON route
      void request(connection, "get", preview, at);
      // @ts-expect-error a JSON route is not an Arrow route
      void requestArrow(connection, "get", "/api/v1/health");
    };
    expect(refused).toBeTypeOf("function");
  });
});

describe("requestArrow", () => {
  const PREVIEW = "/api/v1/projects/{project_id}/results/{result_key}/preview" as const;
  const preview = (fetchFn: typeof fetch) =>
    requestArrow(connection, "get", PREVIEW, {
      path: { project_id: "pj_1", result_key: "rk_1" },
      query: { view: "spectra", width: 1200 },
      fetchFn,
    });

  it("gets the stream with the bearer token from the engine on 127.0.0.1", async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(spectraStream().slice().buffer)),
    );
    const spectra = decodeSpectra(await preview(fetchFn));

    expect(spectra.y).toHaveLength(2);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(
      "http://127.0.0.1:52114/api/v1/projects/pj_1/results/rk_1/preview?view=spectra&width=1200",
    );
    expect(init?.method).toBe("GET");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer tok");
  });

  it("throws EngineRequestError with the HTTP status on an error response", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response("{}", { status: 401 })));
    await expect(preview(fetchFn)).rejects.toEqual(new EngineRequestError(401));
  });

  it("throws EngineRequestError(0) when the engine is unreachable", async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")));
    await expect(preview(fetchFn)).rejects.toMatchObject({ status: 0 });
  });
});

describe("getEngineConnection", () => {
  it("asks the preload bridge", async () => {
    window.vibechem = {
      engine: () => Promise.resolve(connection),
      pickFolder: () => Promise.resolve(null),
      saveFile: () => Promise.resolve(null),
      pickDataFile: () => Promise.resolve(null),
      setTheme: () => Promise.resolve(),
    };
    await expect(getEngineConnection()).resolves.toEqual(connection);
  });

  it("fails without the preload bridge (plain browser)", async () => {
    await expect(getEngineConnection()).rejects.toBeInstanceOf(EngineRequestError);
  });
});

describe("decodePreview", () => {
  it("reads a lines answer as lines mode", () => {
    const preview = decodePreview(spectraStream());
    expect(preview.mode).toBe("lines");
    expect(preview.mode === "lines" && preview.y).toHaveLength(2);
  });

  it("reads an engine density answer (fixture made by vibechem_engine.api.preview.density)", () => {
    const bytes = new Uint8Array(
      readFileSync(join(import.meta.dirname, "__fixtures__", "density.arrow")),
    );
    const preview = decodePreview(bytes);
    if (preview.mode !== "density") throw new Error("expected density mode");
    expect(preview.bins).toBe(256);
    expect(preview.counts).toHaveLength(3 * 256);
    // Spectra 0, 1, 2 start at y = 0, 1, 2 over 0..4: bins 0, 64, 128 of the first pixel column.
    expect([0, 64, 128].map((bin) => preview.counts[bin])).toEqual([1, 1, 1]);
    expect(Array.from(preview.mean)).toEqual([1, 2, 3]);
    expect([preview.yMin, preview.yMax, preview.nSpectra]).toEqual([0, 4, 3]);
  });

  it("flips a descending axis to ascending, raster columns included", () => {
    const bytes = new Uint8Array(
      readFileSync(join(import.meta.dirname, "__fixtures__", "density-descending.arrow")),
    );
    const preview = decodePreview(bytes);
    if (preview.mode !== "density") throw new Error("expected density mode");
    expect(Array.from(preview.x)).toEqual([900, 902, 904]);
    // Old last column (y = 2, 3, 4) is now first: bins 128, 192 and the top bin.
    expect([128, 192, 255].map((bin) => preview.counts[bin])).toEqual([1, 1, 1]);
    expect(Array.from(preview.mean)).toEqual([3, 2, 1]);
  });

  it("flips descending lines too", () => {
    const table = tableFromArrays({
      x: new Float32Array([904, 902, 900]),
      y_4: new Float32Array([3, 2, 1]),
    });
    const preview = decodePreview(tableToIPC(table, "stream"));
    if (preview.mode !== "lines") throw new Error("expected lines mode");
    expect(Array.from(preview.x)).toEqual([900, 902, 904]);
    expect(Array.from(preview.y[0] ?? [])).toEqual([1, 2, 3]);
    expect(preview.rows).toEqual([4]);
  });
});

describe("decodeArrowTable", () => {
  const columnOf = (decoded: ReturnType<typeof decodeArrowTable>, name: string) => {
    const found = decoded.columns.find((column) => column.name === name);
    if (found === undefined) throw new Error(`missing column ${name}`);
    return found;
  };
  const numbers = (decoded: ReturnType<typeof decodeArrowTable>, name: string) => {
    const column = columnOf(decoded, name);
    if (column.kind !== "number") throw new Error(`expected number column ${name}`);
    return Array.from(column.values);
  };

  it("decodes float, int/bigint, string and boolean columns", () => {
    const sent = tableFromArrays({
      axis: new Float64Array([900, 902, 904]),
      row_index: new BigInt64Array([0n, 1n, 2n]),
      count32: new Int32Array([-1, 0, 2]),
      sample_id: ["a", "bb", "ccc"],
      flag: [true, false, true],
    });
    const decoded = decodeArrowTable(tableToIPC(sent, "stream"));
    expect(decoded.numRows).toBe(3);
    expect(decoded.columns.map((column) => [column.name, column.kind])).toEqual([
      ["axis", "number"],
      ["row_index", "number"],
      ["count32", "number"],
      ["sample_id", "string"],
      ["flag", "boolean"],
    ]);
    expect(numbers(decoded, "axis")).toEqual([900, 902, 904]);
    expect(numbers(decoded, "row_index")).toEqual([0, 1, 2]);
    expect(numbers(decoded, "count32")).toEqual([-1, 0, 2]);
    const strings = columnOf(decoded, "sample_id");
    expect(strings.kind === "string" && strings.values).toEqual(["a", "bb", "ccc"]);
    const booleans = columnOf(decoded, "flag");
    expect(booleans.kind === "boolean" && booleans.values).toEqual([true, false, true]);
  });

  it("reads nulls of every number type, half floats and a table already read", () => {
    const sent = new Table({
      whole: vectorFromArray([7, null, 9], new Int32()),
      long: vectorFromArray([7n, null, 9n], new Int64()),
      half: vectorFromArray([0.5, null, 2], new Float16()),
    });
    const read = tableFromIPC(tableToIPC(sent, "stream"));
    for (const decoded of [decodeArrowTable(read), decodeArrowTable(tableToIPC(sent, "stream"))]) {
      expect(numbers(decoded, "whole")).toEqual([7, Number.NaN, 9]);
      expect(numbers(decoded, "long")).toEqual([7, Number.NaN, 9]);
      expect(numbers(decoded, "half")).toEqual([0.5, Number.NaN, 2]);
    }
  });

  it("maps numeric nulls to NaN", () => {
    const sent = tableFromArrays({ x: [1.5, null, 3.5] });
    const decoded = decodeArrowTable(tableToIPC(sent, "stream"));
    const column = columnOf(decoded, "x");
    if (column.kind !== "number") throw new Error("expected a number column");
    expect(column.values).toBeInstanceOf(Float64Array);
    expect(column.values.length).toBe(3);
    expect(column.values[0]).toBe(1.5);
    expect(Number.isNaN(column.values[1] ?? 0)).toBe(true);
    expect(column.values[2]).toBe(3.5);
  });

  it("decodes an empty table", () => {
    const empty = decodeArrowTable(tableToIPC(tableFromArrays({}), "stream"));
    expect(empty).toEqual({ numRows: 0, columns: [] });
    const noRows = decodeArrowTable(
      tableToIPC(tableFromArrays({ axis: new Float64Array(0) }), "stream"),
    );
    expect(noRows.numRows).toBe(0);
    expect(noRows.columns).toHaveLength(1);
    expect(noRows.columns[0]?.name).toBe("axis");
    expect(noRows.columns[0]?.kind).toBe("number");
    expect(numbers(noRows, "axis")).toEqual([]);
  });
});

describe("decodePredictions", () => {
  const table = () =>
    tableFromArrays({
      sample_id: ["a", "b"],
      repeat: new BigInt64Array([0n, 1n]),
      y_true_octane: new Float64Array([85, 86]),
      y_pred_octane: new Float64Array([85.5, 85]),
      residual_octane: new Float64Array([0.5, -1]),
    });

  it("reads sample IDs and one set of values per Y column", () => {
    const sent = table();
    sent.schema.metadata.set("y_columns", '["octane"]');
    const decoded = decodePredictions(tableToIPC(sent, "stream"));
    const { sampleIds, repeats, columns } = decoded;
    expect(sampleIds).toEqual(["a", "b"]);
    expect(repeats).toEqual([0, 1]);
    expect(columns.map((c) => c.name)).toEqual(["octane"]);
    expect(Array.from(columns[0]?.measured ?? [])).toEqual([85, 86]);
    expect(Array.from(columns[0]?.predicted ?? [])).toEqual([85.5, 85]);
    expect(Array.from(columns[0]?.residual ?? [])).toEqual([0.5, -1]);
    // Older answers without the diagnostic columns stay valid.
    expect(decoded.t2).toBeUndefined();
    expect(decoded.q).toBeUndefined();
    expect(decoded.leverage).toBeUndefined();
    expect(decoded.dmodx).toBeUndefined();
  });

  it("reads the optional T², Q, leverage and DModX diagnostics when present", () => {
    const sent = tableFromArrays({
      sample_id: ["a", "b"],
      repeat: new BigInt64Array([0n, 1n]),
      y_true_octane: new Float64Array([85, 86]),
      y_pred_octane: new Float64Array([85.5, 85]),
      residual_octane: new Float64Array([0.5, -1]),
      t2: new Float64Array([1.5, 2.5]),
      q: new Float64Array([0.01, 0.02]),
      leverage: new Float64Array([0.4, 0.6]),
      dmodx: new Float64Array([0.3, 0.7]),
    });
    sent.schema.metadata.set("y_columns", '["octane"]');
    const decoded = decodePredictions(tableToIPC(sent, "stream"));
    expect(Array.from(decoded.t2 ?? [])).toEqual([1.5, 2.5]);
    expect(Array.from(decoded.q ?? [])).toEqual([0.01, 0.02]);
    expect(Array.from(decoded.leverage ?? [])).toEqual([0.4, 0.6]);
    expect(Array.from(decoded.dmodx ?? [])).toEqual([0.3, 0.7]);
  });

  it("fails on an answer without the Y column names", () => {
    expect(() => decodePredictions(tableToIPC(table(), "stream"))).toThrow(/y_columns/);
  });
});

describe("decodeRocCurves", () => {
  it("groups one-vs-rest curves by class in class order and reads AUC metadata", () => {
    const sent = tableFromArrays({
      class: ["A", "A", "B", "B", "B"],
      fpr: new Float64Array([0, 1, 0, 0.5, 1]),
      tpr: new Float64Array([0, 1, 0, 0.8, 1]),
    });
    sent.schema.metadata.set("auc", JSON.stringify({ A: 1, B: 0.875 }));
    const decoded = decodeRocCurves(tableToIPC(sent, "stream"));
    expect(decoded.curves.map((curve) => curve.className)).toEqual(["A", "B"]);
    expect(Array.from(decoded.curves[0]?.fpr ?? [])).toEqual([0, 1]);
    expect(Array.from(decoded.curves[0]?.tpr ?? [])).toEqual([0, 1]);
    expect(decoded.curves[0]?.auc).toBe(1);
    expect(Array.from(decoded.curves[1]?.fpr ?? [])).toEqual([0, 0.5, 1]);
    expect(Array.from(decoded.curves[1]?.tpr ?? [])).toEqual([0, 0.8, 1]);
    expect(decoded.curves[1]?.auc).toBe(0.875);
  });

  it("maps null or missing AUC values to null and keeps first-seen class order", () => {
    const sent = tableFromArrays({
      class: ["B", "A", "B"],
      fpr: new Float64Array([0, 0, 1]),
      tpr: new Float64Array([0, 0, 1]),
    });
    sent.schema.metadata.set("auc", JSON.stringify({ A: 0.5, B: null }));
    const decoded = decodeRocCurves(tableToIPC(sent, "stream"));
    expect(decoded.curves.map((curve) => curve.className)).toEqual(["B", "A"]);
    expect(decoded.curves[0]?.auc).toBeNull();
    expect(decoded.curves[1]?.auc).toBe(0.5);
  });

  it("fails on an answer without the auc metadata", () => {
    const sent = tableFromArrays({
      class: ["A"],
      fpr: new Float64Array([0]),
      tpr: new Float64Array([0]),
    });
    expect(() => decodeRocCurves(tableToIPC(sent, "stream"))).toThrow(/auc/);
  });
});

describe("decodePredictionTable", () => {
  it("reads sample IDs, multiple y_pred_ columns, T2, Q and applicability booleans", () => {
    const sent = tableFromArrays({
      row_index: new BigInt64Array([0n, 1n]),
      sample_id: ["u1", "u2"],
      y_pred_octane: new Float64Array([88.1, 91.4]),
      y_pred_cetane: new Float64Array([42.0, 45.5]),
      t2: new Float64Array([1.1, 22.3]),
      q: new Float64Array([0.005, 0.8]),
      outside_t2: [false, true],
      outside_q: [false, true],
      outside_y_range: [false, true],
    });
    const decoded = decodePredictionTable(tableToIPC(sent, "stream"));
    expect(decoded.sampleIds).toEqual(["u1", "u2"]);
    expect(decoded.columns.map((c) => c.name)).toEqual(["octane", "cetane"]);
    expect(Array.from(decoded.columns[0]?.values ?? [])).toEqual([88.1, 91.4]);
    expect(Array.from(decoded.t2)).toEqual([1.1, 22.3]);
    expect(Array.from(decoded.q)).toEqual([0.005, 0.8]);
    expect(decoded.outsideT2).toEqual([false, true]);
    expect(decoded.outsideQ).toEqual([false, true]);
    expect(decoded.outsideYRange).toEqual([false, true]);
  });

  it("throws when no y_pred_ column is present", () => {
    const sent = tableFromArrays({
      sample_id: ["u1"],
      t2: new Float64Array([1.0]),
      q: new Float64Array([0.1]),
      outside_t2: [false],
      outside_q: [false],
      outside_y_range: [false],
    });
    expect(() => decodePredictionTable(tableToIPC(sent, "stream"))).toThrow(/y_pred_/);
  });
});
