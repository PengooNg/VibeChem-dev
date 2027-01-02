// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/api/client.ts — typed calls to the local engine API (DATA_MODEL.md §1–§3).
//
// Paths, parameters, bodies, responses and events come from the generated OpenAPI types
// (`schema.d.ts`, `pnpm gen:api`); `pnpm typecheck` fails when that file is stale.
import { type Table, tableFromIPC, Type, type Vector } from "apache-arrow";

import type { ProfilesBridge } from "@/hints/profilesState";
import type { RecoveryInfo } from "@/shell/CrashRecoveryBanner";

import type { components, paths } from "./schema";

/** Port + session token of the local engine, handed over by the preload (main/preload.ts). */
export interface EngineConnection {
  port: number;
  token: string;
}

/** What can be shown in a window of its own (main/popout.ts). */
export type PopoutKind = "data" | "results" | "panel" | "preview";

/** One entry of the menu bar the page draws (main/menu.ts `PageMenuItem`). */
export interface AppMenuItem {
  /** Absent on a separator. */
  id?: string;
  type: "normal" | "separator" | "checkbox" | "radio";
  label: string;
  shortcut?: string;
  enabled: boolean;
  checked: boolean;
  submenu?: AppMenuItem[];
}

/** An example dataset (main/exampleData.ts). */
export type ExampleDatasetId =
  "general_table" | "olive_oil_ftir" | "wheat_nir" | "polymer_raman" | "nir_transfer";

export interface ExampleDatasetInfo {
  id: ExampleDatasetId;
  /** English name; show `examples.<id>.title` instead. */
  title: string;
  technique: "General" | "FTIR" | "NIR" | "Raman";
  nSamples: number;
  nVariables: number;
  axis: { from: number; to: number; unit: "index" | "nm" | "cm-1" };
  /** Made up, not measured. */
  synthetic: boolean;
}

