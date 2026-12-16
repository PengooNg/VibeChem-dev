// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/PlotsTab.tsx — bottom-drawer exploration plots for the one selected node.
// Every view reads stored engine results; no example or renderer-generated scientific data is used.
import { useQuery } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import {
  decodeArrowTable,
  getEngineConnection,
  request,
  requestArrow,
  type DecodedTable,
} from "@/api/client";
import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";

import { DendrogramCanvas } from "./DendrogramCanvas";
import { ExplorationChart } from "./ExplorationChart";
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
import { HeatmapCanvas } from "./HeatmapCanvas";
import { availablePlotKinds, isTableOutput, outputPort } from "./plotAvailability";

const RESULT = "/api/v1/projects/{project_id}/results/{result_key}" as const;
const DATA = "/api/v1/projects/{project_id}/results/{result_key}/data" as const;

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

function Workspace({ nodeId, blockId, mode }: { nodeId: string; blockId: string; mode: unknown }) {
  const { t } = useTranslation();
  const projectId = useProject((state) => state.project?.project_id);
  const { list: outputs } = useNodeOutputs(nodeId);
  const available = availablePlotKinds(blockId, mode, outputs);
  const [kindChoice, setKindChoice] = useState<PlotKind | null>(null);
  const kind = kindChoice !== null && available.includes(kindChoice) ? kindChoice : available[0];
  const [xChoice, setXChoice] = useState<string | null>(null);
  const [yChoice, setYChoice] = useState<string | null>(null);
  const [groupChoice, setGroupChoice] = useState<string | null | undefined>(undefined);
  const [colourChoice, setColourChoice] = useState<string | null>(null);
  const [pcXChoice, setPcXChoice] = useState<number | null>(null);
  const [pcYChoice, setPcYChoice] = useState<number | null>(null);

  const tables = outputs.filter(isTableOutput);
  const scores = outputPort(outputs, "scores") ?? tables[0];
  const model =
    outputPort(outputs, "model") ?? outputs.find((output) => output.port_type === "Model");
  const clusters = outputPort(outputs, "clusters");
  const dendrogram = outputPort(outputs, "dendrogram");
  const general =
    blockId === "explore.pca" ? scores : blockId === "explore.hierarchical" ? clusters : tables[0];
  const mainOutput =
    kind === "dendrogram"
      ? dendrogram
      : kind === "pca_loadings" || kind === "pca_variance"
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

  if (available.length === 0 || kind === undefined)
    return <Hint text={t("plots.exploration.no_outputs")} />;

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

  const loading =
    (mainOutput !== undefined && main.isPending) ||
    (needsLoadings && loadings.isPending) ||
    (needsClusters && clusterTable.isPending) ||
    (needsProjection && projectionResult.isPending);
  const failed =
    (mainOutput !== undefined && main.isError) ||
    (needsLoadings && loadings.isError) ||
    (needsClusters && clusterTable.isError) ||
    (needsProjection && projectionResult.isError);
  const projection = projectionResult.data;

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
          <ExplorationChart spec={correlationSpectrumSpec(table, t)} />
        );
    } else if (kind === "pca_variance" && projection != null) {
      plot =
        projection.n_components === 0 ? (
          <Hint text={t("plots.exploration.empty")} />
        ) : (
          <ExplorationChart spec={pcaVarianceSpec(projection, t)} />
        );
    } else if (kind === "pca_loadings" && loadings.data !== undefined && projection != null) {
      plot =
        loadings.data.numRows === 0 ? (
          <Hint text={t("plots.exploration.empty")} />
        ) : (
          <ExplorationChart spec={pcaLoadingsSpec(loadings.data, projection, pcX, t)} />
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
          <ExplorationChart spec={pcaBiplotSpec(table, loadings.data, projection, pcX, pcY, t)} />
        );
    } else if (kind === "pca_scores" && table !== undefined && projection != null) {
      plot =
        table.numRows === 0 ? (
          <Hint text={t("plots.exploration.empty")} />
        ) : (
          <ExplorationChart spec={pcaScoresSpec(table, projection, pcX, pcY, t)} />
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
          <ExplorationChart
            spec={generalChartSpec(kind, table, { x, y, group, colour: colourChoice }, unitFor, t)}
          />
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

export function PlotsTab() {
  const { t } = useTranslation();
  const nodes = usePipeline((state) => state.nodes);
  const selected = nodes.filter((node) => node.selected === true);
  const node = selected.length === 1 ? selected[0] : undefined;
  if (node === undefined) return <Hint text={t("plots.exploration.no_selection")} />;
  return (
    <Workspace
      key={node.id}
      nodeId={node.id}
      blockId={node.data.blockId}
      mode={node.data.params?.["mode"]}
    />
  );
}
