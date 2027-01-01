// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/PlotsTab.tsx — the charts of one block's stored results: a button per chart, the
// chart that says most open. Charts of any table are the plot blocks' work.
import { useQuery } from "@tanstack/react-query";
import { type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import {
  decodeArrowTable,
  type DecodedTable,
  decodePredictions,
  decodeRocCurves,
  getEngineConnection,
  type Predictions,
  request,
  requestArrow,
  type RocCurves,
} from "@/api/client";
import { errorText } from "@/api/errorText";
import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import { popoutTarget, requestAddFigurePanel, requestOpenFigureComposer } from "@/panel/popoutLink";
import { dispatchCommand } from "@/state/commands";
import { type PipelineNode, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { usePersistentViewState } from "@/state/viewState";
import { Button } from "@/ui/Button";
import { columnLabel } from "@/viewers/columns";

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
import { numericColumns, type PlotKind } from "./explorationData";
import {
  correlationMatrix,
  correlationSpectrumSpec,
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
  type ExplorationOutput,
  isTableOutput,
  outputPort,
} from "./plotAvailability";
import { ChartToggle } from "./PlotButtons";
import { OptionSelect } from "./PlotOptions";
import { type RowMeta, rowLookup, rowMeta } from "./spectraStats";

const RESULT = "/api/v1/projects/{project_id}/results/{result_key}" as const;
const DATA = "/api/v1/projects/{project_id}/results/{result_key}/data" as const;
const PREVIEW = "/api/v1/projects/{project_id}/results/{result_key}/preview" as const;

/** Serial for figure-panel ids; the composer store only requires them to be unique. */
let panelSerial = 0;

type InfluenceMode = "leverage_residual" | "t2_q";
type SpectraSeries = "coefficients" | "vip" | "loadings";

/** The spectral axis unit of an upstream output, for selection-stability labels; `""` when unknown. */
function upstreamAxisUnit(outputs: readonly ExplorationOutput[]): string {
  for (const { summary } of outputs) if ("axis" in summary) return summary.axis.unit;
  return "";
}

/** `table` with a variable of the samples its rows came from, which `meta` knows by row number. */
function withVariable(table: DecodedTable, meta: RowMeta, name: string): DecodedTable {
  const variable = meta.variables.find((item) => item.name === name);
  if (variable === undefined) return table;
  const at = rowLookup(meta);
  const values = rowMeta(table).rows.map((row) => variable.values[at.get(row) ?? -1]);
  const column: DecodedTable["columns"][number] =
    variable.kind === "continuous"
      ? {
          name,
          kind: "number",
          values: Float64Array.from(values, (value) => Number(value ?? Number.NaN)),
        }
      : { name, kind: "string", values: values.map((value) => String(value ?? "")) };
  return { ...table, columns: [...table.columns.filter((item) => item.name !== name), column] };
}

const upTo = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

function AddToFigure({ spec }: { spec: ExplorationChartSpec }) {
  const { t } = useTranslation();
  const count = useFigureComposer((state) => state.panels.length);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        className="self-start text-xs"
        disabled={count >= MAX_FIGURE_PANELS}
        onClick={() => {
          const panel = specToFigurePanel(spec, `panel-${String(panelSerial++)}`);
          if (panel !== null) requestAddFigurePanel(panel);
        }}
      >
        {t("plots.exploration.add_to_figure")}
        {count > 0 && (
          <span
            aria-hidden
            className="bg-primary text-primary-foreground rounded-full px-1.5 text-xs leading-4 tabular-nums"
          >
            {count}
          </span>
        )}
      </Button>
      {count >= 1 && (
        <Button
          className="self-start text-xs"
          onClick={() => {
            if (popoutTarget(window.location.search) !== null) requestOpenFigureComposer();
            else dispatchCommand("file.export_figure");
          }}
        >
          {t("plots.figure.open", { defaultValue: "Open figure composer" })}
        </Button>
      )}
    </div>
  );
}

/** One chart with the choices it has for these data; `mode` is the setting of a Correlation block. */
function Chart({
  kind,
  mode,
  outputs,
  sourceId,
  viewKey,
}: {
  kind: PlotKind;
  mode: unknown;
  outputs: readonly ExplorationOutput[];
  /** The block this one gets its samples from. */
  sourceId: string;
  viewKey?: string | undefined;
}) {
  const { t } = useTranslation();
  const projectId = useProject((state) => state.project?.project_id);
  const [view, setView] = usePersistentViewState(viewKey, {
    pcXChoice: 1,
    pcYChoice: 2,
    modeChoice: null as InfluenceMode | null,
    yChoice: null as string | null,
    seriesChoice: null as SpectraSeries | null,
    componentChoice: 1,
    colourBy: "",
  });
  const { pcXChoice, pcYChoice, modeChoice, yChoice, seriesChoice, componentChoice, colourBy } =
    view;

  const scores = outputPort(outputs, "scores") ?? outputs.find(isTableOutput);
  const model =
    outputPort(outputs, "model") ?? outputs.find((output) => output.port_type === "Model");
  const clusters = outputPort(outputs, "clusters");
  const results = outputs.find((output) => output.port_type === "Results");
  const summary =
    results !== undefined && "metrics" in results.summary ? results.summary : undefined;
  const state = model !== undefined && "producer" in model.summary ? model.summary : undefined;
  const spectra = state?.model_spectra ?? undefined;

  const pca =
    kind === "pca_scores" ||
    kind === "pca_loadings" ||
    kind === "pca_biplot" ||
    kind === "pca_variance";
  const main =
    kind === "dendrogram"
      ? outputPort(outputs, "dendrogram")
      : kind === "pca_scores" || kind === "pca_biplot"
        ? scores
        : kind === "correlation_spectrum" || kind === "correlation_matrix"
          ? outputs.find(isTableOutput)
          : undefined;

  /** A table of a stored result; asked for only by the chart that draws it. */
  const tableOf = (
    output: ExplorationOutput | undefined,
    wanted: boolean,
    table?: "loadings" | "model_spectra",
  ) => ({
    queryKey: ["exploration-table", projectId, output?.result_key, table],
    enabled: wanted && projectId !== undefined && output !== undefined,
    queryFn: async (): Promise<DecodedTable> =>
      decodeArrowTable(
        await requestArrow(await getEngineConnection(), "get", DATA, {
          path: { project_id: projectId ?? "", result_key: output?.result_key ?? "" },
          ...(table === undefined ? {} : { query: { table } }),
        }),
      ),
  });
  const previewOf = async (view: "scatter" | "curve") =>
    requestArrow(await getEngineConnection(), "get", PREVIEW, {
      path: { project_id: projectId ?? "", result_key: results?.result_key ?? "" },
      query: { view },
    });
  const table = useQuery(tableOf(main, true));
  // The scores have no variables of the samples; the spectra they were made from have.
  const scored = kind === "pca_scores" || kind === "pca_biplot";
  const samples = useNodeOutputs(scored ? sourceId : "").list.find(
    (output) => output.port_type === "Spectra",
  );
  const sampleTable = useQuery({
    // The same answer and cache as the spectra viewer.
    queryKey: ["preview-table", projectId, samples?.result_key],
    enabled: samples !== undefined && projectId !== undefined,
    staleTime: Infinity,
    queryFn: async () =>
      decodeArrowTable(
        await requestArrow(await getEngineConnection(), "get", PREVIEW, {
          path: { project_id: projectId ?? "", result_key: samples?.result_key ?? "" },
          query: { view: "table" },
        }),
      ),
  });
  const loadings = useQuery(
    tableOf(model, kind === "pca_loadings" || kind === "pca_biplot", "loadings"),
  );
  const clusterTable = useQuery(tableOf(clusters, kind === "dendrogram"));
  const modelTable = useQuery(tableOf(model, kind === "model_spectra", "model_spectra"));
  const projection = useQuery({
    queryKey: ["exploration-projection", projectId, model?.result_key],
    enabled: pca && projectId !== undefined && model !== undefined,
    queryFn: async (): Promise<Projection | null> => {
      const result = await request(await getEngineConnection(), "get", RESULT, {
        path: { project_id: projectId ?? "", result_key: model?.result_key ?? "" },
      });
      return "projection" in result.content ? (result.content.projection ?? null) : null;
    },
  });
  // The scatter preview shares its cache with the predicted-against-measured plot.
  const predictions = useQuery({
    queryKey: ["preview-scatter", projectId, results?.result_key],
    enabled: kind === "influence" && projectId !== undefined,
    queryFn: async (): Promise<Predictions> => decodePredictions(await previewOf("scatter")),
  });
  const roc = useQuery({
    queryKey: ["preview-curve", projectId, results?.result_key],
    enabled: kind === "roc_curve" && projectId !== undefined,
    queryFn: async (): Promise<RocCurves> => decodeRocCurves(await previewOf("curve")),
  });

  const asked = [table, loadings, clusterTable, modelTable, projection, predictions, roc];
  const failed = asked.find((query) => query.isError);
  if (failed !== undefined) {
    return (
      <p role="alert" className="text-state-error text-xs">
        {errorText(failed.error, t)}
      </p>
    );
  }
  if (asked.some((query) => query.isLoading)) {
    return (
      <p role="status" className="text-muted-foreground text-xs">
        {t("plots.exploration.loading")}
      </p>
    );
  }

  const options: ReactNode[] = [];
  const select = (
    key: string,
    label: string,
    value: string,
    choices: readonly { value: string; label: string }[],
    onChange: (value: string) => void,
  ) => {
    // A choice of one is no choice.
    if (choices.length < 2) return;
    options.push(
      <OptionSelect key={key} label={label} value={value} options={choices} onChange={onChange} />,
    );
  };
  const same = (names: readonly (string | number)[]) =>
    names.map((name) => ({ value: String(name), label: String(name) }));
  let spec: ExplorationChartSpec | null = null;
  let drawn: ReactNode = null;

  const found = projection.data;
  const count = found?.n_components ?? 0;
  const [pcX, pcY] = [Math.min(pcXChoice, count) - 1, Math.min(pcYChoice, count) - 1];
  if (pca && found != null && count > 0) {
    const pcs = upTo(count).map((n) => ({
      value: String(n),
      label: t("plots.exploration.pc_short", { component: n }),
    }));
    const one = kind === "pca_loadings";
    if (kind !== "pca_variance") {
      const xName = t(one ? "plots.exploration.pc" : "plots.exploration.pc_x");
      select("x", xName, String(pcX + 1), pcs, (n) => {
        setView({ pcXChoice: Number(n) });
      });
      if (!one) {
        select("y", t("plots.exploration.pc_y"), String(pcY + 1), pcs, (n) => {
          setView({ pcYChoice: Number(n) });
        });
      }
    }
    if (kind === "pca_variance") spec = pcaVarianceSpec(found, t);
    if (one && loadings.data !== undefined) spec = pcaLoadingsSpec(loadings.data, found, pcX, t);
    const meta = sampleTable.data === undefined ? undefined : rowMeta(sampleTable.data);
    const names = meta?.variables.map(({ name }) => name) ?? [];
    const by = names.find((name) => name === colourBy);
    if (scored && names.length > 0) {
      const choices = [
        { value: "", label: t("plots.viewer.colour_none") },
        ...names.map((name) => ({ value: name, label: columnLabel(name, false, t) })),
      ];
      select("colour", t("plots.viewer.colour_by"), by ?? "", choices, (name) => {
        setView({ colourBy: name });
      });
    }
    const coloured =
      table.data !== undefined && meta !== undefined && by !== undefined
        ? withVariable(table.data, meta, by)
        : table.data;
    if (kind === "pca_scores" && coloured !== undefined) {
      spec = pcaScoresSpec(coloured, found, pcX, pcY, t, by);
    }
    if (kind === "pca_biplot" && coloured !== undefined && loadings.data !== undefined) {
      spec = pcaBiplotSpec(coloured, loadings.data, found, pcX, pcY, t, by);
    }
  } else if (kind === "correlation_matrix" && table.data !== undefined) {
    if (numericColumns(table.data).length > 0 && table.data.numRows > 0) {
      drawn = (
        <HeatmapCanvas
          model={correlationMatrix(table.data, mode === "samples", t)}
          viewKey={viewKey}
        />
      );
    }
  } else if (kind === "correlation_spectrum" && table.data !== undefined) {
    if (numericColumns(table.data).length > 1) spec = correlationSpectrumSpec(table.data, t);
  } else if (kind === "dendrogram" && table.data !== undefined && clusterTable.data !== undefined) {
    if (clusterTable.data.numRows > 0) {
      drawn = (
        <DendrogramCanvas
          model={hierarchicalDendrogram(table.data, clusterTable.data, t)}
          viewKey={viewKey}
        />
      );
    }
  } else if (kind === "cv_curve" && summary !== undefined) {
    if (summary.cv_curve != null) spec = cvCurveSpec(summary.cv_curve, summary.y_unit, t);
    else if (summary.outer != null) spec = outerFoldSpec(summary.outer, summary.y_unit, t);
  } else if (kind === "confusion_matrix" && summary?.confusion != null) {
    drawn = <HeatmapCanvas model={confusionHeatmap(summary.confusion, t)} viewKey={viewKey} />;
  } else if (kind === "roc_curve" && roc.data !== undefined && roc.data.curves.length > 0) {
    spec = rocCurveSpec(roc.data, t);
  } else if (kind === "permutation" && summary?.permutation != null) {
    spec = permutationSpec(summary.permutation, t);
  } else if (kind === "selection_stability" && summary?.selections != null) {
    spec = selectionStabilitySpec(summary.selections, upstreamAxisUnit(outputs), t);
  } else if (kind === "influence" && predictions.data !== undefined) {
    const { data } = predictions;
    // Only the views the model has numbers for.
    const modes: InfluenceMode[] = [
      ...(data.leverage === undefined ? [] : ["leverage_residual" as const]),
      ...(data.t2 === undefined || data.q === undefined ? [] : ["t2_q" as const]),
    ];
    const viewMode = modes.find((m) => m === modeChoice) ?? modes[0];
    const names = data.columns.map((column) => column.name);
    const y = names.find((name) => name === yChoice) ?? names[0] ?? "";
    if (viewMode !== undefined) {
      const labels = modes.map((m) => ({ value: m, label: t(`plots.diagnostics.${m}`) }));
      select("mode", t("plots.diagnostics.show"), viewMode, labels, (m) => {
        setView({ modeChoice: m as InfluenceMode });
      });
      if (viewMode === "leverage_residual") {
        select("column", t("plots.validation.y_column"), y, same(names), (col) => {
          setView({ yChoice: col });
        });
      }
      spec = influenceSpec(data, viewMode, y, summary?.y_unit, t);
    }
  } else if (kind === "model_spectra" && spectra !== undefined && modelTable.data !== undefined) {
    const shown: SpectraSeries[] = [
      ...(spectra.has_coefficients ? ["coefficients" as const] : []),
      ...(spectra.has_vip ? ["vip" as const] : []),
      ...(spectra.has_loadings ? ["loadings" as const] : []),
    ];
    const series = shown.find((s) => s === seriesChoice) ?? shown[0] ?? "coefficients";
    const names = spectra.y_columns;
    const y = names.find((name) => name === yChoice) ?? names[0] ?? "";
    const component = Math.min(componentChoice, spectra.n_components);
    const labels = shown.map((s) => ({ value: s, label: t(`plots.diagnostics.series_${s}`) }));
    select("series", t("plots.diagnostics.show"), series, labels, (s) => {
      setView({ seriesChoice: s as SpectraSeries });
    });
    if (series === "coefficients") {
      select("column", t("plots.validation.y_column"), y, same(names), (col) => {
        setView({ yChoice: col });
      });
    }
    if (series === "loadings") {
      const pls = state?.producer.block_id.startsWith("model.pls") === true;
      const name = t(pls ? "plots.diagnostics.latent_variable" : "plots.diagnostics.component");
      const all = same(upTo(spectra.n_components));
      select("component", name, String(component), all, (n) => {
        setView({ componentChoice: Number(n) });
      });
    }
    if (modelTable.data.numRows > 0) {
      const which = { coefficients: y, vip: "", loadings: String(component) }[series];
      spec = modelSpectraSpec(modelTable.data, spectra, series, which, t);
    }
  }
  if (spec !== null && spec.lines === undefined && spec.x.length === 0) spec = null;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {spec === null ? (
        <>
          {options}
          {drawn ?? <p className="text-muted-foreground text-xs">{t("plots.exploration.empty")}</p>}
        </>
      ) : (
        <>
          <ExplorationChart
            spec={spec}
            viewKey={viewKey}
            options={options.length > 0 ? options : undefined}
          />
          <AddToFigure spec={spec} />
        </>
      )}
    </div>
  );
}