declare global {
  interface Window {
    /** Set by the Electron preload; absent in a plain browser. */
    vibechem?: {
      engine(): Promise<EngineConnection>;
      /**
       * Calls `listener` on an engine restart (`restarting`, `restarted`, `failed`), with the block
       * that was running when there was one; returns the unsubscribe.
       */
      onEngineStatus?(listener: (status: unknown, crash?: unknown) => void): () => void;
      pickFolder(title: string): Promise<string | null>;
      /** File dialog for a project copy (.vcz): its path, or null when cancelled. */
      pickProjectArchive?(title: string, filterName: string): Promise<string | null>;
      saveFile(
        title: string,
        defaultName: string,
        kind?:
          | "vcz"
          | "vcm"
          | "csv"
          | "xlsx"
          | "data"
          | "py"
          | "html"
          | "md"
          | "txt"
          | "tiff"
          | "pdf"
          | "eps"
          | "svg"
          | "png",
      ): Promise<string | null>;
      /** Temporary HTML path used for a report print-to-PDF export. */
      reportTempPath?(): Promise<string>;
      /** Print the exported HTML report at the temporary path to `pdfPath`. */
      printReportPdf?(pdfPath: string): Promise<void>;
      /** Remove the temporary report files after a PDF export succeeds or fails. */
      discardReport?(): Promise<void>;
      /** The same as `example.prepare`. */
      exampleData?(id?: ExampleDatasetId): Promise<string>;
      /** The example datasets of Help → Example datasets. */
      example?: {
        list(): Promise<ExampleDatasetInfo[]>;
        /** Writes one to disk (default: the general table) and returns its path. */
        prepare(id?: ExampleDatasetId): Promise<string>;
      };
      /** The folder of a project the user has not named yet (main/scratchProject.ts). */
      project?: {
        /** Makes a new empty folder and returns its path. */
        createScratch(): Promise<string>;
        /**
         * Moves the project to the folder the user picked, or to a new subfolder when that holds
         * other files, and returns its new path. Close the project in the engine first.
         */
        adoptScratch(scratchPath: string, targetFolder: string): Promise<string>;
        cleanupScratch(scratchPath: string): Promise<void>;
        /** Asks what to do with an unsaved, untitled project; `null`: not asked (tests). */
        confirmUnsaved?(): Promise<"save" | "discard" | "cancel" | null>;
        /** Whether closing the window would lose an untitled project. */
        setUnsavedScratch?(unsaved: boolean): Promise<void>;
        /** `save` runs before a closing window goes; it answers whether the project is saved. */
        onSaveBeforeClose?(save: () => Promise<boolean>): () => void;
        /** Shows the folder of a project in the file manager. */
        showInFolder?(projectPath: string): Promise<void>;
      };
      /** File dialog for data file(s) to import: their paths, or null when cancelled. */
      pickDataFile(
        title: string,
        filterName: string,
        allFilesFilterName?: string,
      ): Promise<string | string[] | null>;
      /** Folder dialog: the data files in the folder, or null when cancelled. */
      pickDataFolder?(title: string): Promise<string[] | null>;
      /** The table on the clipboard as a file to import: its path, or null when there is none. */
      pasteTable?(): Promise<string | null>;
      /** Returns only the existing project folders from `paths` that contain `project.json`. */
      pathsExist?(paths: readonly string[]): Promise<string[]>;
      /** Writes a validated PNG data URL to the system clipboard. */
      writeClipboardImage?(dataUrl: string): Promise<void>;
      /** Path of a file the user dropped on the window; "" when it is not a file on disk. */
      pathForFile?(file: File): string;
      /** File dialog for a saved model package (.vcm): its path, or null when cancelled. */
      pickModelFile?(title: string, filterName: string): Promise<string | null>;
      /** Light or dark window chrome (Electron `nativeTheme`) for the chosen theme. */
      setTheme(mode: "light" | "dark"): Promise<void>;
      /** Move a backup copy of a closed pipeline file to the system trash/bin (Stage 3.4). */
      trashPipelineFile?(
        projectPath: string,
        pipelineId: string,
        displayName?: string,
      ): Promise<boolean>;
      /** The daily update check, made by the main process (ARCHITECTURE.md §3.9). */
      updateStatus?(): Promise<{ enabled: boolean; newVersion: string | null }>;
      setUpdateCheck?(enabled: boolean): Promise<{ enabled: boolean; newVersion: string | null }>;
      openDownloadPage?(): Promise<void>;
      /** Run and node ids for Help → Copy diagnostics. */
      setRunContext?(context: { run_ids: string[]; node_ids: string[] }): void;
      /** Named sets of defaults (main/profiles.ts). */
      profiles?: ProfilesBridge;
      /** What there is to restore after a crash, or null (main/crashRecovery.ts). */
      recoveryStatus?(): Promise<RecoveryInfo | null>;
      dismissRecovery?(): Promise<void>;
      /** Where the user is now: what a restore opens again. */
      setRecoveryPlace?(place: {
        lastProjectPath: string | null;
        lastPipelineId: string | null;
      }): Promise<void>;
      /** The block the engine is running, or null: a crash is blamed on it. */
      setActiveNode?(nodeId: string | null, blockName?: string): Promise<void>;
      /** The diagnostics block, without paths, file names and data. */
      reportDiagnostics?(): Promise<string>;
      /** Hands a problem report to the browser or the mail program. */
      openReport?(
        target: "github" | "email",
        report: { title: string; body: string; shortBody: string },
      ): Promise<{ complete: boolean }>;
      /** Persist user-changed engine settings for replay on restart (R79). */
      saveSettings?(patch: Record<string, unknown>): Promise<void>;
      /** The settings kept on this machine (main/settings.ts), already checked. */
      readSettings?(): Promise<Record<string, unknown>>;
      /** Low memory mode: the kept choice, and whether this run started with it. */
      getLowMemoryMode?(): Promise<{ enabled: boolean; active: boolean }>;
      /** Keeps low memory mode for the next start. */
      setLowMemoryMode?(enabled: boolean): Promise<{ enabled: boolean; active: boolean }>;
      /** Calls `listener` for each command picked in the native menu; returns the unsubscribe. */
      onMenuCommand?(listener: (command: unknown) => void): () => void;
      /** Calls `listener` with the menu to draw, now and after every change (Windows, Linux). */
      onAppMenu?(listener: (menu: AppMenuItem[]) => void): () => void;
      /** Does what a click on this item of the native menu does. */
      pickMenuItem?(id: string): void;
      /** What the native menu shows (state/commands.ts). */
      syncMenuState?(state: {
        enabled: Record<string, boolean>;
        checked: Record<string, boolean>;
        undoLabel: string;
        redoLabel: string;
        cores?: { current: number; max: number };
        /** How many blocks are selected: Distribute needs three. */
        selectedCount?: number;
      }): void;
      /** Chromium's own text editing, for the text field that has the focus. */
      nativeEdit?(action: "undo" | "redo" | "cut" | "copy" | "paste" | "selectAll"): Promise<void>;
      /** Shows `kind` in a window of its own, or the one already open. */
      openPopout?(kind: PopoutKind, opts: { projectId: string; nodeId?: string }): Promise<void>;
      closePopout?(kind: PopoutKind): Promise<void>;
      /** Calls `listener` when such a window is gone; returns the unsubscribe. */
      onPopoutClosed?(listener: (kind: PopoutKind) => void): () => void;
    };
  }
}

