// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/SpectraTab.tsx — bottom-drawer "Spectra" tab (UI_GUIDE.md §5): the viewer for
// the one selected block's Spectra output (T4.08a).
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import { usePipeline } from "@/state/pipeline";

import { SpectraOutput } from "./SpectraOutput";
import { signalLabel } from "./units";

function Viewer({ nodeId, width }: { nodeId: string; width: number }) {
  const { t } = useTranslation();
  const outputs = useNodeOutputs(nodeId).list.filter((o) => o.port_type === "Spectra");
  const [outputIndex, setOutputIndex] = useState(0);
  if (outputs.length === 0) return <Hint text={t("plots.viewer.no_spectra")} />;
  const out = outputs[Math.min(outputIndex, outputs.length - 1)];
  if (out === undefined) return <Hint text={t("plots.viewer.no_spectra")} />;
  return (
    <div className="flex flex-col gap-2">
      {outputs.length > 1 && (
        <label className="flex items-center gap-2 text-xs">
          <span>{t("plots.viewer.output")}</span>
          <select
            aria-label={t("plots.viewer.output")}
            value={outputIndex}
            onChange={(event) => setOutputIndex(Number(event.target.value))}
            className="border-border bg-surface h-8 min-w-40 rounded-md border px-2"
          >
            {outputs.map((item, index) => (
              <option key={item.result_key} value={index}>
                {item.port_id}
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
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1200);
  const selected = nodes.filter((n) => n.selected === true);
  const node = selected.length === 1 ? selected[0] : undefined;
  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setWidth(Math.min(4096, Math.max(64, element.clientWidth)));
    });
    observer.observe(element);
    setWidth(Math.min(4096, Math.max(64, element.clientWidth || 1200)));
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={host} className="w-full p-2">
      {node === undefined ? (
        <Hint text={t("plots.viewer.no_spectra")} />
      ) : (
        <Viewer key={node.id} nodeId={node.id} width={width} />
      )}
    </div>
  );
}