export function PlotsTab({ node }: { node: PipelineNode }) {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id);
  const { list: outputs } = useNodeOutputs(node.id);
  const mode = node.data.params?.["mode"];
  const sourceId = usePipeline((s) => s.edges.find((edge) => edge.target === node.id)?.source);
  const kinds = availablePlotKinds(node.data.blockId, mode, outputs);
  const tabKey =
    projectId === undefined ? undefined : `plots:${pipelineId ?? "default"}:${node.id}`;
  // `undefined`: the user has not chosen. Predictions have a chart of their own above, open already.
  const [{ choice }, setTabView] = usePersistentViewState(tabKey, {
    choice: undefined as PlotKind | null | undefined,
  });
  const first = kinds.includes("influence") ? null : (kinds[0] ?? null);
  const open = choice === undefined ? first : (kinds.find((kind) => kind === choice) ?? null);
  if (kinds.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {kinds.map((kind) => (
          <ChartToggle
            key={kind}
            pressed={kind === open}
            onClick={() => {
              setTabView({ choice: kind === open ? null : kind });
            }}
          >
            {t(`plots.exploration.kind.${kind}`, {
              defaultValue:
                kind === "pca_variance" ? "PCA explained variance" : kind.replaceAll("_", " "),
            })}
          </ChartToggle>
        ))}
      </div>
      {open !== null && (
        <Chart
          key={open}
          kind={open}
          mode={mode}
          outputs={outputs}
          sourceId={sourceId ?? ""}
          viewKey={tabKey === undefined ? undefined : `${tabKey}:${open}`}
        />
      )}
    </div>
  );
}
