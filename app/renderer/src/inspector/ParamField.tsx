// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/ParamField.tsx — one DATA_MODEL.md §5 parameter control:
// keeps invalid raw text in the field, formats numbers per UI_GUIDE §0 C3, shows per-field
// help, "Reset to default", and blocking errors vs non-blocking warnings from `validate`.
import type { TFunction } from "i18next";
import { HelpCircle, Plus, RotateCcw, Trash2 } from "lucide-react";
import { type RefObject, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { getEngineConnection, request, type Schemas } from "@/api/client";
import { errorText } from "@/api/errorText";
import { pollExport } from "@/api/exportPoll";
import { notifyDatasetsChanged, openChangeDataSource, useDatasetsVersion } from "@/data/importData";
import { SliderTrack } from "@/panel/CuratedControls";
import { useCanvasView } from "@/state/canvasView";
import { endBatch, setDataSource, startBatch, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import { CombinedGroupPicker } from "./CombinedGroupPicker";
import {
  formatNumber,
  formatRange,
  type Issue,
  type ParamSpec,
  type ParamValidationError,
  type ParamValues,
  sameValue,
  validateParam,
} from "./schema";

const INPUT =
  "bg-surface text-foreground h-8 w-full cursor-text rounded-md border px-2 text-sm " +
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2";

const ICON_BTN =
  "text-muted-foreground hover:text-foreground hover:bg-surface-2 inline-flex size-8 shrink-0 " +
  "cursor-default items-center justify-center rounded-md transition-colors duration-(--dur-1) " +
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2 " +
  "disabled:cursor-not-allowed disabled:opacity-40";

function humanize(paramId: string): string {
  const spaced = paramId.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** An enum value's text: `<label_key>.options.<value>` (DATA_MODEL.md §5.1), else the raw value. */
function optionText(param: ParamSpec, choice: unknown, t: TFunction): string {
  const raw = String(choice);
  return t(`${param.label_key}.options.${raw}`, { defaultValue: raw });
}

function formatDefault(param: ParamSpec, t: TFunction): string {
  if (param.type === "enum") return optionText(param, param.default, t);
  if (typeof param.default === "number") {
    return formatNumber(param.default, "unit" in param ? param.unit : null);
  }
  if (typeof param.default === "boolean") return String(param.default);
  if (typeof param.default === "string") return param.default === "" ? "—" : param.default;
  return JSON.stringify(param.default);
}

function parseNumeric(raw: string, integer: boolean): { ok: true; value: number } | { ok: false } {
  const trimmed = raw.trim().replace(/\u2212/g, "-");
  if (trimmed === "") return { ok: false };
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return { ok: false };
  if (integer && !Number.isInteger(n)) return { ok: false };
  return { ok: true, value: n };
}

type Dataset = Schemas["DatasetInfo"];

/** Blocks whose `group_column` takes several columns (DATA_MODEL.md §4.2); the others take one. */
const COMBINED_GROUP_BLOCKS = [
  "data.average",
  "split.by_group",
  "validate.group_kfold",
  "validate.monte_carlo",
  "explore.snr",
];
const takesCombinedGroups = (param: ParamSpec, values: ParamValues): boolean =>
  param.param_id === "group_column" &&
  values["group_by"] === "metadata" &&
  COMBINED_GROUP_BLOCKS.some((id) => param.label_key === `blocks.${id}.params.group_column`);

/**
 * The block a field edits: the selected one, else the block of the selected group that shows this
 * parameter in the group's panel. `null` when two of them hold the same value.
 */
function useEditedNode(paramId: string, value: string): string | null {
  const region = useCanvasView((s) => s.region);
  return usePipeline(({ nodes, groups }) => {
    const [selected, ...others] = nodes.filter((n) => n.selected === true);
    if (selected !== undefined) return others.length === 0 ? selected.id : null;
    const group = region?.kind === "group" && groups.find((g) => g.group_id === region.id);
    const shown = (group ? (group.promoted_params ?? []) : []).filter(
      (p) =>
        p.param === paramId &&
        nodes.find((n) => n.id === p.node_id)?.data.params?.[paramId] === value,
    );
    return shown.length === 1 ? (shown[0]?.node_id ?? null) : null;
  });
}

/**
 * Run `apply`, which gives one block another `dataset_id`, and let the block's output ports and wires
 * follow, in one undo entry. Without a `nodeId` (two promoted fields that show the same dataset) the
 * block is the one `apply` changed. A `dataset` that is not known has the one default output.
 */
function withPorts(
  apply: () => void,
  datasetId: string,
  dataset: Dataset | undefined,
  nodeId: string | null,
): void {
  const idIn = (id: string) =>
    usePipeline.getState().nodes.find((n) => n.id === id)?.data.params?.["dataset_id"];
  const before = usePipeline
    .getState()
    .nodes.filter((n) => n.data.blockId === "data.dataset")
    .map((n) => ({ id: n.id, datasetId: n.data.params?.["dataset_id"] }));
  startBatch();
  apply();
  const target = nodeId ?? before.find((n) => idIn(n.id) !== n.datasetId)?.id;
  if (target !== undefined) setDataSource(target, dataset ?? { dataset_id: datasetId });
  endBatch();
}

async function loadProjectDatasets(projectId: string): Promise<Dataset[]> {
  const c = await getEngineConnection();
  const data = await request(c, "get", "/api/v1/projects/{project_id}/datasets", {
    path: { project_id: projectId },
  });
  return data.datasets ?? [];
}

interface MergeDraft {
  paths: string[];
  columns: string[];
  sampleId: string;
  selected: string[];
}

function defaultMergeColumns(
  columns: readonly string[],
  sampleId: string,
  spectral: { from: string; to: string } | null,
): string[] {
  const spectralSet = new Set<string>();
  if (spectral !== null) {
    const lo = columns.indexOf(spectral.from);
    const hi = columns.indexOf(spectral.to);
    if (lo >= 0 && hi >= 0) {
      const [start, end] = lo <= hi ? [lo, hi] : [hi, lo];
      for (let i = start; i <= end; i++) {
        const col = columns[i];
        if (col !== undefined) spectralSet.add(col);
      }
    }
  }
  return columns.filter((col) => col !== sampleId && !spectralSet.has(col));
}

function DatasetIdSelect({
  id,
  value,
  onChange,
  hasError,
  inputRef,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  hasError: boolean;
  inputRef?: RefObject<HTMLSelectElement | null>;
}) {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const datasetsVersion = useDatasetsVersion((s) => s.version);
  const [busy, setBusy] = useState<"merge" | "export" | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [mergeDraft, setMergeDraft] = useState<MergeDraft | null>(null);
  const [datasetItems, setDatasetItems] = useState<{
    projectId: string;
    items: Dataset[];
  } | null>(null);
  const nodeId = useEditedNode("dataset_id", value);
  const items =
    datasetItems !== null && datasetItems.projectId === projectId ? datasetItems.items : [];

  useEffect(() => {
    if (projectId === undefined) return;
    let cancelled = false;
    void loadProjectDatasets(projectId)
      .then((datasets) => {
        if (!cancelled) {
          setDatasetItems({ projectId, items: datasets });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setMsg({
            kind: "error",
            text: errorText(error instanceof Error ? error : new Error(String(error)), t),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, datasetsVersion, t]);

  const known = items.some((d) => d.dataset_id === value);

  /** Put a dataset in the block; its output ports and wires change with it, in one undo entry. */
  const choose = (next: string, dataset: Dataset | undefined) => {
    withPorts(
      () => {
        onChange(next);
      },
      next,
      dataset,
      nodeId,
    );
  };

  const pickMergeFile = async () => {
    if (projectId === undefined || value === "" || window.vibechem === undefined) return;
    setBusy("merge");
    setMsg(null);
    try {
      const picked = await window.vibechem.pickDataFile(
        t("import.pick_merge_title"),
        t("import.pick_filter"),
        t("import.pick_all_files"),
      );
      if (picked === null) return;
      const paths = Array.isArray(picked) ? picked : [picked];
      if (paths.length === 0) return;
      const c = await getEngineConnection();
      const preview = await request(c, "post", "/api/v1/projects/{project_id}/imports", {
        path: { project_id: projectId },
        // A metadata table has a row per sample; numeric IDs must not pass for a spectral axis.
        body: { paths, format_hint: "auto", orientation: "rows" },
      });
      if (useProject.getState().project?.project_id !== projectId) return;
      const columns = preview.columns ?? [];
      const sampleId = preview.suggested_roles.sample_id ?? columns[0] ?? "";
      const selected = defaultMergeColumns(
        columns,
        sampleId,
        preview.suggested_roles.spectral_columns,
      );
      setMergeDraft({ paths, columns, sampleId, selected });
    } catch (e) {
      setMsg({
        kind: "error",
        text: errorText(e instanceof Error ? e : new Error(String(e)), t),
      });
    } finally {
      setBusy(null);
    }
  };

  const confirmMerge = async () => {
    if (projectId === undefined || value === "" || mergeDraft === null) return;
    const cols = mergeDraft.selected.filter((col) => col !== mergeDraft.sampleId);
    if (mergeDraft.sampleId === "" || cols.length === 0) {
      setMsg({ kind: "error", text: t("import.merge_no_columns") });
      return;
    }
    setBusy("merge");
    setMsg(null);
    try {
      const baseName = items.find((d) => d.dataset_id === value)?.name ?? value;
      const c = await getEngineConnection();
      const merged = await request(
        c,
        "post",
        "/api/v1/projects/{project_id}/datasets/{dataset_id}/metadata",
        {
          path: { project_id: projectId, dataset_id: value },
          body: {
            paths: mergeDraft.paths,
            format_hint: "auto",
            name: t("import.merged_name", { name: baseName }),
            options: { sample_id: mergeDraft.sampleId, metadata: cols },
          },
        },
      );
      if (useProject.getState().project?.project_id !== projectId) return;
      setDatasetItems((current) => ({
        projectId,
        items: [...(current?.projectId === projectId ? current.items : []), merged],
      }));
      notifyDatasetsChanged();
      choose(merged.dataset_id, merged);
      setMergeDraft(null);
      const report = merged.merge;
      const miss = report.unmatched_dataset.length + report.unmatched_table.length;
      setMsg({
        kind: "ok",
        text: miss > 0 ? t("import.merge_unmatched", { count: miss }) : t("import.merge_ok"),
      });
    } catch (e) {
      setMsg({
        kind: "error",
        text: errorText(e instanceof Error ? e : new Error(String(e)), t),
      });
    } finally {
      setBusy(null);
    }
  };

  const exportData = async () => {
    if (projectId === undefined || value === "" || window.vibechem === undefined) return;
    const base = items.find((d) => d.dataset_id === value)?.name ?? "dataset";
    setBusy("export");
    setMsg(null);
    try {
      const path = await window.vibechem.saveFile(t("import.export_title"), `${base}.csv`, "data");
      if (path === null) return;
      const format = path.toLowerCase().endsWith(".xlsx") ? "xlsx" : "csv";
      const c = await getEngineConnection();
      const job = await request(c, "post", "/api/v1/projects/{project_id}/exports", {
        path: { project_id: projectId },
        body: {
          kind: "data",
          format,
          output_path: path,
          options: { dataset_id: value, result_key: null },
        },
      });
      await pollExport(c, projectId, job);
      if (useProject.getState().project?.project_id !== projectId) return;
      setMsg({ kind: "ok", text: t("import.export_ok") });
    } catch (e) {
      setMsg({
        kind: "error",
        text: errorText(e instanceof Error ? e : new Error(String(e)), t),
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <select
        id={id}
        ref={inputRef}
        aria-invalid={hasError}
        disabled={busy !== null}
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          setMergeDraft(null);
          choose(
            next,
            items.find((d) => d.dataset_id === next),
          );
        }}
        className={cn(
          "bg-surface text-foreground focus-visible:outline-focus h-8 w-full cursor-default rounded-md border px-2 text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2",
          hasError && "border-state-error",
        )}
      >
        <option value="">{t("inspector.dataset_none")}</option>
        {!known && value !== "" && <option value={value}>{value}</option>}
        {items.map((d) => (
          <option key={d.dataset_id} value={d.dataset_id}>
            {d.name} ({d.n_samples} × {d.n_variables})
          </option>
        ))}
      </select>
      <div className="flex flex-wrap gap-1.5">
        {nodeId !== null && projectId !== undefined && (
          <Button
            disabled={busy !== null}
            onClick={() => {
              openChangeDataSource(nodeId);
            }}
            className="text-xs"
          >
            {t("inspector.change_source.open", { defaultValue: "Change data source…" })}
          </Button>
        )}
        <Button
          disabled={value === "" || busy !== null}
          onClick={() => void pickMergeFile()}
          className="text-xs"
        >
          {t("import.merge_metadata")}
        </Button>
        <Button
          disabled={value === "" || busy !== null}
          onClick={() => void exportData()}
          className="text-xs"
        >
          {t("import.export_data")}
        </Button>
      </div>
      {mergeDraft !== null && (
        <div className="bg-surface-2 flex flex-col gap-2 rounded-md border p-2 text-xs">
          <label className="flex flex-col gap-1 font-medium">
            {t("import.merge_sample_id")}
            <select
              className="bg-surface text-foreground h-7 rounded border px-1.5 text-xs"
              value={mergeDraft.sampleId}
              disabled={busy !== null}
              onChange={(event) => {
                const nextId = event.target.value;
                setMergeDraft((cur) =>
                  cur === null
                    ? null
                    : {
                        ...cur,
                        sampleId: nextId,
                        selected: cur.selected.filter((c) => c !== nextId),
                      },
                );
              }}
            >
              {mergeDraft.columns.map((col, idx) => (
                <option key={`${String(idx)}-${col}`} value={col}>
                  {col}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-0.5 font-medium">{t("import.merge_columns")}</legend>
            <div className="flex max-h-28 flex-col gap-1 overflow-y-auto">
              {mergeDraft.columns
                .filter((col) => col !== mergeDraft.sampleId)
                .map((col, idx) => {
                  const checked = mergeDraft.selected.includes(col);
                  return (
                    <label
                      key={`${String(idx)}-${col}`}
                      className="flex cursor-default items-center gap-1.5"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={busy !== null}
                        onChange={(event) => {
                          const on = event.target.checked;
                          setMergeDraft((cur) =>
                            cur === null
                              ? null
                              : {
                                  ...cur,
                                  selected: on
                                    ? [...cur.selected, col]
                                    : cur.selected.filter((c) => c !== col),
                                },
                          );
                        }}
                      />
                      <span className="truncate font-mono">{col}</span>
                    </label>
                  );
                })}
            </div>
          </fieldset>
          <div className="flex gap-1.5">
            <Button
              disabled={busy !== null}
              onClick={() => void confirmMerge()}
              className="text-xs"
            >
              {t("import.merge_confirm")}
            </Button>
            <Button
              disabled={busy !== null}
              onClick={() => {
                setMergeDraft(null);
              }}
              className="text-xs"
            >
              {t("import.merge_cancel")}
            </Button>
          </div>
        </div>
      )}
      {msg !== null && (
        <p
          role={msg.kind === "error" ? "alert" : "status"}
          className={cn(
            "text-xs tabular-nums",
            msg.kind === "error" ? "text-state-error" : "text-muted-foreground",
          )}
        >
          {msg.text}
        </p>
      )}
    </div>
  );
}

/** Ids of the datasets that feed a block, one per line (a string, so the store compares it). */
function upstreamDatasets(
  nodeId: string | null,
  { nodes, edges }: Pick<ReturnType<typeof usePipeline.getState>, "nodes" | "edges">,
): string {
  const seen = new Set(nodeId === null ? [] : [nodeId]);
  for (const id of seen) for (const e of edges) if (e.target === id) seen.add(e.source);
  return nodes
    .filter((n) => seen.has(n.id) && n.data.blockId === "data.dataset")
    .map((n) => String(n.data.params?.["dataset_id"] ?? ""))
    .join("\n");
}

/** `group_column` with the columns of the datasets upstream, or of the whole project without one. */
function GroupColumnField({
  id,
  value,
  hasError,
  onChange,
}: {
  id: string;
  value: string;
  hasError: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const version = useDatasetsVersion((s) => s.version);
  const nodeId = useEditedNode("group_column", value);
  const upstream = usePipeline((s) => upstreamDatasets(nodeId, s)).split("\n");
  const [loaded, setLoaded] = useState<{
    projectId: string;
    datasets: readonly Dataset[];
    error: Error | null;
  } | null>(null);
  useEffect(() => {
    if (projectId === undefined) return;
    let cancelled = false;
    loadProjectDatasets(projectId).then(
      (datasets) => {
        if (!cancelled) setLoaded({ projectId, datasets, error: null });
      },
      (e: unknown) => {
        const error = e instanceof Error ? e : new Error(String(e));
        if (!cancelled) setLoaded({ projectId, datasets: [], error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [projectId, version]);

  const current = loaded?.projectId === projectId ? loaded : null;
  const all = current?.datasets ?? [];
  const fed = all.filter((d) => upstream.includes(d.dataset_id));
  const datasets = fed.length > 0 ? fed : all;
  return (
    <>
      <CombinedGroupPicker
        id={id}
        value={value}
        availableColumns={datasets.flatMap((d) => [...d.factor_columns, ...d.metadata_columns])}
        hasReplicates={datasets.some((d) => d.has_groups)}
        hasError={hasError}
        onChange={onChange}
      />
      {current !== null && current.error !== null && (
        <p role="alert" className="text-state-error text-xs">
          {errorText(current.error, t)}
        </p>
      )}
    </>
  );
}

export interface ParamFieldProps {
  param: ParamSpec;
  value: unknown;
  allValues: ParamValues;
  engineErrors: readonly Issue[];
  engineWarnings: readonly Issue[];
  onChange: (value: unknown) => void;
  onReset: () => void;
  firstInputRef?: RefObject<HTMLElement | null>;
}

export function ParamField({
  param,
  value,
  allValues,
  engineErrors,
  engineWarnings,
  onChange,
  onReset,
  firstInputRef,
}: ParamFieldProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  const [helpOpen, setHelpOpen] = useState(false);

  // Local raw drafts keep invalid user input in the field without silently correcting it.
  const [numericDraft, setNumericDraft] = useState<string | null>(null);
  const [sliding, setSliding] = useState<number | null>(null);
  const [jsonDraft, setJsonDraft] = useState<string | null>(null);
  const [rangeDrafts, setRangeDrafts] = useState<Record<string, string>>({});

  const label = t(param.label_key, { defaultValue: humanize(param.param_id) });
  const tip = t(param.tooltip_key, { defaultValue: "" });
  const unit = "unit" in param ? (param.unit ?? null) : null;
  const rangeText = formatRange(param);
  const isDefault =
    numericDraft === null &&
    jsonDraft === null &&
    Object.keys(rangeDrafts).length === 0 &&
    sameValue(value, param.default);

  // Client-side validation catches malformed drafts immediately; engine `validate` issues join it.
  let localError: ParamValidationError | null;
  if (numericDraft !== null) {
    localError = { code: "BLOCK_PARAM_INVALID", paramId: param.param_id, reason: "type" };
  } else if (jsonDraft !== null) {
    localError = { code: "BLOCK_PARAM_INVALID", paramId: param.param_id, reason: "type" };
  } else if (Object.keys(rangeDrafts).length > 0) {
    localError = { code: "BLOCK_PARAM_INVALID", paramId: param.param_id, reason: "type" };
  } else {
    localError = validateParam(param, value, allValues);
  }

  const formatReason = (reason: string, constraint?: string): string =>
    t(`errors.block.param_invalid_reason.${reason}`, {
      constraint: constraint ?? "",
      defaultValue: t("errors.block.param_invalid", { reason }),
    });

  // Port messages name the port; an issue carries it beside its params (U06).
  const issueText = (issue: Issue): string =>
    t(issue.message_key, {
      port: issue.port_id,
      to_port: issue.port_id,
      ...issue.params,
      defaultValue: issue.code,
    });

  const errorMessages: string[] = [];
  const seenReasons = new Set<string>();
  for (const issue of engineErrors) {
    const reason = typeof issue.params["reason"] === "string" ? issue.params["reason"] : "";
    const constraint =
      typeof issue.params["constraint"] === "string" ? issue.params["constraint"] : undefined;
    if (reason !== "") seenReasons.add(reason);
    const text =
      issue.code === "BLOCK_PARAM_INVALID" && reason !== ""
        ? formatReason(reason, constraint)
        : issueText(issue);
    errorMessages.push(text);
  }
  if (localError !== null && !seenReasons.has(localError.reason)) {
    errorMessages.push(formatReason(localError.reason, localError.constraint));
  }

  const warningMessages = engineWarnings.map(issueText);
  const hasError = errorMessages.length > 0;

  const handleReset = () => {
    setNumericDraft(null);
    setJsonDraft(null);
    setRangeDrafts({});
    if (param.param_id === "dataset_id") withPorts(onReset, String(param.default), undefined, null);
    else onReset();
  };

  const renderControl = () => {
    switch (param.type) {
      case "int":
      case "float": {
        const display =
          numericDraft !== null
            ? numericDraft
            : typeof value === "number" && Number.isFinite(value)
              ? String(sliding ?? value)
              : "";
        return (
          <div className="flex items-center gap-1.5">
            <input
              id={fieldId}
              ref={firstInputRef as RefObject<HTMLInputElement | null> | undefined}
              type="text"
              inputMode={param.type === "int" ? "numeric" : "decimal"}
              aria-invalid={hasError}
              value={display}
              onChange={(event) => {
                const raw = event.target.value;
                const parsed = parseNumeric(raw, param.type === "int");
                if (parsed.ok) {
                  setNumericDraft(null);
                  onChange(parsed.value);
                } else {
                  setNumericDraft(raw);
                }
              }}
              className={cn(INPUT, "font-mono tabular-nums", hasError && "border-state-error")}
            />
            {unit !== null && (
              <span className="text-muted-foreground shrink-0 text-xs whitespace-nowrap tabular-nums">
                {"\u2009"}
                {unit}
              </span>
            )}
            {param.control === "slider" && (
              <SliderTrack
                aria-label={label}
                param={param}
                value={typeof value === "number" ? value : param.default}
                dragged={sliding}
                onDrag={(next) => {
                  setNumericDraft(null);
                  setSliding(next);
                }}
                onCommit={onChange}
              />
            )}
          </div>
        );
      }
      case "bool":
        return (
          <label className="inline-flex min-h-8 cursor-default items-center gap-2 select-none">
            <input
              id={fieldId}
              ref={firstInputRef as RefObject<HTMLInputElement | null> | undefined}
              type="checkbox"
              checked={value === true}
              aria-invalid={hasError}
              onChange={(event) => {
                onChange(event.target.checked);
              }}
              className="accent-primary focus-visible:outline-focus size-4 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2"
            />
            <span className="text-muted-foreground text-xs">
              {value === true ? t("inspector.bool_on") : t("inspector.bool_off")}
            </span>
          </label>
        );
      case "enum": {
        const idx = param.choices.findIndex(
          (c) => typeof c === typeof value && Object.is(c, value),
        );
        return (
          <select
            id={fieldId}
            ref={firstInputRef as RefObject<HTMLSelectElement | null> | undefined}
            aria-invalid={hasError}
            value={idx >= 0 ? String(idx) : ""}
            onChange={(event) => {
              const choice = param.choices[Number(event.target.value)];
              if (choice !== undefined) onChange(choice);
            }}
            className={cn(
              "bg-surface text-foreground focus-visible:outline-focus h-8 w-full cursor-default rounded-md border px-2 text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2",
              hasError && "border-state-error",
            )}
          >
            {param.choices.map((choice, i) => (
              <option key={String(choice)} value={String(i)}>
                {optionText(param, choice, t)}
              </option>
            ))}
          </select>
        );
      }
      case "string":
        if (param.param_id === "dataset_id") {
          return (
            <DatasetIdSelect
              id={fieldId}
              value={typeof value === "string" ? value : ""}
              onChange={(next) => {
                onChange(next);
              }}
              hasError={hasError}
              inputRef={firstInputRef as RefObject<HTMLSelectElement | null> | undefined}
            />
          );
        }
        if (takesCombinedGroups(param, allValues)) {
          return (
            <GroupColumnField
              id={fieldId}
              value={typeof value === "string" ? value : ""}
              hasError={hasError}
              onChange={onChange}
            />
          );
        }
        return (
          <input
            id={fieldId}
            ref={firstInputRef as RefObject<HTMLInputElement | null> | undefined}
            type="text"
            aria-invalid={hasError}
            value={typeof value === "string" ? value : ""}
            onChange={(event) => {
              onChange(event.target.value);
            }}
            className={cn(INPUT, hasError && "border-state-error")}
          />
        );
      case "wavelength_ranges": {
        const pairs = Array.isArray(value) ? (value as [number, number][]) : [];
        return (
          <div className="flex flex-col gap-1.5">
            {pairs.map((pair, index) => (
              <div key={index} className="flex items-center gap-1.5">
                {([0, 1] as const).map((slot) => {
                  const key = `${String(index)}:${String(slot)}`;
                  const raw = rangeDrafts[key];
                  const shown = raw ?? (typeof pair[slot] === "number" ? String(pair[slot]) : "");
                  return (
                    <input
                      key={slot}
                      id={index === 0 && slot === 0 ? fieldId : undefined}
                      ref={
                        index === 0 && slot === 0
                          ? (firstInputRef as RefObject<HTMLInputElement | null> | undefined)
                          : undefined
                      }
                      type="text"
                      inputMode="decimal"
                      aria-label={slot === 0 ? t("inspector.range_from") : t("inspector.range_to")}
                      aria-invalid={hasError}
                      value={shown}
                      onChange={(event) => {
                        const text = event.target.value;
                        const parsed = parseNumeric(text, false);
                        if (parsed.ok) {
                          setRangeDrafts((prev) =>
                            Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)),
                          );
                          const next = pairs.map((p, i) =>
                            i === index
                              ? ([
                                  slot === 0 ? parsed.value : p[0],
                                  slot === 1 ? parsed.value : p[1],
                                ] as [number, number])
                              : p,
                          );
                          onChange(next);
                        } else {
                          setRangeDrafts((prev) => ({ ...prev, [key]: text }));
                        }
                      }}
                      className={cn(
                        INPUT,
                        "font-mono tabular-nums",
                        hasError && "border-state-error",
                      )}
                    />
                  );
                })}
                <button
                  type="button"
                  disabled={pairs.length <= 1}
                  aria-label={t("inspector.range_remove")}
                  onClick={() => {
                    setRangeDrafts({});
                    onChange(pairs.filter((_, i) => i !== index));
                  }}
                  className={ICON_BTN}
                >
                  <Trash2 aria-hidden size={14} />
                </button>
              </div>
            ))}
            <Button
              onClick={() => {
                const last = pairs[pairs.length - 1] ?? [900, 1700];
                onChange([...pairs, [last[0], last[1]]]);
              }}
              className="self-start text-xs"
            >
              <Plus aria-hidden size={14} />
              {t("inspector.range_add")}
            </Button>
          </div>
        );
      }
      case "search_space":
      case "block_ref": {
        const display = jsonDraft ?? JSON.stringify(value, null, 2);
        return (
          <textarea
            id={fieldId}
            ref={firstInputRef as RefObject<HTMLTextAreaElement | null> | undefined}
            rows={4}
            aria-invalid={hasError}
            value={display}
            onChange={(event) => {
              const raw = event.target.value;
              try {
                const parsed: unknown = JSON.parse(raw);
                setJsonDraft(null);
                onChange(parsed);
              } catch {
                setJsonDraft(raw);
              }
            }}
            className={cn(
              "bg-surface text-foreground focus-visible:outline-focus w-full cursor-text rounded-md border p-2 font-mono text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2",
              hasError && "border-state-error",
            )}
          />
        );
      }
    }
  };

  return (
    <div className="flex flex-col gap-1" data-param-id={param.param_id}>
      <div className="flex items-center justify-between gap-1">
        <label htmlFor={fieldId} className="text-foreground truncate text-xs font-medium">
          {label}
        </label>
        <div className="flex items-center">
          <button
            type="button"
            aria-label={t("inspector.param_help", { name: label })}
            aria-expanded={helpOpen}
            onClick={() => {
              setHelpOpen((open) => !open);
            }}
            className={ICON_BTN}
          >
            <HelpCircle aria-hidden size={14} />
          </button>
          <button
            type="button"
            aria-label={t("inspector.reset_field", { name: label })}
            title={t("inspector.reset_default")}
            disabled={isDefault}
            onClick={handleReset}
            className={ICON_BTN}
          >
            <RotateCcw aria-hidden size={14} />
          </button>
        </div>
      </div>

      {renderControl()}

      {helpOpen && (
        <div className="bg-surface-2 text-muted-foreground rounded-sm border p-2 text-xs leading-relaxed">
          {tip !== "" && <p className="text-foreground mb-1">{tip}</p>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 tabular-nums">
            <dt className="font-medium">{t("inspector.help_default")}</dt>
            <dd className="font-mono">{formatDefault(param, t)}</dd>
            {rangeText !== null && (
              <>
                <dt className="font-medium">{t("inspector.help_range")}</dt>
                <dd className="font-mono">{rangeText}</dd>
              </>
            )}
            {unit !== null && (
              <>
                <dt className="font-medium">{t("inspector.help_unit")}</dt>
                <dd className="font-mono">{unit}</dd>
              </>
            )}
            {"odd_only" in param && param.odd_only === true && (
              <>
                <dt className="font-medium">{t("inspector.help_rule")}</dt>
                <dd>{t("errors.block.param_invalid_reason.not_odd")}</dd>
              </>
            )}
            {"constraint" in param && param.constraint != null && (
              <>
                <dt className="font-medium">{t("inspector.help_rule")}</dt>
                <dd className="font-mono">{param.constraint}</dd>
              </>
            )}
          </dl>
        </div>
      )}

      {errorMessages.map((msg, i) => (
        <p key={i} role="alert" className="text-state-error text-xs">
          {msg}
        </p>
      ))}
      {warningMessages.map((msg, i) => (
        <p key={i} role="status" className="text-state-warning text-xs">
          {msg}
        </p>
      ))}
    </div>
  );
}
