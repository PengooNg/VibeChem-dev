import { Fragment } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { SpectraOutput } from "@/plots/SpectraOutput";
import { signalLabel } from "@/plots/units";
import { ValidationPlots } from "@/plots/ValidationPlots";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";

import { ResultMetrics } from "./ResultMetrics";
import { useNodeOutputs } from "./useNodeOutputs";

const PREVIEW_WIDTH = 320;

interface OutputPreviewProps {
  nodeId: string;
  /** `"top"` puts results above the parameter form (R116 a: validation metrics visible without scrolling). */
  position?: "top" | "bottom";
}

export function OutputPreview({ nodeId, position = "bottom" }: OutputPreviewProps) {
  const { t } = useTranslation();
  const { ready, list, error, fetching } = useNodeOutputs(nodeId);
  const done = useRun((s) => s.nodes[nodeId]?.state === "done");
  const running = useRun((s) => s.hud.kind === "running");
  // `validate` lists nodes a change on the canvas made out of date (e.g. a rewired input).
  const listedStale = useProject((s) => s.checked?.staleNodes.includes(nodeId) === true);
  // A node is `done` before its run ends, and its new outputs are fetched only after that.
  const outdated = !done || listedStale || running || fetching || error !== null;
  const spectraOut = list.find((o) => o.port_type === "Spectra");

  return (
    <section
      aria-label={t("inspector.output_title")}
      className={position === "top" ? "border-b pb-3" : "border-t pt-3"}
    >
      <h3 className="text-foreground mb-2 text-xs font-semibold">{t("inspector.output_title")}</h3>
      {error !== null && (
        <p role="alert" className="text-state-error mb-2 text-xs">
          {errorText(error, t)}
        </p>
      )}
      {!ready || list.length === 0 ? (
        error === null && (
          <p className="text-muted-foreground text-xs">{t("inspector.output_empty")}</p>
        )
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
                  <>
                    <ResultMetrics results={out.summary} outdated={outdated} />
                    {/* `rmsecv` (CV) or `rmsep` (test set): both get the quick scatter buttons (T6.10b). */}
                    {("rmsecv" in out.summary.metrics || "rmsep" in out.summary.metrics) && (
                      <ValidationPlots
                        key={`${nodeId}:${out.port_id}`}
                        resultKey={out.result_key}
                        yUnit={out.summary.y_unit}
                      />
                    )}
                  </>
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
