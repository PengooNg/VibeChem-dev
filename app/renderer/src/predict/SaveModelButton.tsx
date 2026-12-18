// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/predict/SaveModelButton.tsx — "Save model" action in the Inspector of an
// exportable model block (TASKS.md T6.13b; DATA_MODEL.md §2.9).
import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { Button } from "@/ui/Button";

import { fileBasename, saveModelPackage } from "./predictData";

interface SaveModelButtonProps {
  nodeId: string;
  suggestedName: string;
}

export function SaveModelButton({ nodeId, suggestedName }: SaveModelButtonProps) {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id);
  const save = useMutation({
    mutationFn: () => {
      if (projectId === undefined || pipelineId === undefined) {
        return Promise.resolve(null);
      }
      return saveModelPackage({
        projectId,
        pipelineId,
        nodeId,
        suggestedName,
        dialogTitle: t("predict.save_title"),
      });
    },
  });

  return (
    <div className="flex flex-col gap-1.5 border-b pb-3">
      <div className="flex items-center gap-2">
        <Button
          disabled={projectId === undefined || pipelineId === undefined || save.isPending}
          onClick={() => {
            save.mutate();
          }}
        >
          <Download aria-hidden size={14} />
          <span>{save.isPending ? t("predict.saving_model") : t("predict.save_model")}</span>
        </Button>
      </div>
      {save.data !== undefined && save.data !== null && (
        <p role="status" className="text-muted-foreground text-xs">
          {t("predict.saved_model", { file: fileBasename(save.data) })}
        </p>
      )}
      {save.error !== null && (
        <p role="alert" className="text-state-error text-xs">
          {errorText(save.error, t)}
        </p>
      )}
    </div>
  );
}