export type Schemas = components["schemas"];
/** Body of every engine error (`application/problem+json`). */
export type Problem = Schemas["Problem"];
/** One message of the `/events` WebSocket; narrow it on `type` (DATA_MODEL.md §3). */
export type EngineEvent = Schemas["EngineEvent"];

type Method = "get" | "put" | "post" | "patch" | "delete";
type Operation<P extends keyof paths, M extends Method> = Exclude<paths[P][M], undefined>;
type Success<O> = O extends { responses: infer R } ? R[keyof R & (200 | 201 | 202 | 204)] : never;
/** The JSON body of a successful answer; `undefined` without a body, `never` if not JSON. */
type JsonResult<O> =
  Success<O> extends infer R
    ? R extends { content: { "application/json": infer B } }
      ? B
      : R extends { content?: never }
        ? undefined
        : never
    : never;
type JsonPath<M extends Method> = {
  [P in keyof paths]: paths[P][M] extends object
    ? [JsonResult<Operation<P, M>>] extends [never]
      ? never
      : P
    : never;
}[keyof paths];
type ArrowPath<M extends Method> = {
  [P in keyof paths]: paths[P][M] extends {
    responses: { 200: { content: { "application/vnd.apache.arrow.stream": unknown } } };
  }
    ? P
    : never;
}[keyof paths];

type Options<O> = (O extends { parameters: { path: infer T } } ? { path: T } : { path?: never }) &
  (O extends { parameters: { query?: infer Q } } ? { query?: Q } : { query?: never }) &
  (O extends { parameters: { header: infer H } } ? { header: H } : { header?: never }) &
  (O extends { requestBody: { content: { "application/json": infer B } } }
    ? { body: B }
    : { body?: never }) & { fetchFn?: typeof fetch };
/** `options` may be left out only when the operation needs no path parameter, header or body. */
type Args<O> =
  Record<never, never> extends Options<O> ? [options?: Options<O>] : [options: Options<O>];

/** Spectra in the `view=spectra` lines format (DATA_MODEL.md §2.8): shared x, one y per spectrum. */
export interface Spectra {
  x: Float32Array;
  y: Float32Array[];
  /** The sample's 0-based row of each `y` (the column name `y_{i}`), when decoded from the engine. */
  rows?: number[];
}

/**
 * An engine request failed; `status` is the HTTP status (0 = engine unreachable) and
 * `problem` the engine's error body, when it sent one.
 */
export class EngineRequestError extends Error {
  constructor(
    readonly status: number,
    readonly problem?: Problem,
    options?: ErrorOptions,
  ) {
    super(`engine request failed (HTTP ${String(status)})`, options);
    this.name = "EngineRequestError";
  }
}

