// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/DataTab.tsx — every dataset of the project and every table or spectra the
// pipeline holds, one line each; also the content of the Data window.
import { useQueries, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronRight } from "lucide-react";
import { memo, useId, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { EngineRequestError, getEngineConnection, request, type Schemas } from "@/api/client";
import { errorText } from "@/api/errorText";
import { portLabel } from "@/canvas/connection";
import { notifyDatasetsChanged, useDatasetsVersion } from "@/data/importData";
import { repeatsInput } from "@/plots/selectedRows";
import { unitSymbol } from "@/plots/units";
import { useAppPrefs } from "@/settings/appSettings";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import { usePersistentViewState } from "@/state/viewState";
import { Button } from "@/ui/Button";
import { Select } from "@/ui/Select";
import { PopoutElementContext } from "@/viewers/ElementActions";
import { formatNumber } from "@/viewers/format";
import type { LoadedTable, ResultSource } from "@/viewers/payloads";
import { ResultViewer } from "@/viewers/ResultViewer";
import { tableQuery } from "@/viewers/useResultPayloads";

import { blockName, useBlockList } from "./nodes";
import { useDatasets } from "./useDatasets";
import { useRoomForPlots } from "./useRoomForPlots";

interface DataItem {
  id: string;
  origin: "dataset" | "output";
  name: string;
  rows: number;
  columns: number;
  /** The axis of spectra; a table has none. */
  axis?: Schemas["SummaryAxis"];
  source: ResultSource;
}

/** Search and sorting come with a list that is longer than a glance. */
const SEARCH_FROM = 3;
const SORT_LABEL = { name: "Name", type: "Type", size: "Size", missing: "Missing values" } as const;
type SortKey = keyof typeof SORT_LABEL;
const SORTS = Object.keys(SORT_LABEL) as SortKey[];
/** The ledger's stripe. Hover and the open line are on the button, which lies over it. */
const STRIPE = "even:bg-stripe";

type NamedPort = Parameters<typeof portLabel>[0];

/** The project's datasets, and the `Spectra` and `Table` outputs of blocks that have run. */
function useDataItems() {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id);
  const nodes = useBlockList();
  const runs = useRun((s) => s.nodes);
  const stored = nodes.filter(
    (n) => runs[n.id]?.stored === true && n.data.blockId !== "data.dataset",
  );

  const datasets = useDatasets();
  // Another screen that caches something else under this key must not take the drawer down.
  const known = Array.isArray(datasets.data) ? datasets.data : [];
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

  const items: DataItem[] = known.map((d) => ({
    id: d.dataset_id,
    origin: "dataset",
    name: d.name,
    rows: d.n_samples,
    columns: d.n_variables,
    axis: d.axis,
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
    const all = (outputs[i]?.data?.outputs ?? []).filter(
      ({ port_id: port }) => !repeatsInput(port, node.data.params),
    );
    const several = all.filter((o) => "shape" in o.summary).length > 1;
    for (const output of all) {
      const { port_id, port_type, result_key, summary } = output;
      if (!("shape" in summary)) continue;
      const name = blockName(node, t);
      items.push({
        id: `${node.id}:${port_id}`,
        origin: "output",
        name: several
          ? `${name}: ${portLabel(output as NamedPort, all as NamedPort[], t, node.data.blockId)}`
          : name,
        rows: summary.shape[0] ?? 0,
        columns: summary.shape[1] ?? 0,
        ...("axis" in summary ? { axis: summary.axis } : {}),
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

type DamagedDataset = Schemas["DamagedDataset"];

/** The datasets of the project whose files cannot be read (`useDatasets` holds the others). */
function useDamagedDatasets(): DamagedDataset[] {
  const projectId = useProject((s) => s.project?.project_id);
  const version = useDatasetsVersion((s) => s.version);
  const { data } = useQuery({
    queryKey: ["damaged-datasets", projectId, version],
    enabled: projectId !== undefined,
    queryFn: async () => {
      const list = await request(
        await getEngineConnection(),
        "get",
        "/api/v1/projects/{project_id}/datasets",
        { path: { project_id: projectId ?? "" } },
      );
      // An answer without the list comes from tests and older engines only.
      return (list as Partial<typeof list>).damaged ?? [];
    },
  });
  return data ?? [];
}

/** What happened to a dataset, what to do, and the button that takes it out of the project. */
function DamagedRow({ projectId, dataset }: { projectId: string; dataset: DamagedDataset }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<"shown" | "asked" | "deleting">("shown");
  const [error, setError] = useState<Error | null>(null);
  const { dataset_id: id, name } = dataset;

  const remove = async () => {
    setStep("deleting");
    setError(null);
    try {
      // Its blocks cannot run without the files, so they do not hold it back (`force`).
      await request(
        await getEngineConnection(),
        "delete",
        "/api/v1/projects/{project_id}/datasets/{dataset_id}",
        { path: { project_id: projectId, dataset_id: id }, query: { force: true } },
      );
    } catch (cause) {
      // Gone already, for example deleted in the Data window.
      if (!(cause instanceof EngineRequestError && cause.status === 404)) {
        setError(cause instanceof Error ? cause : new Error(String(cause)));
        setStep("shown");
        return;
      }
    }
    notifyDatasetsChanged();
  };

  return (
    <li className="flex flex-col items-start gap-2 text-xs">
      {/* The engine gives the ID when the name is lost too. */}
      <p className="text-state-error break-words">
        {name === id
          ? t("right_drawer.data.damaged_unnamed")
          : t("right_drawer.data.damaged", { name })}
      </p>
      {step === "shown" ? (
        <Button
          onClick={() => {
            setStep("asked");
          }}
        >
          {t("right_drawer.data.delete_dataset")}
        </Button>
      ) : (
        <>
          <p>{t("right_drawer.data.delete_note")}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              autoFocus
              disabled={step === "deleting"}
              onClick={() => {
                setStep("shown");
              }}
            >
              {t("tabs.confirm.cancel")}
            </Button>
            <Button
              disabled={step === "deleting"}
              onClick={() => {
                void remove();
              }}
              className="bg-state-error hover:bg-state-error dark:text-background border-transparent text-white hover:border-transparent hover:opacity-90"
            >
              {t("right_drawer.data.delete_dataset")}
            </Button>
          </div>
        </>
      )}
      {error !== null && (
        <p role="alert" className="text-state-error">
          {errorText(error, t)}
        </p>
      )}
    </li>
  );
}

export const DataTab = memo(function DataTab() {
  const { t } = useTranslation();
  const full = useRoomForPlots();
  const sortId = useId();
  const { projectId, items, loading, error } = useDataItems();
  const [view, setView] = usePersistentViewState(
    projectId === undefined ? undefined : `data:${projectId}`,
    {
      filter: "",
      sort: "name" as SortKey,
      descending: false,
      /** `undefined`: nothing chosen yet, so the only item is open. */
      choice: undefined as string | null | undefined,
    },
  );
  const { filter, sort, descending, choice } = view;
  const damaged = useDamagedDatasets();
  // Once the list is complete: the first of several must not open and shut by itself.
  const opened = choice === undefined && !loading && items.length === 1 ? items[0]?.id : choice;
  // A filter typed for a longer list must not stay when the list is gone (nothing left to show).
  useEffect(() => {
    if (loading || items.length > 0 || filter === "") return;
    const timer = window.setTimeout(() => {
      setView({ filter: "" });
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [items.length, filter, loading, setView]);
  const comma = useAppPrefs((s) => s.decimal_sign === "comma");
  const number = (value: number) => formatNumber(value, 4, comma);
  /** What is in it, in one line; the missing values once it was opened and has some. */
  const line = ({ rows, columns, axis }: DataItem, loaded: LoadedTable | undefined) => {
    const size = { n: number(rows), p: number(columns) };
    const parts = [
      t(axis ? "right_drawer.data.spectra_line" : "right_drawer.data.table_line", size),
    ];
    if (axis) {
      const range = { from: number(axis.min), to: number(axis.max) };
      const symbol = unitSymbol(axis.unit);
      parts.push(
        t("right_drawer.data.range_line", range) + (symbol === "" ? "" : `\u2009${symbol}`),
      );
    }
    if (loaded !== undefined && loaded.missing > 0) {
      // Only the first rows of a long table are read: the count is a lower bound.
      const more = (loaded.data.totalRows ?? 0) > loaded.data.rows.length;
      const key = more ? "right_drawer.data.missing_line_more" : "right_drawer.data.missing_line";
      parts.push(t(key, { n: number(loaded.missing) }));
    }
    return parts;
  };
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
    return (
      <li key={item.id} className={STRIPE}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            setView({ choice: open ? null : item.id });
          }}
          className={`hover:bg-hover focus-visible:outline-focus flex min-h-8 w-full cursor-pointer items-start gap-1.5 px-2 py-[5px] text-left text-xs focus-visible:outline-2 focus-visible:-outline-offset-2 ${
            open ? "bg-selected" : ""
          }`}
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
              {line(item, item.loaded).map((part) => (
                <span key={part}>{part}</span>
              ))}
            </span>
          </span>
        </button>
        {open && (
          // On the plain surface: the stripe stays behind the line, not behind its result.
          <div className="bg-surface px-1 pt-1 pb-3">
            <ResultViewer key={item.source.resultKey} source={item.source} full={full} />
          </div>
        )}
      </li>
    );
  };

  const sections = [
    { origin: "dataset", title: t("right_drawer.data.datasets", { defaultValue: "Datasets" }) },
    {
      origin: "output",
      title: t("right_drawer.data.outputs", { defaultValue: "Outputs" }),
    },
  ] as const;

  return (
    <PopoutElementContext value={{ kind: "data" }}>
      <div className="flex min-w-0 flex-col gap-3">
        {(items.length >= SEARCH_FROM || filter.trim() !== "") && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={filter}
              onChange={(event) => {
                setView({ filter: event.target.value });
              }}
              aria-label={t("right_drawer.data.filter", { defaultValue: "Filter data" })}
              placeholder={t("right_drawer.data.filter", { defaultValue: "Filter data" })}
              className="bg-surface text-foreground border-border focus-visible:outline-focus h-8 min-w-24 flex-1 rounded-md border px-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
            />
            <div className="flex items-center gap-1">
              <label htmlFor={sortId} className="text-muted-foreground text-xs">
                {t("right_drawer.data.sort_by", { defaultValue: "Sort by" })}
              </label>
              <Select
                id={sortId}
                value={sort}
                onChange={(event) => {
                  setView({ sort: event.target.value as SortKey });
                }}
              >
                {SORTS.map((key) => (
                  <option key={key} value={key}>
                    {t(`right_drawer.data.sort.${key}`, { defaultValue: SORT_LABEL[key] })}
                  </option>
                ))}
              </Select>
              <button
                type="button"
                aria-pressed={descending}
                aria-label={t("right_drawer.data.descending", { defaultValue: "Descending order" })}
                title={t("right_drawer.data.descending", { defaultValue: "Descending order" })}
                onClick={() => {
                  setView((prev) => ({ descending: !prev.descending }));
                }}
                className="text-muted-foreground hover:text-foreground hover:bg-hover focus-visible:outline-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                {descending ? (
                  <ArrowDown aria-hidden size={16} />
                ) : (
                  <ArrowUp aria-hidden size={16} />
                )}
              </button>
            </div>
          </div>
        )}
        {error !== null && (
          <p role="alert" className="text-state-error text-xs">
            {errorText(error, t)}
          </p>
        )}
        {damaged.length > 0 && (
          <ul className="flex flex-col gap-4">
            {damaged.map((dataset) => (
              <DamagedRow key={dataset.dataset_id} projectId={projectId} dataset={dataset} />
            ))}
          </ul>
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
        {shown.length === 0 && error === null && (items.length > 0 || damaged.length === 0) && (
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
    </PopoutElementContext>
  );
});
