// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/SpectraOutput.tsx — the viewer for one result: fetches its `view=spectra`
// preview (lines or density) and keeps the mode switch (T4.08a). Used by the inspector and the Spectra tab.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  decodePreview,
  decodeSpectra,
  getEngineConnection,
  requestArrow,
  type Spectra,
  type SpectraPreview,
} from "@/api/client";
import { useProject } from "@/state/project";

import { MAX_LINES, SpectraViewer, type ViewerMode } from "./SpectraViewer";

const PREVIEW = "/api/v1/projects/{project_id}/results/{result_key}/preview" as const;

interface SpectraOutputProps {
  resultKey: string;
  /** Preview width in pixels (DATA_MODEL.md §2.8 `width`). */
  width: number;
  xUnit: string;
  yLabel: string;
  yUnit?: string;
  /** Rows drawn as lines over a density preview, e.g. `"0,3,10-19"`. */
  rows?: string;
}

export function SpectraOutput({
  resultKey,
  width,
  xUnit,
  yLabel,
  yUnit,
  rows: initialRows,
}: SpectraOutputProps) {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const [rows, setRows] = useState(initialRows ?? "");
  const [colorBy, setColorBy] = useState("");
  // Until the user picks one the engine decides by its own default (500 lines).
  const [mode, setMode] = useState<ViewerMode | undefined>(undefined);
  // `max_lines` forces the mode: the cap for lines, 1 for density (n > 1 always rasters).
  const maxLines = mode === undefined ? undefined : mode === "lines" ? MAX_LINES : 1;

  const preview = useQuery({
    queryKey: ["preview", projectId, resultKey, width, maxLines, rows, colorBy],
    enabled: projectId !== undefined,
    queryFn: async (): Promise<SpectraPreview> =>
      decodePreview(
        await requestArrow(await getEngineConnection(), "get", PREVIEW, {
          path: { project_id: projectId ?? "", result_key: resultKey },
          query: {
            view: "spectra",
            width,
            ...(rows === "" ? {} : { rows }),
            ...(colorBy === "" ? {} : { color_by: colorBy }),
            ...(maxLines === undefined ? {} : { max_lines: maxLines }),
          },
        }),
      ),
    // Keep the old chart while the other mode of the same result loads: no flash, no other block's data.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === resultKey ? previous : undefined,
  });
  const overlay = useQuery({
    queryKey: ["preview-rows", projectId, resultKey, width, rows || initialRows],
    enabled:
      projectId !== undefined &&
      (rows !== "" || (initialRows !== undefined && initialRows !== "")) &&
      preview.data?.mode === "density",
    queryFn: async (): Promise<Spectra> =>
      decodeSpectra(
        await requestArrow(await getEngineConnection(), "get", PREVIEW, {
          path: { project_id: projectId ?? "", result_key: resultKey },
          query: {
            view: "spectra",
            width,
            rows: rows || initialRows || "",
            max_lines: MAX_LINES,
          },
        }),
      ),
  });

  if (preview.data === undefined) {
    return (
      <p role={preview.isError ? "alert" : undefined} className="text-muted-foreground text-xs">
        {preview.isError ? t("plots.viewer.failed") : t("plots.viewer.loading")}
      </p>
    );
  }
  // A failed mode switch or rows request keeps the chart on screen and says so.
  const failed = preview.isError || overlay.isError;
  return (
    <>
      {failed && (
        <p role="alert" className="text-state-error mb-1 text-xs">
          {t("plots.viewer.failed")}
        </p>
      )}
      <SpectraViewer
        preview={preview.data}
        overlay={
          rows === "" && (initialRows === undefined || initialRows === "")
            ? undefined
            : overlay.data
        }
        xUnit={xUnit}
        yLabel={yLabel}
        {...(yUnit === undefined ? {} : { yUnit })}
        onModeChange={setMode}
        rows={rows}
        onRowsChange={setRows}
        colorBy={colorBy}
        onColorByChange={setColorBy}
      />
    </>
  );
}
