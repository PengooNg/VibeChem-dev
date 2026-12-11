import { Fragment } from "react";
import { useTranslation } from "react-i18next";

import { SpectraOutput } from "@/plots/SpectraOutput";
import { signalLabel } from "@/plots/units";
import { useRun } from "@/state/run";

import { ResultMetrics } from "./ResultMetrics";
import { useNodeOutputs } from "./useNodeOutputs";

const PREVIEW_WIDTH = 320;

interface OutputPreviewProps {
  nodeId: string;
}

export function OutputPreview({ nodeId }: OutputPreviewProps) {
  const { t } = useTranslation();
  const { ready, list } = useNodeOutputs(nodeId);
  const outdated = useRun((s) => s.nodes[nodeId]?.state !== "done");
  const spectraOut = list.find((o) => o.port_type === "Spectra");

  return (
    <section aria-label={t("inspector.output_title")} className="border-t pt-3">
      <h3 className="text-foreground mb-2 text-xs font-semibold">{t("inspector.output_title")}</h3>
      {!ready || list.length === 0 ? (
        <p className="text-muted-foreground text-xs">{t("inspector.output_empty")}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {list.map((out) => {
            const shape = "shape" in out.summary ? out.summary.shape : [];
            return (
              <Fragment key={out.port_id}>
                <div className="bg-surface-2 flex items-center justify-between rounded-sm border px-2 py-1 text-xs">
                  <span className="text-foreground font-medium">
                    {out.port_id} · <span className="text-muted-foreground">{out.port_type}</span>
                  </span>
                  {shape.length === 2 && (
                    <span className="text-muted-foreground font-mono tabular-nums">
                      {t("inspector.output_shape", { rows: shape[0] ?? 0, cols: shape[1] ?? 0 })}
                    </span>
                  )}
                </div>
                {"metrics" in out.summary && (
                  <ResultMetrics results={out.summary} outdated={outdated} />
                )}
              </Fragment>
            );
          })}
          {spectraOut !== undefined && (
            <div className="bg-surface rounded-md border p-2">
              <SpectraOutput
                key={spectraOut.result_key}
                resultKey={spectraOut.result_key}
                width={PREVIEW_WIDTH}
                xUnit={"axis" in spectraOut.summary ? spectraOut.summary.axis.unit : "index"}
                yLabel={signalLabel(
                  "signal_unit" in spectraOut.summary ? spectraOut.summary.signal_unit : "",
                  t,
                )}
                yUnit={"signal_unit" in spectraOut.summary ? spectraOut.summary.signal_unit : ""}
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
