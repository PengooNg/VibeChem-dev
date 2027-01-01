// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/ParamField.tsx — one DATA_MODEL.md §5 parameter control:
// keeps invalid raw text in the field and shows blocking errors and non-blocking warnings from
// `validate`. The row, numbers and on/off switches are those of the Block panel.
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { getEngineConnection, request, type Schemas } from "@/api/client";
import { errorText, fieldErrorText, fieldIssueText } from "@/api/errorText";
import { pollExport } from "@/api/exportPoll";
import { notifyDatasetsChanged, openChangeDataSource, useDatasetsVersion } from "@/data/importData";
import { FieldRow } from "@/panel/FieldRow";
import { NumberRow } from "@/panel/NumberControls";
import { optionText } from "@/panel/paramUi";
import { SettingPicker } from "@/panel/pickers/SettingPicker";
import { pickerOf } from "@/panel/pickers/settingKinds";
import { useUndoHold } from "@/panel/undoHold";
import { useCanvasView } from "@/state/canvasView";
import { endBatch, setDataSource, startBatch, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { Button } from "@/ui/Button";
import { Select } from "@/ui/Select";
import { Switch } from "@/ui/Switch";
import { cn } from "@/ui/utils";

import {
  type Issue,
  type ParamSpec,
  type ParamValidationError,
  type ParamValues,
  sameValue,
  validateParam,
} from "./schema";

const INPUT =
  "bg-surface text-foreground h-8 w-full cursor-text rounded-md border px-2 text-xs " +
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2";

type Dataset = Schemas["DatasetInfo"];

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
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  hasError: boolean;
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
      <Select
        id={id}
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
        wrapperClassName="w-full"
        className={cn("tabular-nums", hasError && "border-state-error")}
      >
        <option value="">{t("inspector.dataset_none")}</option>
        {!known && value !== "" && <option value={value}>{value}</option>}
        {items.map((d) => (
          <option key={d.dataset_id} value={d.dataset_id}>
            {d.name} ({d.n_samples} × {d.n_variables})
          </option>
        ))}
      </Select>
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
            <Select
              wrapperClassName="w-full"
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
            </Select>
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
                      className="flex cursor-pointer items-center gap-1.5"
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

/** The choices of a setting as a dropdown. */
export function ChoiceSelect({
  param,
  value,
  hasError,
  onChange,
  ...rest
}: {
  id?: string;
  "aria-labelledby"?: string;
  param: Extract<ParamSpec, { type: "enum" }>;
  value: unknown;
  hasError: boolean;
  onChange: (value: unknown) => void;
}) {
  const { t } = useTranslation();
  const index = param.choices.findIndex((c) => Object.is(c, value));
  return (
    <Select
      {...rest}
      aria-invalid={hasError}
      value={index >= 0 ? String(index) : ""}
      onChange={(event) => {
        const choice = param.choices[Number(event.target.value)];
        if (choice !== undefined) onChange(choice);
      }}
      wrapperClassName="max-w-full min-w-0"
      className={cn("w-auto tabular-nums", hasError && "border-state-error")}
    >
      {param.choices.map((choice, i) => (
        <option key={String(choice)} value={String(i)}>
          {optionText(param, choice, t)}
        </option>
      ))}
    </Select>
  );
}

export interface ParamFieldProps {
  /** The block the setting belongs to. */
  nodeId: string | null;
  param: ParamSpec;
  value: unknown;
  allValues: ParamValues;
  engineErrors: readonly Issue[];
  engineWarnings: readonly Issue[];
  onChange: (value: unknown) => void;
  onReset: () => void;
}

export function ParamField({
  nodeId,
  param,
  value,
  allValues,
  engineErrors,
  engineWarnings,
  onChange,
}: ParamFieldProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  const labelId = `${fieldId}-label`;
  const undo = useUndoHold(); // one undo step for a typed text, not one per letter

  // Local raw drafts keep invalid user input in the field without silently correcting it.
  const [jsonDraft, setJsonDraft] = useState<string | null>(null);

  const isDefault = jsonDraft === null && sameValue(value, param.default);

  // Client-side validation catches malformed drafts immediately; engine `validate` issues join it.
  let localError: ParamValidationError | null;
  if (jsonDraft !== null) {
    localError = { code: "BLOCK_PARAM_INVALID", paramId: param.param_id, reason: "type" };
  } else {
    localError = validateParam(param, value, allValues);
  }

  const text = (issue: Issue): string => fieldIssueText(issue, param, t);
  const errorMessages: string[] = [];
  const seenReasons = new Set<string>();
  for (const issue of engineErrors) {
    const reason = typeof issue.params["reason"] === "string" ? issue.params["reason"] : "";
    if (reason !== "") seenReasons.add(reason);
    errorMessages.push(text(issue));
  }
  if (localError !== null && !seenReasons.has(localError.reason)) {
    errorMessages.push(fieldErrorText(localError, param, t));
  }

  const warningMessages = engineWarnings.map(text);
  const hasError = errorMessages.length > 0;

  const renderControl = () => {
    if (pickerOf(param) !== null) {
      return (
        <SettingPicker
          id={fieldId}
          labelId={labelId}
          param={param}
          value={value}
          allValues={allValues}
          hasError={hasError}
          onCommit={onChange}
        />
      );
    }
    switch (param.type) {
      case "enum":
        return (
          <ChoiceSelect
            id={fieldId}
            param={param}
            value={value}
            hasError={hasError}
            onChange={onChange}
          />
        );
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
            />
          );
        }
        return (
          <input
            id={fieldId}
            type="text"
            aria-invalid={hasError}
            value={typeof value === "string" ? value : ""}
            onChange={(event) => {
              undo.begin();
              onChange(event.target.value);
            }}
            onBlur={undo.end}
            className={cn(INPUT, hasError && "border-state-error")}
          />
        );
      case "search_space":
      case "block_ref": {
        const display = jsonDraft ?? JSON.stringify(value, null, 2);
        return (
          <textarea
            id={fieldId}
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

  const row = { isDefault, errors: errorMessages, warnings: warningMessages };
  if ((param.type === "int" || param.type === "float") && pickerOf(param) === null) {
    return (
      <NumberRow
        {...row}
        nodeId={nodeId}
        param={param}
        value={value}
        allValues={allValues}
        onCommit={onChange}
      />
    );
  }
  if (param.type === "bool") {
    return (
      <FieldRow
        {...row}
        param={param}
        htmlFor={fieldId}
        aside={
          <Switch
            id={fieldId}
            checked={value === true}
            aria-invalid={hasError}
            onCheckedChange={onChange}
          />
        }
      />
    );
  }
  // A list of choices is as wide as its longest one, so it stands on the line of the name.
  const inline = param.type === "enum" && pickerOf(param) === null;
  return (
    <FieldRow
      {...row}
      param={param}
      labelId={labelId}
      htmlFor={fieldId}
      aside={inline ? renderControl() : undefined}
    >
      {inline ? undefined : renderControl()}
    </FieldRow>
  );
}
