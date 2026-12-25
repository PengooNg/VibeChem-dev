// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pickers/pickerInput.ts — the data at a block's input, for the settings that
// are picked from it: its columns, the values in them, its spectral axis and average spectrum.
//
// It is the stored output of the block before. Until that has run, spectra are taken from the dataset
// they come from: the samples and columns are most often the same.
import { useQuery } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo } from "react";

import {
  decodeArrowTable,
  EngineRequestError,
  getEngineConnection,
  requestArrow,
} from "@/api/client";
import { resultColumns } from "@/drawer/compareModels";
import { type Dataset, useDatasets } from "@/drawer/useDatasets";
import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import type { SpectrumGuide } from "@/panel/spectraPath";
import { upstreamOf } from "@/panel/usePanelInput";
import { chainedEdges, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";

import { type ColumnKind, type InputColumn, type InputTable, REPLICATE } from "./settingKinds";

export interface PickerInput {
  /**
   * `none`: nothing is connected; `not_run`: the block before must run first; `failed`: the data
   * cannot be read here (too large), so the settings are typed.
   */
  status: "none" | "not_run" | "loading" | "failed" | "ready";
  /** The block to run first. */
  sourceId?: string;
  columns: readonly InputColumn[];
  /** The values, once they are read. */
  table: InputTable | null;
  /** The name of the class column in `table`. */
  classColumn?: string;
  /** The axis and the average spectrum. */
  spectrum: SpectrumGuide | null;
}

export const NO_INPUT: PickerInput = { status: "none", columns: [], table: null, spectrum: null };
export const PickerInputContext = createContext<PickerInput>(NO_INPUT);
export const usePickerInput = (): PickerInput => useContext(PickerInputContext);

/** Spectra averaged for the small picture. */
const AVERAGED = 200;

type Columns = Pick<
  Dataset,
  "y_columns" | "class_columns" | "factor_columns" | "metadata_columns" | "has_groups"
>;

/** What each named column of the datasets is; the first kind counts (a factor is metadata too). */
function kindsOf(datasets: readonly Columns[]): Map<string, ColumnKind> {
  const kinds = new Map<string, ColumnKind>([
    ["sample_id", "sample"],
    ["group_id", "group"],
  ]);
  const add = (names: readonly string[], kind: ColumnKind) => {
    for (const name of names) if (!kinds.has(name)) kinds.set(name, kind);
  };
  for (const d of datasets) {
    add(d.y_columns, "y");
    add(d.class_columns, "class");
    add(d.factor_columns, "factor");
    add(d.metadata_columns, "metadata");
  }
  return kinds;
}

/** The columns the datasets name, before any value is read. */
export function namedColumns(datasets: readonly Columns[], isPlot: boolean): InputColumn[] {
  const columns = [...kindsOf(datasets)].map(([name, kind]): InputColumn => ({
    name,
    kind,
    numeric: kind === "y" ? true : kind === "sample" || kind === "class" ? false : null,
  }));
  return withGroups(
    columns,
    isPlot,
    datasets.some((d) => d.has_groups),
  );
}

/** A plot reads the replicates as the column `group_id`; the other blocks as a stand-in name. */
function withGroups(columns: InputColumn[], isPlot: boolean, hasGroups: boolean): InputColumn[] {
  return columns.flatMap((c): InputColumn[] =>
    c.name !== "group_id" ? [c] : hasGroups ? [isPlot ? c : { ...c, name: REPLICATE }] : [],
  );
}

/** The columns of a table that was read, and its average spectrum if it holds spectra. */
export function readColumns(
  table: InputTable,
  datasets: readonly Columns[],
  axis: { min: number; max: number; unit: string } | null,
  isPlot: boolean,
): Pick<PickerInput, "columns" | "spectrum" | "classColumn"> {
  const kinds = kindsOf(datasets);
  const columns: InputColumn[] = [];
  const points: { at: number; cells: Float64Array }[] = [];
  for (const [name, cells] of Object.entries(table)) {
    if (name === "row_index") continue;
    // The engine names an axis point by its value, as a float (`"1100.0"`).
    const at = name.trim() === "" ? Number.NaN : Number(name);
    if (axis !== null && !kinds.has(name) && cells instanceof Float64Array && !Number.isNaN(at)) {
      points.push({ at, cells });
    } else {
      const numeric = cells instanceof Float64Array;
      columns.push({ name, kind: kinds.get(name) ?? "value", numeric });
    }
  }
  const signal = points.map(({ cells }) => {
    const step = Math.max(1, Math.ceil(cells.length / AVERAGED));
    let [sum, n] = [0, 0];
    for (let i = 0; i < cells.length; i += step) {
      const v = cells[i] ?? Number.NaN;
      if (Number.isFinite(v)) [sum, n] = [sum + v, n + 1];
    }
    return n === 0 ? null : sum / n;
  });
  const classColumn = columns.find((c) => c.kind === "class" || c.name === "class")?.name;
  return {
    columns: withGroups(columns, isPlot, table["group_id"] !== undefined),
    ...(classColumn === undefined ? {} : { classColumn }),
    spectrum:
      axis === null || points.length < 2
        ? null
        : { axis: points.map((p) => p.at), signal, unit: axis.unit },
  };
}

/** A model has no rows; what a plot draws of it is its table of spectra (DATA_MODEL.md §2.8). */
async function modelColumns(projectId: string, resultKey: string): Promise<InputTable> {
  const bytes = await requestArrow(
    await getEngineConnection(),
    "get",
    "/api/v1/projects/{project_id}/results/{result_key}/data",
    { path: { project_id: projectId, result_key: resultKey }, query: { table: "model_spectra" } },
  );
  return Object.fromEntries(decodeArrowTable(bytes).columns.map((c) => [c.name, c.values]));
}

/**
 * The input of block `nodeId`. Its values are read only if `wanted`: a large dataset takes a moment.
 */
export function useBlockInput(nodeId: string, wanted: boolean): PickerInput {
  const projectId = useProject((s) => s.project?.project_id);
  const nodes = usePipeline((s) => s.nodes);
  const wires = usePipeline((s) => s.edges);
  const execGroups = usePipeline((s) => s.execGroups);
  const { data: known } = useDatasets();

  const edges = useMemo(() => chainedEdges(wires, execGroups), [wires, execGroups]);
  const into = edges.filter((e) => e.target === nodeId);
  const wire = into.find((e) => e.targetHandle === "spectra") ?? into[0];
  const source = nodes.find((n) => n.id === wire?.source);
  const isPlot = nodes.find((n) => n.id === nodeId)?.data.blockId.startsWith("plot.") === true;

  const ids = JSON.stringify(
    upstreamOf(nodeId, edges).flatMap((id) => {
      const node = nodes.find((n) => n.id === id);
      return node?.data.blockId === "data.dataset"
        ? [String(node.data.params?.["dataset_id"] ?? "")]
        : [];
    }),
  );
  const datasets = useMemo(() => {
    const feeding = JSON.parse(ids) as string[];
    return (known ?? []).filter((d) => feeding.includes(d.dataset_id));
  }, [known, ids]);

  const outputs = useNodeOutputs(source?.id ?? "");
  const output =
    outputs.list.find((o) => o.port_id === wire?.sourceHandle) ??
    (wire?.sourceHandle == null ? outputs.list.find((o) => o.port_type === "Spectra") : undefined);
  const own =
    source?.data.blockId === "data.dataset"
      ? datasets.find((d) => d.dataset_id === source.data.params?.["dataset_id"])
      : undefined;
  const isSpectra = wire !== undefined && (wire.targetHandle ?? "spectra") === "spectra";
  const [first] = datasets;
  const fallback = own ?? (isSpectra ? first : undefined);
  const stored = own === undefined ? output : undefined;
  const key = stored?.result_key ?? fallback?.result_key;
  const isModel = stored?.port_type === "Model";

  const table = useQuery({
    // Shared with the Data tab and the charts, which read the same tables.
    queryKey: ["result-data", projectId, key, ...(isModel ? ["model_spectra"] : [])],
    enabled: wanted && projectId !== undefined && key !== undefined,
    staleTime: Infinity,
    retry: false,
    queryFn: async () =>
      (await (isModel ? modelColumns : resultColumns)(projectId ?? "", key ?? "")) as InputTable,
  });

  const summary = stored?.summary;
  const axis = summary !== undefined && "axis" in summary ? summary.axis : (fallback?.axis ?? null);
  const { data, error, refetch } = table;
  // The engine reads a dataset only after a run of its block; until then it does not know it.
  const unknown = error instanceof EngineRequestError && error.status === 404;
  const ran = useRun(
    (s) => s.nodes[source?.id ?? ""]?.state === "done" && s.hud.kind !== "running",
  );
  useEffect(() => {
    if (unknown && ran) void refetch();
  }, [unknown, ran, refetch]);
  const missing = error === null ? "loading" : unknown ? "not_run" : "failed";
  return useMemo((): PickerInput => {
    if (wire === undefined) return NO_INPUT;
    const ends: SpectrumGuide | null =
      axis === null ? null : { axis: [axis.min, axis.max], signal: [], unit: axis.unit };
    if (key === undefined) {
      // The samples behind an unrun model or result are those of the dataset, and so are their
      // columns; a table that a plot draws has columns of its own.
      const columns = isPlot || datasets.length === 0 ? [] : namedColumns(datasets, false);
      return { ...NO_INPUT, status: "not_run", sourceId: wire.source, columns };
    }
    if (data !== undefined) {
      const read = readColumns(data, datasets, axis, isPlot);
      return { status: "ready", table: data, ...read, spectrum: read.spectrum ?? ends };
    }
    const columns =
      summary !== undefined && "columns" in summary
        ? summary.columns.map((c): InputColumn => ({
            name: c.name,
            kind: kindsOf(datasets).get(c.name) ?? "value",
            numeric: c.dtype === "float64" || c.dtype === "int64",
          }))
        : namedColumns(datasets, isPlot);
    return { status: missing, sourceId: wire.source, columns, table: null, spectrum: ends };
  }, [wire, axis, key, data, datasets, isPlot, summary, missing]);
}