/**
 * No request waits longer than this (R100 b). An engine that hangs is restarted much sooner by
 * the main process; this only ends a single request that never gets its answer. Starting a very
 * large grid search compiles inside the request for minutes (R108), so the limit is generous: a
 * request given up here is still carried out by the engine.
 */
export const REQUEST_TIMEOUT_MS = 600_000;

/** Ask the preload for the engine connection. */
export function getEngineConnection(): Promise<EngineConnection> {
  if (window.vibechem === undefined) return Promise.reject(new EngineRequestError(0));
  return window.vibechem.engine();
}

interface Call {
  path?: object;
  query?: object;
  header?: object;
  body?: unknown;
  fetchFn?: typeof fetch;
}

async function problemOf(response: Response): Promise<Problem | undefined> {
  try {
    const body = (await response.json()) as Partial<Problem> | null;
    return typeof body?.code === "string" && typeof body.message_key === "string"
      ? (body as Problem)
      : undefined;
  } catch {
    return undefined; // not JSON: the status is all there is
  }
}

/** Send one request to the engine; throws `EngineRequestError` unless the answer is 2xx. */
async function send(
  connection: EngineConnection,
  method: Method,
  route: string,
  options: unknown, // a `Call`: casting the generic options there is too complex a union for tsc
): Promise<Response> {
  const { path = {}, query = {}, header = {}, body, fetchFn = fetch } = (options ?? {}) as Call;
  const params = path as Record<string, string>;
  const filled = route.replace(/\{(\w+)\}/g, (_, name: string) =>
    encodeURIComponent(String(params[name])),
  );
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) search.set(name, String(value));
  }
  const suffix = search.size > 0 ? `?${search.toString()}` : "";
  const json = body === undefined ? undefined : JSON.stringify(body); // a bad body is our bug
  let response: Response;
  try {
    response = await fetchFn(`http://127.0.0.1:${String(connection.port)}${filled}${suffix}`, {
      method: method.toUpperCase(),
      headers: {
        ...(header as Record<string, string>),
        Authorization: `Bearer ${connection.token}`,
        ...(json === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(json === undefined ? {} : { body: json }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (cause) {
    throw new EngineRequestError(0, undefined, { cause });
  }
  if (!response.ok) throw new EngineRequestError(response.status, await problemOf(response));
  return response;
}

/** Read the body of a 2xx answer; a cut-off or unreadable one is an `EngineRequestError`. */
async function read<T>(response: Response, body: () => Promise<T>): Promise<T> {
  try {
    return await body();
  } catch (cause) {
    throw new EngineRequestError(response.status, undefined, { cause });
  }
}

/** Call a JSON route of the engine API. */
export async function request<M extends Method, P extends JsonPath<M>>(
  connection: EngineConnection,
  method: M,
  route: P,
  ...[options]: Args<Operation<P, M>>
): Promise<JsonResult<Operation<P, M>>> {
  const response = await send(connection, method, route, options);
  const body = response.status === 204 ? undefined : await read(response, () => response.json());
  return body as JsonResult<Operation<P, M>>;
}

/** Call a route of the engine API that answers an Arrow IPC stream. */
export async function requestArrow<M extends Method, P extends ArrowPath<M>>(
  connection: EngineConnection,
  method: M,
  route: P,
  ...[options]: Args<Operation<P, M>>
): Promise<Uint8Array> {
  const response = await send(connection, method, route, options);
  return new Uint8Array(await read(response, () => response.arrayBuffer()));
}

const descending = (x: Float32Array): boolean =>
  x.length > 1 && (x[0] ?? 0) > (x[x.length - 1] ?? 0);
const reversed = (values: Float32Array): Float32Array => values.slice().reverse();

/** Decode an Arrow IPC stream with columns `x`, `y_0` … `y_{n-1}` (engine `spectra_to_arrow`). */
export function decodeSpectra(bytes: Uint8Array): Spectra {
  return spectraOf(tableFromIPC(bytes));
}

function spectraOf(table: Table): Spectra {
  const column = (name: string): Float32Array => {
    const values: unknown = table.getChild(name)?.toArray();
    if (!(values instanceof Float32Array)) throw new Error(`Arrow column ${name} is not float32`);
    return values;
  };
  const yNames = table.schema.fields.map((field) => field.name).filter((n) => n.startsWith("y_"));
  const x = column("x");
  const rows = yNames.map((n) => Number(n.slice(2)));
  // The axis is strictly monotonic and may descend (cm⁻¹ files); uPlot wants x ascending.
  if (descending(x)) return { x: reversed(x), y: yNames.map((n) => reversed(column(n))), rows };
  return { x, y: yNames.map(column), rows };
}

/** One column of a decoded Arrow table (DATA_MODEL.md §2.8). */
export type DecodedColumn =
  | { name: string; kind: "number"; values: Float64Array }
  | { name: string; kind: "string"; values: string[] }
  | { name: string; kind: "boolean"; values: boolean[] };

/** A generic Arrow IPC table: every column in schema order. */
export interface DecodedTable {
  numRows: number;
  columns: DecodedColumn[];
}

/** A number column as `Float64Array`, nulls as `NaN`. */
function numbersOf(vector: Vector): Float64Array {
  const raw: unknown = vector.toArray();
  let values: Float64Array;
  if (raw instanceof BigInt64Array || raw instanceof BigUint64Array) {
    values = new Float64Array(raw.length);
    for (let i = 0; i < raw.length; i++) values[i] = Number(raw[i]);
  } else if (raw instanceof Uint16Array && vector.type.typeId === Type.Float) {
    // Arrow gives half floats as their bits; only `get` reads them.
    values = Float64Array.from(raw, (_, i) => Number(vector.get(i)));
  } else {
    values = new Float64Array(raw as Float32Array | Float64Array | Int32Array);
  }
  // `toArray` does not look at the validity bitmap.
  if (vector.nullCount > 0) {
    for (let i = 0; i < values.length; i++) if (!vector.isValid(i)) values[i] = Number.NaN;
  }
  return values;
}

/**
 * Decode any Arrow IPC stream, or a table read from one, into plain columns:
 * Float64/Float32/Int64/Int32/Uint* become `Float64Array` (integers and bigints through `Number(...)`, nulls as `NaN`),
 * booleans `boolean[]`, and strings or anything else `string[]`.
 */
export function decodeArrowTable(source: Uint8Array | Table): DecodedTable {
  const table = source instanceof Uint8Array ? tableFromIPC(source) : source;
  const { numRows } = table;
  const columns = table.schema.fields.map((field, index): DecodedColumn => {
    const vector = table.getChildAt(index);
    const typeId = field.type.typeId;
    if (typeId === Type.Float || typeId === Type.Int) {
      const values =
        vector === null ? new Float64Array(numRows).fill(Number.NaN) : numbersOf(vector);
      return { name: field.name, kind: "number", values };
    }
    if (typeId === Type.Bool) {
      const values: boolean[] = [];
      for (let i = 0; i < numRows; i++) values.push(Boolean(vector?.get(i)));
      return { name: field.name, kind: "boolean", values };
    }
    const values: string[] = [];
    for (let i = 0; i < numRows; i++) {
      const value: unknown = vector?.get(i);
      values.push(value === null || value === undefined ? "" : String(value));
    }
    return { name: field.name, kind: "string", values };
  });
  return { numRows, columns };
}

/** Density preview (DATA_MODEL.md §2.8): one row per pixel column, `bins` counts each, bin 0 = lowest y. */
export interface Density {
  x: Float32Array;
  mean: Float32Array;
  sdLo: Float32Array;
  sdHi: Float32Array;
  counts: Uint16Array;
  bins: number;
  yMin: number;
  yMax: number;
  nSpectra: number;
}

/** A `view=spectra` preview: the engine answers lines or density by the number of spectra. */
export type SpectraPreview = ({ mode: "lines" } & Spectra) | ({ mode: "density" } & Density);

/** Decode a `view=spectra` answer; a `density` column means density mode. */
export function decodePreview(bytes: Uint8Array): SpectraPreview {
  const table = tableFromIPC(bytes);
  const density = table.getChild("density");
  if (density === null) return { mode: "lines", ...spectraOf(table) };
  const floats = (name: string): Float32Array => {
    const values: unknown = table.getChild(name)?.toArray();
    if (!(values instanceof Float32Array)) throw new Error(`Arrow column ${name} is not float32`);
    return values;
  };
  const bins: unknown = (density.type as { listSize?: unknown }).listSize;
  if (typeof bins !== "number" || !Number.isInteger(bins) || bins < 1) {
    throw new Error("Arrow column density is not a fixed-size list");
  }
  // The fixed-size list's child holds every count back to back (columns × bins).
  const counts = new Uint16Array(table.numRows * bins);
  let at = 0;
  for (const chunk of density.data) {
    const child = chunk.children[0]?.values as Uint16Array | undefined;
    if (child === undefined) throw new Error("Arrow column density is not a list of uint16");
    const part = child.subarray(chunk.offset * bins, (chunk.offset + chunk.length) * bins);
    counts.set(part, at);
    at += part.length;
  }
  // `y_min` and `y_max` are the text `nan` when no value is finite; a missing key is an error.
  const meta = (key: string): number => {
    const text = table.schema.metadata.get(key);
    if (text === undefined) throw new Error(`Arrow metadata ${key} is missing`);
    return Number(text);
  };
  const x = floats("x");
  const columns = {
    x,
    mean: floats("mean"),
    sdLo: floats("sd_lo"),
    sdHi: floats("sd_hi"),
  };
  // Ascending x for uPlot: flip the columns, and the raster's column blocks with them.
  if (descending(x)) {
    const flipped = new Uint16Array(counts.length);
    const last = table.numRows - 1;
    for (let c = 0; c <= last; c++) {
      flipped.set(counts.subarray(c * bins, (c + 1) * bins), (last - c) * bins);
    }
    counts.set(flipped);
    for (const key of ["x", "mean", "sdLo", "sdHi"] as const) columns[key] = reversed(columns[key]);
  }
  return {
    mode: "density",
    ...columns,
    counts,
    bins,
    yMin: meta("y_min"),
    yMax: meta("y_max"),
    nSpectra: meta("n_spectra"),
  };
}

/** A `view=scatter` preview (DATA_MODEL.md §2.8): the cross-validated predictions of a regression
 *  result; `residual` = predicted − measured. */
export interface Predictions {
  sampleIds: string[];
  /** The CV repeat of each row: with repeated CV a sample ID appears once per repeat. */
  repeats: number[];
  columns: {
    name: string;
    measured: Float64Array;
    predicted: Float64Array;
    residual: Float64Array;
  }[];
  /** Optional per-row PLS/PCR/MLR diagnostics (T6.10a). */
  t2?: Float64Array;
  q?: Float64Array;
  leverage?: Float64Array;
  dmodx?: Float64Array;
}

export function decodePredictions(bytes: Uint8Array): Predictions {
  const table = tableFromIPC(bytes);
  const floats = (name: string): Float64Array => {
    const values: unknown = table.getChild(name)?.toArray();
    if (!(values instanceof Float64Array)) throw new Error(`Arrow column ${name} is not float64`);
    return values;
  };
  const optionalFloats = (name: string): Float64Array | undefined =>
    table.getChild(name) === null ? undefined : floats(name);
  const names = table.schema.metadata.get("y_columns");
  if (names === undefined) throw new Error("Arrow metadata y_columns is missing");
  const cells = (name: string): unknown[] => {
    const column = table.getChild(name);
    if (column === null) throw new Error(`Arrow column ${name} is missing`);
    return Array.from({ length: table.numRows }, (_, i) => column.get(i) as unknown);
  };
  const t2 = optionalFloats("t2");
  const q = optionalFloats("q");
  const leverage = optionalFloats("leverage");
  const dmodx = optionalFloats("dmodx");
  return {
    sampleIds: cells("sample_id").map(String),
    repeats: cells("repeat").map(Number),
    columns: (JSON.parse(names) as string[]).map((name) => ({
      name,
      measured: floats(`y_true_${name}`),
      predicted: floats(`y_pred_${name}`),
      residual: floats(`residual_${name}`),
    })),
    ...(t2 === undefined ? {} : { t2 }),
    ...(q === undefined ? {} : { q }),
    ...(leverage === undefined ? {} : { leverage }),
    ...(dmodx === undefined ? {} : { dmodx }),
  };
}

/** One class's one-vs-rest ROC curve (`GET …/preview?view=curve`, T6.10a). */
export interface RocClassCurve {
  className: string;
  fpr: Float64Array;
  tpr: Float64Array;
  auc: number | null;
}

/** One-vs-rest ROC curves of a classification result, grouped in class order. */
export interface RocCurves {
  curves: RocClassCurve[];
}

export function decodeRocCurves(bytes: Uint8Array): RocCurves {
  const table = tableFromIPC(bytes);
  const floats = (name: string): Float64Array => {
    const values: unknown = table.getChild(name)?.toArray();
    if (!(values instanceof Float64Array)) throw new Error(`Arrow column ${name} is not float64`);
    return values;
  };
  const cells = (name: string): unknown[] => {
    const column = table.getChild(name);
    if (column === null) throw new Error(`Arrow column ${name} is missing`);
    return Array.from({ length: table.numRows }, (_, i) => column.get(i) as unknown);
  };
  const aucText = table.schema.metadata.get("auc");
  if (aucText === undefined) throw new Error("Arrow metadata auc is missing");
  const aucs = JSON.parse(aucText) as Record<string, number | null>;
  const classes = cells("class").map(String);
  const fpr = floats("fpr");
  const tpr = floats("tpr");
  const grouped = new Map<string, { fpr: number[]; tpr: number[] }>();
  for (let i = 0; i < table.numRows; i++) {
    const className = classes[i] ?? "";
    const entry = grouped.get(className) ?? { fpr: [], tpr: [] };
    entry.fpr.push(fpr[i] ?? Number.NaN);
    entry.tpr.push(tpr[i] ?? Number.NaN);
    grouped.set(className, entry);
  }
  return {
    curves: Array.from(grouped, ([className, values]) => ({
      className,
      fpr: Float64Array.from(values.fpr),
      tpr: Float64Array.from(values.tpr),
      auc: aucs[className] ?? null,
    })),
  };
}

/** A Predict mode result table (DATA_MODEL.md §2.10, `GET …/results/{key}/data`). */
export interface PredictionTable {
  sampleIds: string[];
  columns: { name: string; values: Float64Array }[];
  t2: Float64Array;
  q: Float64Array;
  outsideT2: boolean[];
  outsideQ: boolean[];
  outsideYRange: boolean[];
}

export function decodePredictionTable(bytes: Uint8Array): PredictionTable {
  const table = tableFromIPC(bytes);
  const floats = (name: string): Float64Array => {
    const values: unknown = table.getChild(name)?.toArray();
    if (!(values instanceof Float64Array)) throw new Error(`Arrow column ${name} is not float64`);
    return values;
  };
  const cells = (name: string): unknown[] => {
    const column = table.getChild(name);
    if (column === null) throw new Error(`Arrow column ${name} is missing`);
    return Array.from({ length: table.numRows }, (_, i) => column.get(i) as unknown);
  };
  const yFields = table.schema.fields
    .map((field) => field.name)
    .filter((name) => name.startsWith("y_pred_"));
  if (yFields.length === 0) throw new Error("Arrow table has no y_pred_ columns");
  return {
    sampleIds: cells("sample_id").map(String),
    columns: yFields.map((field) => ({
      name: field.slice("y_pred_".length),
      values: floats(field),
    })),
    t2: floats("t2"),
    q: floats("q"),
    outsideT2: cells("outside_t2").map(Boolean),
    outsideQ: cells("outside_q").map(Boolean),
    outsideYRange: cells("outside_y_range").map(Boolean),
  };
}
