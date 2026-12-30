// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/predict/PredictPanel.tsx — Predict mode screen (PRD F-71; TASKS.md T6.13b):
// pick a saved `.vcm` model package and a project dataset (or import a new CSV via the existing
// ImportPanel), run prediction, inspect applicability flags (never colour alone, UI_GUIDE §0 C6)
// and export predictions to CSV. Docked on the right beside the canvas, never modal (C11).
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, Download, FileUp, FolderOpen, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { getEngineConnection, request } from "@/api/client";
import { errorText } from "@/api/errorText";
import { importErrorText, importFile } from "@/data/importData";
import { formatValue } from "@/plots/units";
import { useProject } from "@/state/project";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import {
  closePredict,
  downloadPredictionsCsv,
  fileBasename,
  pickModelPackage,
  runPrediction,
  setPredictDatasetId,
  setPredictModelPath,
  setPredictOutcome,
  usePredict,
} from "./predictData";

const FIELD =
  "bg-surface text-foreground focus-visible:outline-focus h-8 w-full min-w-0 cursor-pointer rounded-md border px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2";

const formatNum = (value: number | undefined, sigFigs: number): string => {
  if (value === undefined || !Number.isFinite(value)) return "—";
  return formatValue(value, sigFigs).replaceAll("-", "−");
};

