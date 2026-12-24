// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/ValidationPlots.tsx — predicted-vs-measured and residual plot controls
// of a regression validation result (T6.00b; DATA_MODEL.md §2.8 `view=scatter`). A sample picked in one
// plot is marked in the other.
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  decodePredictions,
  getEngineConnection,
  type Predictions,
  requestArrow,
} from "@/api/client";
import { useProject } from "@/state/project";

import { ScatterPlot } from "./ScatterPlot";

const PREVIEW = "/api/v1/projects/{project_id}/results/{result_key}/preview" as const;

interface ValidationPlotsProps {
  resultKey: string;
  yUnit?: string | null;
}

export function ValidationPlots({ resultKey, yUnit }: ValidationPlotsProps) {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const [showPred, setShowPred] = useState(true);
  const [showRes, setShowRes] = useState(false);
  const [selectedCol, setSelectedCol] = useState<string | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const selectId = useId();
  const anyOpen = showPred || showRes;

  const scatter = useQuery({
    queryKey: ["preview-scatter", projectId, resultKey],
    enabled: projectId !== undefined && anyOpen,
    queryFn: async (): Promise<Predictions> =>
      decodePredictions(
        await requestArrow(await getEngineConnection(), "get", PREVIEW, {
          path: { project_id: projectId ?? "", result_key: resultKey },
          query: { view: "scatter" },
        }),
      ),
  });

  const columns = scatter.data?.columns ?? [];
  const activeColumn = columns.find((c) => c.name === selectedCol) ?? columns[0];

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          aria-pressed={showPred}
          onClick={() => {
            setShowPred((open) => !open);
          }}
          className={`focus-visible:outline-focus inline-flex min-h-8 cursor-default items-center rounded-md border px-2.5 text-xs font-medium active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 ${
            showPred
              ? "border-primary bg-surface-2 text-foreground"
              : "bg-surface text-foreground hover:bg-surface-2"
          }`}
        >
          {t("plots.validation.pred_vs_meas")}
        </button>
        <button
          type="button"
          aria-pressed={showRes}
          onClick={() => {
            setShowRes((open) => !open);
          }}
          className={`focus-visible:outline-focus inline-flex min-h-8 cursor-default items-center rounded-md border px-2.5 text-xs font-medium active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 ${
            showRes
              ? "border-primary bg-surface-2 text-foreground"
              : "bg-surface text-foreground hover:bg-surface-2"
          }`}
        >
          {t("plots.validation.residuals")}
        </button>
      </div>

      {anyOpen && scatter.isPending && (
        <p className="text-muted-foreground text-xs">{t("plots.validation.loading")}</p>
      )}
      {anyOpen && scatter.isError && (
        <p role="alert" className="text-state-error text-xs">
          {t("plots.validation.failed")}
        </p>
      )}
      {anyOpen && scatter.data !== undefined && activeColumn !== undefined && (
        <>
          {/* Count y_columns from scatter preview rather than per_column (R116 grid_search caveat). */}
          {columns.length > 1 && (
            <div className="flex items-center gap-2">
              <label htmlFor={selectId} className="text-muted-foreground text-xs">
                {t("plots.validation.y_column")}
              </label>
              <select
                id={selectId}
                value={activeColumn.name}
                onChange={(event) => {
                  setSelectedCol(event.target.value);
                }}
                className="bg-surface-2 text-foreground focus-visible:outline-focus h-8 min-w-0 flex-1 rounded-md border px-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                {columns.map((col) => (
                  <option key={col.name} value={col.name}>
                    {col.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {showPred && (
            <ScatterPlot
              kind="pred_vs_meas"
              sampleIds={scatter.data.sampleIds}
              repeats={scatter.data.repeats}
              column={activeColumn}
              {...(yUnit === undefined ? {} : { yUnit })}
              selectedIndices={selected}
              onSelectionChange={setSelected}
            />
          )}
          {showRes && (
            <ScatterPlot
              kind="residuals"
              sampleIds={scatter.data.sampleIds}
              repeats={scatter.data.repeats}
              column={activeColumn}
              {...(yUnit === undefined ? {} : { yUnit })}
              selectedIndices={selected}
              onSelectionChange={setSelected}
            />
          )}
        </>
      )}
    </div>
  );
}
