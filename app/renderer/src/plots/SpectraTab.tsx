// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/SpectraTab.tsx — bottom-drawer "Spectra" tab (UI_GUIDE.md §5): the viewer for
// the one selected block's Spectra output (T4.08a).
import { useTranslation } from "react-i18next";

import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import { usePipeline } from "@/state/pipeline";

import { SpectraOutput } from "./SpectraOutput";
import { signalLabel } from "./units";

const TAB_WIDTH = 1200;

function Viewer({ nodeId }: { nodeId: string }) {
  const { t } = useTranslation();
  const out = useNodeOutputs(nodeId).list.find((o) => o.port_type === "Spectra");
  if (out === undefined) return <Hint text={t("plots.viewer.no_spectra")} />;
  return (
    <SpectraOutput
      key={out.result_key}
      resultKey={out.result_key}
      width={TAB_WIDTH}
      xUnit={"axis" in out.summary ? out.summary.axis.unit : "index"}
      yLabel={signalLabel("signal_unit" in out.summary ? out.summary.signal_unit : "", t)}
      yUnit={"signal_unit" in out.summary ? out.summary.signal_unit : ""}
    />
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
  return (
    <div className="p-2">
      {node === undefined ? (
        <Hint text={t("plots.viewer.no_spectra")} />
      ) : (
        <Viewer nodeId={node.id} />
      )}
    </div>
  );
}
