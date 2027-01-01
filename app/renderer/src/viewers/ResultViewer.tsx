// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/ResultViewer.tsx — the one way to show a result (plan_phase7.md §9): give it
// payloads (live preview), a stored result, or a node whose stored outputs it fetches. With `full` a
// stored result gets the interactive plots: spectra with zoom, colours, mean ± SD, peaks and density,
// and predicted against measured with its residuals.
import type { TFunction } from "i18next";
import { lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { portLabel } from "@/canvas/connection";
import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import { repeatsInput } from "@/plots/selectedRows";
import { signalLabel } from "@/plots/units";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";

import { FigureViewer } from "./FigureViewer";
import { NumbersViewer } from "./NumbersViewer";
import { hasPredictions, type ResultSource } from "./payloads";
import { PlotViewer } from "./PlotViewer";
import { SpectraMiniViewer } from "./SpectraMiniViewer";
import { TableViewer } from "./TableViewer";
import { TextViewer } from "./TextViewer";
import type { ViewerPayload } from "./types";
import { useResultPayloads } from "./useResultPayloads";

const SpectraOutput = lazy(() =>
  import("@/plots/SpectraOutput").then((m) => ({ default: m.SpectraOutput })),
);
const ValidationPlots = lazy(() =>
  import("@/plots/ValidationPlots").then((m) => ({ default: m.ValidationPlots })),
);

function PayloadView({
  payload,
  dimmed,
  viewKey,
}: {
  payload: ViewerPayload;
  dimmed: boolean;
  viewKey?: string | undefined;
}) {
  switch (payload.kind) {
    case "numbers":
      return <NumbersViewer data={payload.data} viewKey={viewKey} />;
    case "table":
      return <TableViewer data={payload.data} viewKey={viewKey} />;
    case "spectra":
      return <SpectraMiniViewer data={payload.data} dimmed={dimmed} viewKey={viewKey} />;
    case "plot":
      return <PlotViewer data={payload.data} viewKey={viewKey} />;
    case "text":
      return <TextViewer data={payload.data} />;
    case "figure":
      return <FigureViewer figure={payload.data} viewKey={viewKey} />;
  }
}

function Payloads({
  payloads,
  dimmed = false,
  keyPrefix,
}: {
  payloads: readonly ViewerPayload[];
  dimmed?: boolean;
  keyPrefix?: string | undefined;
}) {
  if (payloads.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {payloads.map((payload, i) => (
        <PayloadView
          key={`${payload.kind}-${String(i)}`}
          payload={payload}
          dimmed={dimmed}
          viewKey={
            keyPrefix === undefined ? undefined : `${keyPrefix}:${payload.kind}:${String(i)}`
          }
        />
      ))}
    </div>
  );
}

function ErrorNote({ error }: { error: Error }) {
  const { t } = useTranslation();
  return (
    <p role="alert" className="text-state-error text-xs">
      {errorText(error, t)}
    </p>
  );
}

/** The interactive plot of a stored result, or `null` for a result without one. */
function fullPlot({ resultKey, portType, summary }: ResultSource, t: TFunction) {
  if (portType === "Spectra" && "axis" in summary) {
    const yLabel = signalLabel(summary.signal_unit, t);
    return <SpectraOutput resultKey={resultKey} xUnit={summary.axis.unit} yLabel={yLabel} />;
  }
  if ("metrics" in summary && hasPredictions(summary)) {
    return <ValidationPlots resultKey={resultKey} yUnit={summary.y_unit} />;
  }
  return null;
}

function SourceView({
  source,
  dimmed,
  full = false,
}: {
  source: ResultSource;
  dimmed?: boolean | undefined;
  full?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const plot = full ? fullPlot(source, t) : null;
  const { payloads, loading, error } = useResultPayloads(source, plot === null);
  const wait = t("viewers.loading", { defaultValue: "Loading the result…" });
  const isTable = (payload: ViewerPayload) => payload.kind === "table";
  const prefix = `viewer:${source.resultKey}`;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {error !== null && <ErrorNote error={error} />}
      <Payloads
        payloads={plot === null ? payloads : payloads.filter((p) => !isTable(p))}
        dimmed={dimmed}
        keyPrefix={prefix}
      />
      {plot !== null && (
        <>
          <Suspense fallback={<p className="text-muted-foreground text-xs">{wait}</p>}>
            {plot}
          </Suspense>
          <Payloads payloads={payloads.filter(isTable)} keyPrefix={prefix} />
        </>
      )}
      {loading && (
        <p role="status" className="text-muted-foreground text-xs">
          {wait}
        </p>
      )}
    </div>
  );
}

/** The engine sends only the port types of DATA_MODEL.md §4; its schema says just `string`. */
type NamedPort = Parameters<typeof portLabel>[0];

function NodeView({
  nodeId,
  dimmed,
  full,
}: {
  nodeId: string;
  dimmed?: boolean | undefined;
  full?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const { list, error, fetching } = useNodeOutputs(nodeId);
  const done = useRun((s) => s.nodes[nodeId]?.state === "done");
  const running = useRun((s) => s.hud.kind === "running");
  const params = usePipeline((s) => s.nodes.find((node) => node.id === nodeId)?.data.params);
  // `validate` lists nodes a change on the canvas made out of date (e.g. a rewired input).
  const listedStale = useProject((s) => s.checked?.staleNodes.includes(nodeId) === true);
  // A node is `done` before its run ends, and its new outputs are fetched only after that.
  const outdated = !done || listedStale || running || fetching || error !== null;

  if (list.length === 0) {
    if (error !== null) return <ErrorNote error={error} />;
    return (
      <p className="text-muted-foreground text-xs">
        {fetching
          ? t("viewers.loading", { defaultValue: "Loading the result…" })
          : t("viewers.not_run", { defaultValue: "Run this node to see its results." })}
      </p>
    );
  }
  // The merges of a tree are drawn as its dendrogram; as a table they are only row numbers. A
  // non-projection Model or Transform is still a real output and must not vanish beside siblings.
  const own = list.filter(
    ({ port_id: port }) => port !== "dendrogram" && !repeatsInput(port, params),
  );
  const shown = own.length > 0 ? own : list.slice(0, 1);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {error !== null && <ErrorNote error={error} />}
      {outdated && (
        <p role="status" className="text-muted-foreground text-xs">
          {t("viewers.outdated", {
            defaultValue: "These results may be out of date. Run the pipeline to update them.",
          })}
        </p>
      )}
      {shown.map((output) => {
        // The name the port has on the canvas, in the user's language.
        const name = portLabel(output as NamedPort, list as NamedPort[], t);
        return (
          // A group, not a landmark: a port can have the name of a section of the page ("model").
          <div key={output.port_id} role="group" aria-label={name} className="min-w-0">
            {shown.length > 1 && (
              <h3 className="text-muted-foreground mb-2 text-xs font-semibold">{name}</h3>
            )}
            <SourceView
              key={output.result_key}
              source={{
                resultKey: output.result_key,
                portType: output.port_type,
                summary: output.summary,
              }}
              dimmed={dimmed}
              full={full}
            />
          </div>
        );
      })}
    </div>
  );
}

export type ResultViewerProps = {
  /** A slow recalculation is under way: spectra stay on screen, pale (plan_phase7.md §8). */
  dimmed?: boolean;
  /** There is room for the interactive plots of a stored result. */
  full?: boolean;
} & (
  | { payload: ViewerPayload | readonly ViewerPayload[] }
  | { source: ResultSource }
  | { nodeId: string }
);

export function ResultViewer(props: ResultViewerProps) {
  if ("payload" in props) {
    const payloads = "kind" in props.payload ? [props.payload] : props.payload;
    return <Payloads payloads={payloads} dimmed={props.dimmed} />;
  }
  const { dimmed, full } = props;
  if ("source" in props) return <SourceView source={props.source} dimmed={dimmed} full={full} />;
  return <NodeView key={props.nodeId} nodeId={props.nodeId} dimmed={dimmed} full={full} />;
}
