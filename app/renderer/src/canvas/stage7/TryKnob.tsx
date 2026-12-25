// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/TryKnob.tsx — the "+" of a step or a model: the settings it does not
// try values of yet (plan_phase7.md §6.3). It reads the block's settings, so it is drawn only once the
// node is pointed at or has the focus.
import { useTranslation } from "react-i18next";

import { resolvedValues } from "@/inspector/schema";
import { useBlockDetail } from "@/inspector/useBlockDetail";
import { paramLabel } from "@/panel/paramUi";
import { startTry, untried } from "@/panel/tryHelpers";
import { useInputFacts } from "@/panel/useInputFacts";
import { type PipelineNode, setPillView, usePills, usePipeline } from "@/state/pipeline";

import { AddKnob } from "./AddMenu";

export function TryKnob(props: {
  nodeId: string;
  data: PipelineNode["data"];
  name: string;
  onOpenChange?: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { nodeId, data } = props;
  const params = useBlockDetail(data.blockId).data?.params ?? [];
  const facts = useInputFacts(nodeId);
  const values = resolvedValues(params, data.params);
  const free = untried(params, values, data.tryParams);
  if (free.length === 0) return null;
  return (
    <AddKnob
      label={t("canvas.pill.add_try", {
        name: props.name,
        defaultValue: "Try several values in {{name}}",
      })}
      items={free.map((param) => ({ id: param.param_id, label: paramLabel(param, t) }))}
      onOpenChange={props.onOpenChange}
      onAdd={(paramId) => {
        const param = free.find((p) => p.param_id === paramId);
        const start = param === undefined ? null : startTry(param, values, facts);
        if (start === null) return;
        // The first pill of a node is shown, not only a rim of it.
        if (Object.keys(data.tryParams ?? {}).length === 0) setPillView(nodeId, "open");
        usePipeline.getState().setTryParam(nodeId, paramId, start);
        usePills.setState({ focus: { nodeId, pillId: paramId } });
      }}
    />
  );
}
