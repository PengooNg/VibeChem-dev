// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/OutputPreview.tsx — output preview of the selected node (T4.04, T4.07):
// fetches `/nodes/{node_id}/outputs`, shows summary metadata and decodes `Spectra` previews via uPlot.
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import {
  decodeSpectra,
  getEngineConnection,
  request,
  requestArrow,
  type Spectra,
} from "@/api/client";
import { SpectraPlot } from "@/plots/SpectraPlot";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";

const PREVIEW_WIDTH = 320;

interface OutputPreviewProps {
  nodeId: string;
}

export function OutputPreview({ nodeId }: OutputPreviewProps) {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id);
  const stored = useRun((s) => s.nodes[nodeId]?.stored === true);

  const outputs = useQuery({
    queryKey: ["outputs", projectId, pipelineId, nodeId],
    enabled: stored && projectId !== undefined && pipelineId !== undefined,
    queryFn: async () =>
      request(
        await getEngineConnection(),
        "get",
        "/api/v1/projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/outputs",
        { path: { project_id: projectId ?? "", pipeline_id: pipelineId ?? "", node_id: nodeId } },
      ),
  });

  const list = outputs.data?.outputs ?? [];
  const spectraOut = list.find((o) => o.port_type === "Spectra");

  const spectra = useQuery({
    queryKey: ["preview", projectId, spectraOut?.result_key, PREVIEW_WIDTH],
    enabled: projectId !== undefined && spectraOut !== undefined,
    queryFn: async (): Promise<Spectra> =>
      decodeSpectra(
        await requestArrow(
          await getEngineConnection(),
          "get",
          "/api/v1/projects/{project_id}/results/{result_key}/preview",
          {
            path: { project_id: projectId ?? "", result_key: spectraOut?.result_key ?? "" },
            query: { view: "spectra", width: PREVIEW_WIDTH },
          },
        ),
      ),
  });

  return (
    <section aria-label={t("inspector.output_title")} className="border-t pt-3">
      <h3 className="text-foreground mb-2 text-xs font-semibold">{t("inspector.output_title")}</h3>
      {projectId === undefined || pipelineId === undefined || list.length === 0 ? (
        <p className="text-muted-foreground text-xs">{t("inspector.output_empty")}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {list.map((out) => {
            const shape = "shape" in out.summary ? out.summary.shape : [];
            return (
              <div
                key={out.port_id}
                className="bg-surface-2 flex items-center justify-between rounded-sm border px-2 py-1 text-xs"
              >
                <span className="text-foreground font-medium">
                  {out.port_id} · <span className="text-muted-foreground">{out.port_type}</span>
                </span>
                {shape.length === 2 && (
                  <span className="text-muted-foreground font-mono tabular-nums">
                    {t("inspector.output_shape", { rows: shape[0] ?? 0, cols: shape[1] ?? 0 })}
                  </span>
                )}
              </div>
            );
          })}
          {spectraOut !== undefined &&
            (spectra.isLoading ? (
              <p className="text-muted-foreground text-xs">{t("inspector.output_loading")}</p>
            ) : spectra.data !== undefined ? (
              <div className="bg-surface rounded-md border p-2">
                <SpectraPlot
                  spectra={spectra.data}
                  xLabel={t("plots.wavelength_nm")}
                  yLabel={spectraOut.port_id}
                />
              </div>
            ) : null)}
        </div>
      )}
    </section>
  );
}
