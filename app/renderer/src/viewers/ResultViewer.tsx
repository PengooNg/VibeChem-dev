// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/ResultViewer.tsx — the one way to show a result (plan_phase7.md §9): give it
// payloads (live preview), a stored result, or a node whose stored outputs it fetches.
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { portLabel } from "@/canvas/connection";
import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";

import { FigureViewer } from "./FigureViewer";
import { NumbersViewer } from "./NumbersViewer";
import type { ResultSource } from "./payloads";
import { PlotViewer } from "./PlotViewer";
import { SpectraMiniViewer } from "./SpectraMiniViewer";
import { TableViewer } from "./TableViewer";
import { TextViewer } from "./TextViewer";
import type { ViewerPayload } from "./types";
import { useResultPayloads } from "./useResultPayloads";

function PayloadView({ payload, dimmed }: { payload: ViewerPayload; dimmed: boolean }) {
  switch (payload.kind) {
    case "numbers":
      return <NumbersViewer data={payload.data} />;
    case "table":
      return <TableViewer data={payload.data} />;
    case "spectra":
      return <SpectraMiniViewer data={payload.data} dimmed={dimmed} />;
    case "plot":
      return <PlotViewer data={payload.data} />;
    case "text":
      return <TextViewer data={payload.data} />;
    case "figure":
      return <FigureViewer figure={payload.data} />;
  }
}

function Payloads({
  payloads,
  dimmed = false,
}: {
  payloads: readonly ViewerPayload[];
  dimmed?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {payloads.map((payload, i) => (
        <PayloadView key={`${payload.kind}-${String(i)}`} payload={payload} dimmed={dimmed} />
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

function SourceView({ source, dimmed }: { source: ResultSource; dimmed?: boolean }) {
  const { t } = useTranslation();
  const { payloads, loading, error } = useResultPayloads(source);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {error !== null && <ErrorNote error={error} />}
      <Payloads payloads={payloads} dimmed={dimmed} />
      {loading && (
        <p role="status" className="text-muted-foreground text-xs">
          {t("viewers.loading", { defaultValue: "Loading the result…" })}
        </p>
      )}
    </div>
  );
}

/** The engine sends only the port types of DATA_MODEL.md §4; its schema says just `string`. */
type NamedPort = Parameters<typeof portLabel>[0];

function NodeView({ nodeId, dimmed }: { nodeId: string; dimmed?: boolean }) {
  const { t } = useTranslation();
  const { list, error, fetching } = useNodeOutputs(nodeId);
  const done = useRun((s) => s.nodes[nodeId]?.state === "done");
  const running = useRun((s) => s.hud.kind === "running");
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
          : t("viewers.not_run", { defaultValue: "Run this block to see its results." })}
      </p>
    );
  }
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
      {list.map((output) => {
        // The name the port has on the canvas, in the user's language.
        const name = portLabel(output as NamedPort, list as NamedPort[], t);
        return (
          // A group, not a landmark: a port can have the name of a section of the page ("model").
          <div key={output.port_id} role="group" aria-label={name} className="min-w-0">
            {list.length > 1 && (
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
  if ("source" in props) return <SourceView source={props.source} dimmed={props.dimmed} />;
  return <NodeView key={props.nodeId} nodeId={props.nodeId} dimmed={props.dimmed} />;
}
