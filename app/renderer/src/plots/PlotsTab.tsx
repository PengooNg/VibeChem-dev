// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/PlotsTab.tsx — bottom-drawer exploration plots for the one selected node.
// Every view reads stored engine results; no example or renderer-generated scientific data is used.
import { useQuery } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import {
  decodeArrowTable,
  decodePredictions,
  decodeRocCurves,
  getEngineConnection,
  request,
  requestArrow,
  type DecodedTable,
  type Predictions,
  type RocCurves,
} from "@/api/client";
import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { Button } from "@/ui/Button";

import { DendrogramCanvas } from "./DendrogramCanvas";
import {
  confusionHeatmap,
  cvCurveSpec,
  influenceSpec,
  modelSpectraSpec,
  outerFoldSpec,
  permutationSpec,
  rocCurveSpec,
  selectionStabilitySpec,
} from "./diagnosticSpec";
import { ExplorationChart } from "./ExplorationChart";
import type { ExplorationChartSpec } from "./explorationCharts";
import { groupingColumns, numericColumns, type PlotKind } from "./explorationData";
import {
  correlationSpectrumSpec,
  generalChartSpec,
  generalHeatmap,
  hierarchicalDendrogram,
  pcaBiplotSpec,
  pcaLoadingsSpec,
  pcaScoresSpec,
  pcaVarianceSpec,
  type Projection,
} from "./explorationSpec";
import { MAX_FIGURE_PANELS, specToFigurePanel, useFigureComposer } from "./figureComposer";
import { HeatmapCanvas } from "./HeatmapCanvas";
import {
  availablePlotKinds,
  isTableOutput,
  outputPort,
  type ExplorationOutput,
} from "./plotAvailability";

const RESULT = "/api/v1/projects/{project_id}/results/{result_key}" as const;
const DATA = "/api/v1/projects/{project_id}/results/{result_key}/data" as const;
const PREVIEW = "/api/v1/projects/{project_id}/results/{result_key}/preview" as const;

/** Serial for figure-panel ids; the composer store only requires them to be unique. */
let panelSerial = 0;

type InfluenceMode = "leverage_residual" | "t2_q";
type SpectraSeries = "coefficients" | "vip" | "loadings";

/** Views that read their own diagnostic summaries or tables, not the general output table (T6.10b). */
function isDiagnosticKind(kind: PlotKind | undefined): boolean {
  return (
    kind === "cv_curve" ||
    kind === "influence" ||
    kind === "model_spectra" ||
    kind === "confusion_matrix" ||
    kind === "roc_curve" ||
    kind === "permutation" ||
    kind === "selection_stability"
  );
}

/** The spectral axis unit of an upstream output, for selection-stability labels; `""` when unknown. */
function upstreamAxisUnit(outputs: readonly ExplorationOutput[]): string {
  for (const output of outputs) {
    const summary = output.summary;
    if ("axis" in summary) return summary.axis.unit;
  }
  return "";
}

function Hint({ text }: { text: string }) {
  return (
    <p className="text-muted-foreground flex min-h-36 items-center justify-center p-4 text-center text-xs">
      {text}
    </p>
  );
}

function SelectField({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className="text-muted-foreground flex min-w-32 flex-1 items-center gap-1.5 text-xs"
    >
      <span className="shrink-0">{label}</span>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="bg-surface-2 text-foreground focus-visible:outline-focus min-h-8 min-w-0 flex-1 cursor-default rounded-md border px-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {children}
      </select>
    </label>
  );
}

