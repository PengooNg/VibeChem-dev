// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/ValidationPlots.tsx — predicted-vs-measured and residual plot controls
// of a regression validation result (T6.00b; DATA_MODEL.md §2.8 `view=scatter`). A sample picked in one
// plot is marked in the other.
import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import {
  decodePredictions,
  getEngineConnection,
  type Predictions,
  requestArrow,
} from "@/api/client";
import { useProject } from "@/state/project";
import { usePersistentViewState } from "@/state/viewState";
import { Select } from "@/ui/Select";

import { ChartToggle } from "./PlotButtons";
import { ScatterPlot } from "./ScatterPlot";

const PREVIEW = "/api/v1/projects/{project_id}/results/{result_key}/preview" as const;

interface ValidationPlotsProps {
  resultKey: string;
  yUnit?: string | null;
}

export function ValidationPlots({ resultKey, yUnit }: ValidationPlotsProps) {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const [view, setView] = usePersistentViewState(
    projectId === undefined ? undefined : `validation-plots:${resultKey}`,
    {
      showPred: true,
      showRes: false,
      selectedCol: null as string | null,
      selected: [] as number[],
    },
  );
  const { showPred, showRes, selectedCol, selected } = view;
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
        <ChartToggle
          pressed={showPred}
          onClick={() => {
            setView((prev) => ({ showPred: !prev.showPred }));
          }}
        >
          {t("plots.validation.pred_vs_meas")}
        </ChartToggle>
        <ChartToggle
          pressed={showRes}
          onClick={() => {
            setView((prev) => ({ showRes: !prev.showRes }));
          }}
        >
          {t("plots.validation.residuals")}
        </ChartToggle>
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
              <Select
                id={selectId}
                value={activeColumn.name}
                wrapperClassName="min-w-0 flex-1"
                onChange={(event) => {
                  setView({ selectedCol: event.target.value });
                }}
              >
                {columns.map((col) => (
                  <option key={col.name} value={col.name}>
                    {col.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {showPred && (
            <ScatterPlot
              kind="pred_vs_meas"
              sampleIds={scatter.data.sampleIds}
              repeats={scatter.data.repeats}
              column={activeColumn}
              viewKey={`validation-plots:${resultKey}:pred`}
              {...(yUnit === undefined ? {} : { yUnit })}
              selectedIndices={selected}
              onSelectionChange={(indices) => {
                setView({ selected: indices });
              }}
            />
          )}
          {showRes && (
            <ScatterPlot
              kind="residuals"
              sampleIds={scatter.data.sampleIds}
              repeats={scatter.data.repeats}
              column={activeColumn}
              viewKey={`validation-plots:${resultKey}:res`}
              {...(yUnit === undefined ? {} : { yUnit })}
              selectedIndices={selected}
              onSelectionChange={(indices) => {
                setView({ selected: indices });
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
