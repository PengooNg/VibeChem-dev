// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/DataTab.tsx — every dataset of the project and every table or spectra the
// pipeline holds, like the variable list of Spyder or RStudio; also the content of the Data window.
import { useQueries, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { getEngineConnection, request, type Schemas } from "@/api/client";
import { errorText } from "@/api/errorText";
import { useDatasetsVersion } from "@/data/importData";
import { unitSymbol } from "@/plots/units";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import { formatNumber } from "@/viewers/format";
import type { LoadedTable, ResultSource } from "@/viewers/payloads";
import { ResultViewer } from "@/viewers/ResultViewer";
import { tableQuery } from "@/viewers/useResultPayloads";

import { blockName } from "./nodes";

interface DataItem {
  id: string;
  origin: "dataset" | "output";
  name: string;
  rows: number;
  columns: number;
  /** The axis range with its unit; empty for a table. */
  range: string;
  source: ResultSource;
}

const SORT_LABEL = { name: "Name", type: "Type", size: "Size", missing: "Missing values" } as const;
type SortKey = keyof typeof SORT_LABEL;
const SORTS = Object.keys(SORT_LABEL) as SortKey[];

function axisRange({ min, max, unit }: Schemas["SummaryAxis"]): string {
  const ends = `${formatNumber(min, 4)} – ${formatNumber(max, 4)}`;
  const symbol = unitSymbol(unit);
  return symbol === "" ? ends : `${ends}\u2009${symbol}`;
}

/** The project's datasets, and the `Spectra` and `Table` outputs of blocks that have run. */
function useDataItems() {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id);
  const nodes = usePipeline((s) => s.nodes);
  const runs = useRun((s) => s.nodes);
  const version = useDatasetsVersion((s) => s.version);
  const stored = nodes.filter((n) => runs[n.id]?.stored === true);

  // The same request and cache as the start screen's list.
  const datasets = useQuery({
    queryKey: ["datasets", projectId, version],
    enabled: projectId !== undefined,
    queryFn: async () => {
      const list = await request(
        await getEngineConnection(),
        "get",
        "/api/v1/projects/{project_id}/datasets",
        { path: { project_id: projectId ?? "" } },
      );
      return list.datasets ?? [];
    },
  });
  // The same requests and cache as `useNodeOutputs`, for all blocks at once.
  const outputs = useQueries({
    queries: stored.map((node) => ({
      queryKey: ["outputs", projectId, pipelineId, node.id],
      enabled: projectId !== undefined && pipelineId !== undefined,
      queryFn: async () =>
        request(
          await getEngineConnection(),
          "get",
          "/api/v1/projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/outputs",
          {
            path: {
              project_id: projectId ?? "",
              pipeline_id: pipelineId ?? "",
              node_id: node.id,
            },
          },
        ),
    })),
  });

  const items: DataItem[] = (datasets.data ?? []).map((d) => ({
    id: d.dataset_id,
    origin: "dataset",
    name: d.name,
    rows: d.n_samples,
    columns: d.n_variables,
    range: axisRange(d.axis),
    source: {
      resultKey: d.result_key,
      portType: "Spectra",
      summary: {
        axis: d.axis,
        signal_unit: d.signal_unit,
        shape: [d.n_samples, d.n_variables],
      },
    },
  }));
  stored.forEach((node, i) => {
    const all = outputs[i]?.data?.outputs ?? [];
    const several = all.filter((o) => "shape" in o.summary).length > 1;
    for (const { port_id, port_type, result_key, summary } of all) {
      if (!("shape" in summary)) continue;
      const name = blockName(node, t);
      items.push({
        id: `${node.id}:${port_id}`,
        origin: "output",
        name: several ? `${name} · ${port_id}` : name,
        rows: summary.shape[0] ?? 0,
        columns: summary.shape[1] ?? 0,
        range: "axis" in summary ? axisRange(summary.axis) : "",
        source: { resultKey: result_key, portType: port_type, summary },
      });
    }
  });

  return {
    projectId,
    items,
    loading: datasets.isLoading || outputs.some((q) => q.isLoading),
    error: datasets.error ?? outputs.find((q) => q.error !== null)?.error ?? null,
  };
}

/** Missing values among the rows read; unknown until the item was opened once. */
function missingText(loaded: LoadedTable | undefined): string {
  if (loaded === undefined) return "–";
  const partial = (loaded.data.totalRows ?? 0) > loaded.data.rows.length;
  // Only the first rows of a long table are read: the count is a lower bound.
  return partial ? `≥ ${formatNumber(loaded.missing)}` : formatNumber(loaded.missing);
}

