// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/SpectraTab.tsx — bottom-drawer "Spectra" tab (UI_GUIDE.md §5): the viewer for
// the selected block's Spectra outputs, with a picker when it has several (T4.08a, T6.11b).
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import { usePipeline } from "@/state/pipeline";

import { SpectraOutput } from "./SpectraOutput";
import { signalLabel } from "./units";

function Viewer({ nodeId, width }: { nodeId: string; width: number }) {
  const { t } = useTranslation();
  const outputs = useNodeOutputs(nodeId).list.filter((o) => o.port_type === "Spectra");
  const [portId, setPortId] = useState<string | undefined>(undefined);
  const out = outputs.find((o) => o.port_id === portId) ?? outputs[0];
  if (out === undefined) return <Hint text={t("plots.viewer.no_spectra")} />;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {outputs.length > 1 && (
        <label className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">{t("plots.viewer.output_picker")}</span>
          <select
            value={out.port_id}
            onChange={(event) => {
              setPortId(event.target.value);
            }}
            className="bg-surface-2 text-foreground focus-visible:outline-focus h-8 cursor-default rounded-md border px-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {outputs.map((o) => (
              <option key={o.port_id} value={o.port_id}>
                {o.port_id}
              </option>
            ))}
          </select>
        </label>
      )}
      <SpectraOutput
        key={out.result_key}
        resultKey={out.result_key}
        width={width}
        xUnit={"axis" in out.summary ? out.summary.axis.unit : "index"}
        yLabel={signalLabel("signal_unit" in out.summary ? out.summary.signal_unit : "", t)}
        yUnit={"signal_unit" in out.summary ? out.summary.signal_unit : ""}
      />
    </div>
  );
}

function Hint({ text }: { text: string }) {
  return (
    <p className="text-muted-foreground flex h-36 items-center justify-center text-xs">{text}</p>
  );
}

export function SpectraTab() {
  const { t } = useTranslation();
  const nodes = usePipeline((s) => s.nodes);
  const selected = nodes.filter((n) => n.selected === true);
  const node = selected.length === 1 ? selected[0] : undefined;
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // The drawer follows the window (UI_GUIDE §0.1): no fixed width, the viewer gets the measured one.
  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    // The observer reports the current size as soon as it observes the element.
    const observer = new ResizeObserver(() => {
      setWidth(element.clientWidth);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <div ref={container} className="w-full min-w-0 flex-1 p-2">
      {node === undefined ? (
        <Hint text={t("plots.viewer.no_spectra")} />
      ) : (
        <Viewer key={node.id} nodeId={node.id} width={width} />
      )}
    </div>
  );
}