function Workspace({
  nodeId,
  blockId,
  mode,
  onlyKinds,
}: {
  nodeId: string;
  blockId: string;
  mode: unknown;
  onlyKinds?: ReadonlySet<PlotKind>;
}) {
  const { t } = useTranslation();
  const projectId = useProject((state) => state.project?.project_id);
  const { list: outputs } = useNodeOutputs(nodeId);
  const allAvailable = availablePlotKinds(blockId, mode, outputs);
  const available =
    onlyKinds !== undefined ? allAvailable.filter((k) => onlyKinds.has(k)) : allAvailable;
  const [kindChoice, setKindChoice] = useState<PlotKind | null>(null);
  const kind = kindChoice !== null && available.includes(kindChoice) ? kindChoice : available[0];
  const [xChoice, setXChoice] = useState<string | null>(null);
  const [yChoice, setYChoice] = useState<string | null>(null);
  const [groupChoice, setGroupChoice] = useState<string | null | undefined>(undefined);
  const [colourChoice, setColourChoice] = useState<string | null>(null);
  const [pcXChoice, setPcXChoice] = useState<number | null>(null);
  const [pcYChoice, setPcYChoice] = useState<number | null>(null);
  const [influenceModeChoice, setInfluenceModeChoice] = useState<InfluenceMode | null>(null);
  const [influenceYChoice, setInfluenceYChoice] = useState<string | null>(null);
  const [spectraSeriesChoice, setSpectraSeriesChoice] = useState<SpectraSeries | null>(null);
  const [seriesChoice, setSeriesChoice] = useState<string | null>(null);

  const tables = outputs.filter(isTableOutput);
  const scores = outputPort(outputs, "scores") ?? tables[0];
  const model =
    outputPort(outputs, "model") ?? outputs.find((output) => output.port_type === "Model");
  const clusters = outputPort(outputs, "clusters");
  const dendrogram = outputPort(outputs, "dendrogram");
  const general =
    blockId === "explore.pca" ? scores : blockId === "explore.hierarchical" ? clusters : tables[0];
  const resultsOut = outputs.find((output) => output.port_type === "Results");
  const resultsSummary =
    resultsOut !== undefined && "metrics" in resultsOut.summary ? resultsOut.summary : null;
  const spectraMeta =
    model !== undefined && "model_spectra" in model.summary
      ? (model.summary.model_spectra ?? null)
      : null;
  const mainOutput =
    kind === "dendrogram"
      ? dendrogram
      : kind === "pca_loadings" || kind === "pca_variance"
        ? undefined
        : isDiagnosticKind(kind)
          ? undefined
          : kind === "correlation_spectrum" || kind === "correlation_matrix"
            ? tables[0]
            : blockId === "explore.pca" && (kind === "pca_scores" || kind === "pca_biplot")
              ? scores
              : general;
  const needsLoadings = kind === "pca_loadings" || kind === "pca_biplot";
  const needsProjection =
    kind === "pca_scores" ||
    kind === "pca_loadings" ||
    kind === "pca_biplot" ||
    kind === "pca_variance";
  const needsClusters = kind === "dendrogram";
  const needsInfluence = kind === "influence" && resultsOut !== undefined;
  const needsRoc = kind === "roc_curve" && resultsOut !== undefined;
  const needsModelSpectra = kind === "model_spectra" && spectraMeta != null;

  const main = useQuery({
    queryKey: ["exploration-table", projectId, mainOutput?.result_key],
    enabled: projectId !== undefined && mainOutput !== undefined,
    queryFn: async (): Promise<DecodedTable> =>
      decodeArrowTable(
        await requestArrow(await getEngineConnection(), "get", DATA, {
          path: { project_id: projectId ?? "", result_key: mainOutput?.result_key ?? "" },
        }),
      ),
  });
  const loadings = useQuery({
    queryKey: ["exploration-loadings", projectId, model?.result_key],
    enabled: needsLoadings && projectId !== undefined && model !== undefined,
    queryFn: async (): Promise<DecodedTable> =>
      decodeArrowTable(
        await requestArrow(await getEngineConnection(), "get", DATA, {
          path: { project_id: projectId ?? "", result_key: model?.result_key ?? "" },
          query: { table: "loadings" },
        }),
      ),
  });
  const clusterTable = useQuery({
    queryKey: ["exploration-clusters", projectId, clusters?.result_key],
    enabled: needsClusters && projectId !== undefined && clusters !== undefined,
    queryFn: async (): Promise<DecodedTable> =>
      decodeArrowTable(
        await requestArrow(await getEngineConnection(), "get", DATA, {
          path: { project_id: projectId ?? "", result_key: clusters?.result_key ?? "" },
        }),
      ),
  });
  const projectionResult = useQuery({
    queryKey: ["exploration-projection", projectId, model?.result_key],
    enabled: needsProjection && projectId !== undefined && model !== undefined,
    queryFn: async (): Promise<Projection | null> => {
      const result = await request(await getEngineConnection(), "get", RESULT, {
        path: { project_id: projectId ?? "", result_key: model?.result_key ?? "" },
      });
      return "projection" in result.content ? (result.content.projection ?? null) : null;
    },
  });
  // T6.10b diagnostics: the scatter preview shares the Inspector's cache; the rest are cheap reads.
  const influencePredictions = useQuery({
    queryKey: ["preview-scatter", projectId, resultsOut?.result_key],
    enabled: needsInfluence && projectId !== undefined,
    queryFn: async (): Promise<Predictions> =>
      decodePredictions(
        await requestArrow(await getEngineConnection(), "get", PREVIEW, {
          path: { project_id: projectId ?? "", result_key: resultsOut?.result_key ?? "" },
          query: { view: "scatter" },
        }),
      ),
  });
  const rocCurves = useQuery({
    queryKey: ["preview-curve", projectId, resultsOut?.result_key],
    enabled: needsRoc && projectId !== undefined,
    queryFn: async (): Promise<RocCurves> =>
      decodeRocCurves(
        await requestArrow(await getEngineConnection(), "get", PREVIEW, {
          path: { project_id: projectId ?? "", result_key: resultsOut?.result_key ?? "" },
          query: { view: "curve" },
        }),
      ),
  });
  const modelSpectra = useQuery({
    queryKey: ["exploration-model-spectra", projectId, model?.result_key],
    enabled: needsModelSpectra && projectId !== undefined && model !== undefined,
    queryFn: async (): Promise<DecodedTable> =>
      decodeArrowTable(
        await requestArrow(await getEngineConnection(), "get", DATA, {
          path: { project_id: projectId ?? "", result_key: model?.result_key ?? "" },
          query: { table: "model_spectra" },
        }),
      ),
  });
  const figurePanels = useFigureComposer((state) => state.panels.length);

  if (available.length === 0 || kind === undefined)
    return onlyKinds !== undefined ? null : <Hint text={t("plots.exploration.no_outputs")} />;

  const table = main.data;
  const numeric = table === undefined ? [] : numericColumns(table);
  const groups = table === undefined ? [] : groupingColumns(table);
  const x =
    xChoice !== null && numeric.some((col) => col.name === xChoice)
      ? xChoice
      : (numeric[0]?.name ?? "");
  const y =
    kind === "bar" && yChoice === ""
      ? ""
      : yChoice !== null && numeric.some((col) => col.name === yChoice)
        ? yChoice
        : (numeric[1]?.name ?? numeric[0]?.name ?? "");
  const group = groupChoice === undefined ? (groups[0]?.name ?? null) : groupChoice;
  const pcCount = Math.max(
    projectionResult.data?.n_components ?? 0,
    numeric.filter((col) => /^pc_\d+$/.test(col.name)).length,
  );
  const pcX = pcXChoice !== null && pcXChoice < pcCount ? pcXChoice : 0;
  const pcY =
    pcYChoice !== null && pcYChoice < pcCount ? pcYChoice : Math.min(1, Math.max(0, pcCount - 1));
  const unitFor = (name: string): string => {
    const summary = general?.summary;
    if (summary !== undefined && "columns" in summary) {
      return summary.columns.find((col) => col.name === name)?.unit ?? "";
    }
    return "";
  };

  // T6.10b diagnostic controls (all validated against the fetched data before use).
  const axisUnit = upstreamAxisUnit(outputs);
  const predColumns = influencePredictions.data?.columns ?? [];
  const influenceMode: InfluenceMode = influenceModeChoice ?? "leverage_residual";
  const influenceY =
    influenceYChoice !== null && predColumns.some((col) => col.name === influenceYChoice)
      ? influenceYChoice
      : (predColumns[0]?.name ?? "");
  const seriesOptions: SpectraSeries[] = [];
  if (spectraMeta?.has_coefficients === true) seriesOptions.push("coefficients");
  if (spectraMeta?.has_vip === true) seriesOptions.push("vip");
  if (spectraMeta?.has_loadings === true) seriesOptions.push("loadings");
  const spectraSeries: SpectraSeries =
    spectraSeriesChoice !== null && seriesOptions.includes(spectraSeriesChoice)
      ? spectraSeriesChoice
      : (seriesOptions[0] ?? "coefficients");
  const yColumns = spectraMeta?.y_columns ?? [];
  const coefY =
    seriesChoice !== null && yColumns.includes(seriesChoice) ? seriesChoice : (yColumns[0] ?? "");
  const nComponents = spectraMeta?.n_components ?? 0;
  const chosenComponent = seriesChoice === null ? Number.NaN : Number(seriesChoice);
  const loadingComponent =
    Number.isInteger(chosenComponent) && chosenComponent >= 1 && chosenComponent <= nComponents
      ? chosenComponent
      : 1;

  const loading =
    (mainOutput !== undefined && main.isPending) ||
    (needsLoadings && loadings.isPending) ||
    (needsClusters && clusterTable.isPending) ||
    (needsProjection && projectionResult.isPending) ||
    (needsInfluence && influencePredictions.isPending) ||
    (needsRoc && rocCurves.isPending) ||
    (needsModelSpectra && modelSpectra.isPending);
  const failed =
    (mainOutput !== undefined && main.isError) ||
    (needsLoadings && loadings.isError) ||
    (needsClusters && clusterTable.isError) ||
    (needsProjection && projectionResult.isError) ||
    (needsInfluence && influencePredictions.isError) ||
    (needsRoc && rocCurves.isError) ||
    (needsModelSpectra && modelSpectra.isError);
  const projection = projectionResult.data;

  // The one rendered convertible spec (T6.12b): "Add to figure" hands it to the composer store.
  let currentSpec: ExplorationChartSpec | null = null;
  const chart = (spec: ExplorationChartSpec): ReactNode => {
    currentSpec = spec;
    return <ExplorationChart spec={spec} />;
  };

  let plot: ReactNode = null;
  if (!loading && !failed) {
    if ((kind === "heatmap" || kind === "correlation_matrix") && table !== undefined) {
      plot =
        table.numRows === 0 || numeric.length === 0 ? (
          <Hint text={t("plots.exploration.empty")} />
        ) : (
          <HeatmapCanvas model={generalHeatmap(table, kind === "correlation_matrix", t)} />
        );
    } else if (kind === "dendrogram" && table !== undefined && clusterTable.data !== undefined) {
      plot =
        clusterTable.data.numRows === 0 ? (
          <Hint text={t("plots.exploration.empty")} />
        ) : (
          <DendrogramCanvas model={hierarchicalDendrogram(table, clusterTable.data, t)} />
        );
    } else if (kind === "correlation_spectrum" && table !== undefined) {
      plot =
        numeric.length < 2 ? (
          <Hint text={t("plots.exploration.empty")} />
        ) : (
          chart(correlationSpectrumSpec(table, t))
        );
    } else if (kind === "pca_variance" && projection != null) {
      plot =
        projection.n_components === 0 ? (
          <Hint text={t("plots.exploration.empty")} />
        ) : (
          chart(pcaVarianceSpec(projection, t))
        );
    } else if (kind === "pca_loadings" && loadings.data !== undefined && projection != null) {
      plot =
        loadings.data.numRows === 0 ? (
          <Hint text={t("plots.exploration.empty")} />
        ) : (
          chart(pcaLoadingsSpec(loadings.data, projection, pcX, t))
        );
    } else if (
      kind === "pca_biplot" &&
      table !== undefined &&
      loadings.data !== undefined &&
      projection != null
    ) {
      plot =
        table.numRows === 0 ? (
          <Hint text={t("plots.exploration.empty")} />
        ) : (
          chart(pcaBiplotSpec(table, loadings.data, projection, pcX, pcY, t))
        );
    } else if (kind === "pca_scores" && table !== undefined && projection != null) {
      plot =
        table.numRows === 0 ? (
          <Hint text={t("plots.exploration.empty")} />
        ) : (
          chart(pcaScoresSpec(table, projection, pcX, pcY, t))
        );
    } else if (kind === "cv_curve") {
      const cv = resultsSummary?.cv_curve ?? null;
      const outer = resultsSummary?.outer ?? null;
      const yUnit = resultsSummary?.y_unit ?? null;
      plot =
        cv != null ? (
          chart(cvCurveSpec(cv, yUnit, t))
        ) : outer != null && outer.length > 0 ? (
          chart(outerFoldSpec(outer, yUnit, t))
        ) : (
          <Hint text={t("plots.exploration.empty")} />
        );
    } else if (kind === "confusion_matrix") {
      const confusion = resultsSummary?.confusion ?? null;
      plot =
        confusion != null ? (
          <HeatmapCanvas model={confusionHeatmap(confusion, t)} />
        ) : (
          <Hint text={t("plots.exploration.empty")} />
        );
    } else if (kind === "roc_curve") {
      const roc = rocCurves.data;
      plot =
        roc !== undefined && roc.curves.length > 0 ? (
          chart(rocCurveSpec(roc, t))
        ) : (
          <Hint text={t("plots.exploration.empty")} />
        );
    } else if (kind === "permutation") {
      const permutation = resultsSummary?.permutation ?? null;
      plot =
        permutation != null ? (
          chart(permutationSpec(permutation, t))
        ) : (
          <Hint text={t("plots.exploration.empty")} />
        );
    } else if (kind === "selection_stability") {
      const selections = resultsSummary?.selections ?? null;
      plot =
        selections != null && selections.length > 0 ? (
          chart(selectionStabilitySpec(selections, axisUnit, t))
        ) : (
          <Hint text={t("plots.exploration.empty")} />
        );
    } else if (kind === "influence" && influencePredictions.data !== undefined) {
      const predictions = influencePredictions.data;
      // A model without leverage/T²/Q diagnostics gets the empty hint, never a broken chart.
      const noDiagnostics =
        (influenceMode === "leverage_residual" && predictions.leverage === undefined) ||
        (influenceMode === "t2_q" && (predictions.t2 === undefined || predictions.q === undefined));
      plot = noDiagnostics ? (
        <Hint text={t("plots.exploration.empty")} />
      ) : (
        chart(
          influenceSpec(predictions, influenceMode, influenceY, resultsSummary?.y_unit ?? null, t),
        )
      );
    } else if (kind === "model_spectra" && modelSpectra.data !== undefined) {
      const spectraTable = modelSpectra.data;
      const meta = spectraMeta;
      plot =
        meta == null || spectraTable.numRows === 0 ? (
          <Hint text={t("plots.exploration.empty")} />
        ) : (
          chart(
            modelSpectraSpec(
              spectraTable,
              meta,
              spectraSeries,
              spectraSeries === "coefficients"
                ? coefY
                : spectraSeries === "loadings"
                  ? String(loadingComponent)
                  : "",
              t,
            ),
          )
        );
    } else if (
      table !== undefined &&
      (kind === "scatter" ||
        kind === "line" ||
        kind === "box_violin" ||
        kind === "histogram_kde" ||
        kind === "bar")
    ) {
      plot =
        numeric.length === 0 || table.numRows === 0 ? (
          <Hint text={t("plots.exploration.empty")} />
        ) : (
          chart(generalChartSpec(kind, table, { x, y, group, colour: colourChoice }, unitFor, t))
        );
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-2 p-2">
      <div className="flex flex-wrap items-center gap-2">
        <SelectField
          label={t("plots.exploration.plot_type")}
          value={kind}
          onChange={(value) => setKindChoice(value as PlotKind)}
        >
          {available.map((plotKind) => (
            <option key={plotKind} value={plotKind}>
              {t(`plots.exploration.kind.${plotKind}`)}
            </option>
          ))}
        </SelectField>
        {(kind === "scatter" || kind === "line") && (
          <SelectField label={t("plots.exploration.x_column")} value={x} onChange={setXChoice}>
            {numeric.map((col) => (
              <option key={col.name} value={col.name}>
                {col.name}
              </option>
            ))}
          </SelectField>
        )}
        {(kind === "scatter" ||
          kind === "line" ||
          kind === "box_violin" ||
          kind === "histogram_kde" ||
          kind === "bar") && (
          <SelectField
            label={t(
              kind === "scatter" || kind === "line"
                ? "plots.exploration.y_column"
                : "plots.exploration.value_column",
            )}
            value={y}
            onChange={setYChoice}
          >
            {kind === "bar" && <option value="">{t("plots.exploration.counts")}</option>}
            {numeric.map((col) => (
              <option key={col.name} value={col.name}>
                {col.name}
              </option>
            ))}
          </SelectField>
        )}
        {(kind === "box_violin" || kind === "bar") && (
          <SelectField
            label={t("plots.exploration.group_column")}
            value={group ?? ""}
            onChange={(value) => setGroupChoice(value === "" ? null : value)}
          >
            <option value="">{t("plots.exploration.no_group")}</option>
            {groups.map((col) => (
              <option key={col.name} value={col.name}>
                {col.name}
              </option>
            ))}
          </SelectField>
        )}
        {kind === "scatter" && (
          <SelectField
            label={t("plots.exploration.colour_column")}
            value={colourChoice ?? ""}
            onChange={(value) => setColourChoice(value === "" ? null : value)}
          >
            <option value="">{t("plots.exploration.no_colour")}</option>
            {table?.columns.map((col) => (
              <option key={col.name} value={col.name}>
                {col.name}
              </option>
            ))}
          </SelectField>
        )}
        {(kind === "pca_scores" || kind === "pca_loadings" || kind === "pca_biplot") && (
          <SelectField
            label={t(kind === "pca_loadings" ? "plots.exploration.pc" : "plots.exploration.pc_x")}
            value={String(pcX)}
            onChange={(value) => setPcXChoice(Number(value))}
          >
            {Array.from({ length: pcCount }, (_, index) => (
              <option key={index} value={index}>
                {t("plots.exploration.pc_short", { component: index + 1 })}
              </option>
            ))}
          </SelectField>
        )}
        {(kind === "pca_scores" || kind === "pca_biplot") && (
          <SelectField
            label={t("plots.exploration.pc_y")}
            value={String(pcY)}
            onChange={(value) => setPcYChoice(Number(value))}
          >
            {Array.from({ length: pcCount }, (_, index) => (
              <option key={index} value={index}>
                {t("plots.exploration.pc_short", { component: index + 1 })}
              </option>
            ))}
          </SelectField>
        )}
        {kind === "influence" && (
          <SelectField
            label={t("plots.diagnostics.influence_mode")}
            value={influenceMode}
            onChange={(value) => setInfluenceModeChoice(value as InfluenceMode)}
          >
            <option value="leverage_residual">{t("plots.diagnostics.leverage_residual")}</option>
            <option value="t2_q">{t("plots.diagnostics.t2_q")}</option>
          </SelectField>
        )}
        {kind === "influence" &&
          influenceMode === "leverage_residual" &&
          predColumns.length > 1 && (
            <SelectField
              label={t("plots.exploration.y_column")}
              value={influenceY}
              onChange={setInfluenceYChoice}
            >
              {predColumns.map((col) => (
                <option key={col.name} value={col.name}>
                  {col.name}
                </option>
              ))}
            </SelectField>
          )}
        {kind === "model_spectra" && seriesOptions.length > 1 && (
          <SelectField
            label={t("plots.diagnostics.colour_series")}
            value={spectraSeries}
            onChange={(value) => setSpectraSeriesChoice(value as SpectraSeries)}
          >
            {seriesOptions.map((option) => (
              <option key={option} value={option}>
                {t(`plots.diagnostics.series_${option}`)}
              </option>
            ))}
          </SelectField>
        )}
        {kind === "model_spectra" && spectraSeries === "coefficients" && yColumns.length > 1 && (
          <SelectField
            label={t("plots.exploration.y_column")}
            value={coefY}
            onChange={setSeriesChoice}
          >
            {yColumns.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </SelectField>
        )}
        {kind === "model_spectra" && spectraSeries === "loadings" && nComponents > 1 && (
          <SelectField
            label={t("plots.diagnostics.component")}
            value={String(loadingComponent)}
            onChange={setSeriesChoice}
          >
            {Array.from({ length: nComponents }, (_, index) => (
              <option key={index} value={String(index + 1)}>
                {index + 1}
              </option>
            ))}
          </SelectField>
        )}
        {currentSpec !== null && (
          <Button
            className="min-h-8 px-2 text-xs"
            disabled={figurePanels >= MAX_FIGURE_PANELS}
            onClick={() => {
              const spec = currentSpec;
              if (spec === null) return;
              const panel = specToFigurePanel(spec, `panel-${String(panelSerial++)}`);
              if (panel !== null) useFigureComposer.getState().addPanel(panel);
            }}
          >
            {t("plots.exploration.add_to_figure")}
            {figurePanels > 0 && (
              <span
                aria-hidden
                className="bg-primary text-primary-foreground rounded-full px-1.5 text-[11px] leading-4 tabular-nums"
              >
                {figurePanels}
              </span>
            )}
          </Button>
        )}
      </div>
      {loading && <Hint text={t("plots.exploration.loading")} />}
      {failed && (
        <p role="alert" className="text-state-error text-xs">
          {t("plots.exploration.failed")}
        </p>
      )}
      {plot}
    </div>
  );
}

export function PlotsTab({ onlyKinds }: { onlyKinds?: ReadonlySet<PlotKind> } = {}) {
  const { t } = useTranslation();
  const nodes = usePipeline((state) => state.nodes);
  const selected = nodes.filter((node) => node.selected === true);
  const node = selected.length === 1 ? selected[0] : undefined;
  if (node === undefined)
    return onlyKinds !== undefined ? null : <Hint text={t("plots.exploration.no_selection")} />;
  return (
    <Workspace
      key={node.id}
      nodeId={node.id}
      blockId={node.data.blockId}
      mode={node.data.params?.["mode"]}
      onlyKinds={onlyKinds}
    />
  );
}