export function DataTab() {
  const { t } = useTranslation();
  const sortId = useId();
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<SortKey>("name");
  const [descending, setDescending] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);
  const { projectId, items, loading, error } = useDataItems();
  // Reads what opening an item has fetched; asks the engine for nothing itself. Two outputs can
  // hold the same result, and a query may be listed once only.
  const keys = [...new Map(items.map((item) => [item.source.resultKey, item.source])).values()];
  const tables = useQueries({
    queries: keys.map((source) => ({ ...tableQuery(projectId, source), enabled: false })),
  });
  const loadedOf = (resultKey: string) =>
    tables[keys.findIndex((source) => source.resultKey === resultKey)]?.data;

  if (projectId === undefined) {
    return (
      <p className="text-muted-foreground text-xs">
        {t("right_drawer.data.no_project", { defaultValue: "Open a project to see its data." })}
      </p>
    );
  }

  const typeName = (type: string) =>
    type === "Spectra"
      ? t("right_drawer.data.type_spectra", { defaultValue: "Spectra" })
      : type === "Table"
        ? t("right_drawer.data.type_table", { defaultValue: "Table" })
        : type;
  const listed = items.map((item) => ({
    ...item,
    type: typeName(item.source.portType),
    loaded: loadedOf(item.source.resultKey),
  }));
  type Listed = (typeof listed)[number];

  const words = filter.trim().toLowerCase();
  const byName = (a: Listed, b: Listed) =>
    a.name.localeCompare(b.name, undefined, { numeric: true });
  const order: Record<SortKey, (a: Listed, b: Listed) => number> = {
    name: byName,
    type: (a, b) => a.type.localeCompare(b.type),
    size: (a, b) => a.rows * a.columns - b.rows * b.columns,
    missing: (a, b) => (a.loaded?.missing ?? -1) - (b.loaded?.missing ?? -1),
  };
  const shown = listed
    .filter((item) => `${item.name} ${item.type}`.toLowerCase().includes(words))
    .sort((a, b) => (descending ? -1 : 1) * order[sort](a, b) || byName(a, b));

  const row = (item: Listed) => {
    const open = opened === item.id;
    const facts = [
      { label: t("right_drawer.data.type", { defaultValue: "Type" }), value: item.type },
      {
        label: t("right_drawer.data.size", { defaultValue: "Size" }),
        value: `${formatNumber(item.rows)} × ${formatNumber(item.columns)}`,
      },
      ...(item.range === ""
        ? []
        : [
            {
              label: t("right_drawer.data.range", { defaultValue: "Range" }),
              value: item.range,
            },
          ]),
      {
        label: t("right_drawer.data.missing", { defaultValue: "Missing" }),
        value: missingText(item.loaded),
        hint:
          item.loaded === undefined
            ? t("right_drawer.data.missing_unknown", {
                defaultValue: "Open this item to count its missing values.",
              })
            : undefined,
      },
    ];
    return (
      <li key={item.id} className="border-b last:border-b-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpened(open ? null : item.id);
          }}
          className="hover:bg-surface-2 focus-visible:outline-focus flex min-h-8 w-full cursor-pointer items-start gap-1.5 rounded-md px-1 py-1.5 text-left text-xs focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
          <ChevronRight
            aria-hidden
            size={14}
            className={`text-muted-foreground mt-px shrink-0 ${open ? "rotate-90" : ""}`}
          />
          <span className="min-w-0 flex-1">
            <span title={item.name} className="text-foreground block truncate font-medium">
              {item.name}
            </span>
            <span className="text-muted-foreground flex flex-wrap gap-x-3 tabular-nums">
              {facts.map(({ label, value, hint }) => (
                <span key={label} title={hint}>
                  {label} <span className="text-foreground">{value}</span>
                </span>
              ))}
            </span>
          </span>
        </button>
        {open && (
          <div className="px-1 pt-1 pb-3">
            <ResultViewer key={item.source.resultKey} source={item.source} />
          </div>
        )}
      </li>
    );
  };

  const sections = [
    { origin: "dataset", title: t("right_drawer.data.datasets", { defaultValue: "Datasets" }) },
    {
      origin: "output",
      title: t("right_drawer.data.outputs", { defaultValue: "Pipeline outputs" }),
    },
  ] as const;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
          }}
          aria-label={t("right_drawer.data.filter", { defaultValue: "Filter data" })}
          placeholder={t("right_drawer.data.filter", { defaultValue: "Filter data" })}
          className="bg-surface-2 text-foreground focus-visible:outline-focus h-8 min-w-24 flex-1 rounded-md border px-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
        />
        <div className="flex items-center gap-1">
          <label htmlFor={sortId} className="text-muted-foreground text-xs">
            {t("right_drawer.data.sort_by", { defaultValue: "Sort by" })}
          </label>
          <select
            id={sortId}
            value={sort}
            onChange={(event) => {
              setSort(event.target.value as SortKey);
            }}
            className="bg-surface-2 text-foreground focus-visible:outline-focus h-8 cursor-pointer rounded-md border px-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {SORTS.map((key) => (
              <option key={key} value={key}>
                {t(`right_drawer.data.sort.${key}`, { defaultValue: SORT_LABEL[key] })}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-pressed={descending}
            aria-label={t("right_drawer.data.descending", { defaultValue: "Descending order" })}
            title={t("right_drawer.data.descending", { defaultValue: "Descending order" })}
            onClick={() => {
              setDescending((d) => !d);
            }}
            className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {descending ? <ArrowDown aria-hidden size={16} /> : <ArrowUp aria-hidden size={16} />}
          </button>
        </div>
      </div>
      {error !== null && (
        <p role="alert" className="text-state-error text-xs">
          {errorText(error, t)}
        </p>
      )}
      {sections.map(({ origin, title }) => {
        const part = shown.filter((item) => item.origin === origin);
        return part.length === 0 ? null : (
          <section key={origin} aria-label={title}>
            <h3 className="text-muted-foreground mb-1 text-xs font-semibold">{title}</h3>
            <ul>{part.map(row)}</ul>
          </section>
        );
      })}
      {shown.length === 0 && error === null && (
        <p className="text-muted-foreground text-xs">
          {loading
            ? t("right_drawer.data.loading", { defaultValue: "Loading data…" })
            : items.length > 0
              ? t("right_drawer.data.no_match", { defaultValue: "No data matches the filter." })
              : t("right_drawer.data.empty", {
                  defaultValue: "No data yet. Import a dataset or run the pipeline.",
                })}
        </p>
      )}
    </div>
  );
}