export function PredictPanel({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const titleId = useId();
  const datasetSelectId = useId();
  const modelPath = usePredict((s) => s.modelPath);
  const datasetId = usePredict((s) => s.datasetId);
  const outcome = usePredict((s) => s.outcome);
  const [flaggedOnly, setFlaggedOnly] = useState(false);

  const datasets = useQuery({
    queryKey: ["datasets", projectId],
    queryFn: async () =>
      request(await getEngineConnection(), "get", "/api/v1/projects/{project_id}/datasets", {
        path: { project_id: projectId },
      }),
  });

  // The newest first: the spectra to predict were most likely imported last.
  const datasetList = (datasets.data?.datasets ?? []).toSorted((a, b) =>
    b.created_at.localeCompare(a.created_at),
  );
  const selectedDatasetId =
    datasetId !== null && datasetList.some((d) => d.dataset_id === datasetId)
      ? datasetId
      : (datasetList[0]?.dataset_id ?? "");

  const pickModel = useMutation({
    mutationFn: () =>
      pickModelPackage(t("predict.pick_model_title"), t("predict.pick_model_filter")),
    onSuccess: (chosen) => {
      if (chosen !== null) {
        predict.reset();
        setPredictModelPath(chosen);
      }
    },
  });

  const importCsv = useMutation({
    mutationFn: () =>
      importFile(
        projectId,
        t("import.pick_title"),
        t("import.pick_filter"),
        "predict",
        t("import.pick_all_files"),
      ),
  });

  const predict = useMutation({
    mutationFn: () => {
      if (modelPath === null || selectedDatasetId === "") {
        return Promise.reject(
          new Error(t("predict.not_chosen", { defaultValue: "Model or dataset not chosen" })),
        );
      }
      return runPrediction(projectId, modelPath, selectedDatasetId);
    },
    onSuccess: (next) => {
      if (useProject.getState().project?.project_id !== projectId) return;
      setFlaggedOnly(false);
      setPredictOutcome(next);
    },
  });

  const actionError =
    predict.error !== null
      ? errorText(predict.error, t)
      : importCsv.error !== null
        ? importErrorText(importCsv.error, t)
        : pickModel.error !== null
          ? errorText(pickModel.error, t)
          : datasets.error !== null
            ? errorText(datasets.error, t)
            : null;

  const table = outcome?.table ?? null;
  const appSummary = outcome?.result.applicability ?? null;
  const warnings = (outcome?.result.warnings ?? []).flatMap(({ code, params }) => {
    if (code === "PIPELINE_BLOCK_VERSION_CHANGED") {
      const block = t(`blocks.${String(params["block_id"])}.title`);
      return [t("predict.block_changed", { block })];
    }
    if (code === "MODEL_SIGNAL_UNIT_MISMATCH") return [t("predict.unit_unknown")];
    console.warn("[predict] warning without a text", code, params);
    return [];
  });
  /** What to doubt in a row, in words; the statistics stand beside it. */
  const rowFlags =
    table === null
      ? []
      : table.sampleIds.map((_, i) => [
          ...(table.outsideT2[i] === true
            ? [t("predict.flag_t2", { defaultValue: "Outside T²" })]
            : []),
          ...(table.outsideQ[i] === true
            ? [t("predict.flag_q", { defaultValue: "Outside Q" })]
            : []),
          ...(table.outsideYRange[i] === true ? [t("predict.flag_y_range")] : []),
        ]);
  const flaggedCount = rowFlags.filter((flags) => flags.length > 0).length;
  const count = (of: readonly boolean[]) => of.filter(Boolean).length;
  const unlike =
    table === null
      ? 0
      : count(
          table.sampleIds.map((_, i) => table.outsideT2[i] === true || table.outsideQ[i] === true),
        );
  const beyondY = table === null ? 0 : count(table.outsideYRange);
  const visibleRows =
    table === null
      ? []
      : table.sampleIds
          .map((_, i) => i)
          .filter((i) => !flaggedOnly || (rowFlags[i]?.length ?? 0) > 0);

  return (
    <aside
      aria-labelledby={titleId}
      className="bg-surface z-(--z-panel) flex h-full w-[28rem] max-w-[45vw] shrink-0 flex-col border-l"
    >
      <div className="flex h-10 shrink-0 items-center justify-between border-b px-3">
        <h2 id={titleId} className="text-sm font-semibold">
          {t("predict.title")}
        </h2>
        <button
          type="button"
          aria-label={t("predict.close")}
          title={t("predict.close")}
          onClick={closePredict}
          className="text-muted-foreground hover:text-foreground hover:bg-hover focus-visible:outline-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <X aria-hidden size={16} />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
        <section
          aria-label={t("predict.setup_label")}
          className="flex shrink-0 flex-col gap-3 border-b pb-3"
        >
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium">{t("predict.model_label")}</span>
            <div className="flex items-center gap-2">
              <Button
                disabled={pickModel.isPending}
                onClick={() => {
                  pickModel.mutate();
                }}
              >
                <FolderOpen aria-hidden size={14} />
                <span>{t("predict.choose_model")}</span>
              </Button>
              <span className="min-w-0 flex-1 truncate text-xs" title={modelPath ?? undefined}>
                {modelPath === null ? null : fileBasename(modelPath)}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={datasetSelectId} className="text-xs font-medium">
              {t("predict.dataset_label")}
            </label>
            <div className="flex items-center gap-2">
              <select
                id={datasetSelectId}
                className={`${FIELD} flex-1`}
                value={selectedDatasetId}
                disabled={datasets.isLoading || datasetList.length === 0}
                onChange={(event) => {
                  predict.reset();
                  setPredictDatasetId(event.target.value);
                }}
              >
                {datasetList.length === 0 ? (
                  <option value="">
                    {datasets.isLoading ? t("predict.datasets_loading") : t("predict.no_datasets")}
                  </option>
                ) : (
                  datasetList.map((ds) => (
                    <option key={ds.dataset_id} value={ds.dataset_id}>
                      {t("predict.dataset_option", {
                        name: ds.name,
                        count: ds.n_samples,
                      })}
                    </option>
                  ))
                )}
              </select>
              <Button
                disabled={importCsv.isPending}
                onClick={() => {
                  importCsv.mutate();
                }}
              >
                <FileUp aria-hidden size={14} />
                <span>{t("predict.import_csv")}</span>
              </Button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <Button
              variant="primary"
              disabled={modelPath === null || selectedDatasetId === "" || predict.isPending}
              onClick={() => {
                predict.mutate();
              }}
            >
              {predict.isPending ? t("predict.running") : t("predict.run")}
            </Button>
          </div>

          {actionError !== null && (
            <p role="alert" className="text-state-error text-xs">
              {actionError}
            </p>
          )}
        </section>

        {outcome !== null && table !== null && appSummary !== null ? (
          <section
            aria-label={t("predict.results_label")}
            className="flex min-h-80 flex-1 flex-col gap-3"
          >
            <div className="flex shrink-0 flex-col gap-1.5">
              <p className="text-muted-foreground text-xs tabular-nums">
                {t("predict.model_meta", {
                  defaultValue: "{{name}} · v{{version}} · {{date}}",
                  name: outcome.result.model.name,
                  version: outcome.result.model.vibechem_version,
                  date: outcome.result.model.trained_at.slice(0, 10),
                })}
              </p>
              <div role="status" className="flex flex-col gap-1 text-xs tabular-nums">
                <p className="flex items-start gap-1.5 text-sm font-medium">
                  {unlike === 0 ? (
                    <Check aria-hidden size={14} className="text-state-done mt-0.5 shrink-0" />
                  ) : (
                    <AlertTriangle
                      aria-hidden
                      size={14}
                      className="text-state-warning mt-0.5 shrink-0"
                    />
                  )}
                  <span>
                    {unlike === 0
                      ? t("predict.all_alike", { count: appSummary.n_samples })
                      : t("predict.unlike", { count: unlike, total: appSummary.n_samples })}
                  </span>
                </p>
                {flaggedCount > 0 && (
                  <p className="text-muted-foreground">
                    {t("predict.flagged_counts", {
                      defaultValue: "Outside T²: {{t2, number}} · Outside Q: {{q, number}}",
                      t2: appSummary.n_outside_t2,
                      q: appSummary.n_outside_q,
                    })}
                  </p>
                )}
                {[
                  ...(beyondY > 0 ? [t("predict.beyond_y", { count: beyondY })] : []),
                  ...warnings,
                ].map((text) => (
                  <p key={text} className="flex items-start gap-1.5">
                    <AlertTriangle
                      aria-hidden
                      size={14}
                      className="text-state-warning mt-0.5 shrink-0"
                    />
                    <span>{text}</span>
                  </p>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {flaggedCount > 0 && flaggedCount < table.sampleIds.length ? (
                  <Button
                    aria-pressed={flaggedOnly}
                    onClick={() => {
                      setFlaggedOnly((only) => !only);
                    }}
                    className={flaggedOnly ? "border-primary hover:border-primary bg-selected" : ""}
                  >
                    {t("predict.flagged_only")}
                  </Button>
                ) : (
                  <span />
                )}
                <Button
                  onClick={() => {
                    downloadPredictionsCsv(table, outcome.result.model.name);
                  }}
                >
                  <Download aria-hidden size={14} />
                  <span>{t("predict.export_csv")}</span>
                </Button>
              </div>
            </div>

            <div className="min-h-44 flex-1 overflow-auto rounded-md border">
              <table
                aria-label={t("predict.table_label")}
                className="w-full border-collapse text-left text-xs"
              >
                <thead className="bg-surface-2 sticky top-0 border-b">
                  <tr>
                    <th scope="col" className="px-2 py-1.5 font-semibold">
                      {t("predict.col_sample")}
                    </th>
                    {table.columns.map((col) => (
                      <th
                        key={col.name}
                        scope="col"
                        className="px-2 py-1.5 text-right font-semibold"
                      >
                        {col.name}
                      </th>
                    ))}
                    <th
                      scope="col"
                      title={t("predict.t2_tip")}
                      className="px-2 py-1.5 text-right font-semibold"
                    >
                      {t("predict.col_t2")}
                    </th>
                    <th
                      scope="col"
                      title={t("predict.q_tip")}
                      className="px-2 py-1.5 text-right font-semibold"
                    >
                      {t("predict.col_q")}
                    </th>
                    {flaggedCount > 0 && (
                      <th scope="col" className="px-2 py-1.5 font-semibold">
                        {t("predict.col_status")}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((rowIndex) => {
                    const flags = rowFlags[rowIndex] ?? [];
                    const isFlagged = flags.length > 0;
                    const sampleId = table.sampleIds[rowIndex] ?? "";
                    return (
                      <tr
                        key={`${sampleId}:${String(rowIndex)}`}
                        className={`border-b last:border-b-0 ${isFlagged ? "bg-surface-2" : ""}`}
                      >
                        <td className="max-w-36 truncate px-2 py-1.5 font-mono" title={sampleId}>
                          {sampleId}
                        </td>
                        {table.columns.map((col) => (
                          <td
                            key={col.name}
                            className="px-2 py-1.5 text-right font-mono tabular-nums"
                          >
                            {formatNum(col.values[rowIndex], 4)}
                          </td>
                        ))}
                        <td
                          className={cn(
                            "px-2 py-1.5 text-right font-mono tabular-nums",
                            table.outsideT2[rowIndex] === true && "text-state-warning",
                          )}
                          title={
                            table.outsideT2[rowIndex] === true
                              ? t("predict.above_limit")
                              : undefined
                          }
                        >
                          {formatNum(table.t2[rowIndex], 3)}
                        </td>
                        <td
                          className={cn(
                            "px-2 py-1.5 text-right font-mono tabular-nums",
                            table.outsideQ[rowIndex] === true && "text-state-warning",
                          )}
                          title={
                            table.outsideQ[rowIndex] === true ? t("predict.above_limit") : undefined
                          }
                        >
                          {formatNum(table.q[rowIndex], 3)}
                        </td>
                        {flaggedCount > 0 && (
                          <td className="px-2 py-1.5">
                            {isFlagged && (
                              <span className="inline-flex items-start gap-1 leading-snug font-medium">
                                <AlertTriangle
                                  aria-hidden
                                  size={13}
                                  className="text-state-warning mt-0.5 shrink-0"
                                />
                                <span>{flags.join(", ")}</span>
                              </span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ) : actionError === null && modelPath === null ? (
          <p className="text-muted-foreground text-xs">{t("predict.empty_hint")}</p>
        ) : null}
      </div>
    </aside>
  );
}
