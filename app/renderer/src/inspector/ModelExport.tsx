// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/ModelExport.tsx — "Save model" for every model block: the button where
// the engine can package the model, and a disabled one where it refuses (R138, DC-03).
import { Download } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { EXPORTABLE_MODEL_BLOCKS } from "@/predict/predictData";
import { SaveModelButton } from "@/predict/SaveModelButton";
import { Button } from "@/ui/Button";

/** The engine packages it too (`EXPORTABLE_MODELS`, formats/package.py); predict/ does not list it. */
const PLSDA = "model.plsda";
/** No single T² and Q limit in a score space, so the engine refuses a package (DC-03). */
const NOT_EXPORTABLE = new Set(
  ["ridge", "lasso", "elastic_net", "lda", "qda", "pca_lda", "knn", "simca"].map(
    (name) => `model.${name}`,
  ),
);

export function ModelExport({
  blockId,
  nodeId,
  suggestedName,
}: {
  blockId: string;
  nodeId: string;
  suggestedName: string;
}) {
  const { t } = useTranslation();
  const why = useId();
  if (EXPORTABLE_MODEL_BLOCKS.has(blockId) || blockId === PLSDA) {
    return <SaveModelButton nodeId={nodeId} suggestedName={suggestedName} />;
  }
  if (!NOT_EXPORTABLE.has(blockId)) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b pb-3">
      <Button disabled aria-describedby={why}>
        <Download aria-hidden size={14} />
        <span>{t("predict.save_model")}</span>
      </Button>
      {/* In words beside it: a disabled button takes neither focus nor, everywhere, a tooltip. */}
      <span id={why} className="text-muted-foreground text-xs">
        {t("topbar.not_available")}
      </span>
    </div>
  );
}
