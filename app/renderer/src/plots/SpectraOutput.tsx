// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/SpectraOutput.tsx — the viewer for one result: fetches its `view=spectra`
// preview (lines or density) and the `view=table` row metadata, and keeps the mode switch and the
// colour-by variable (T4.08a, T6.11b). Used by the inspector and the Spectra tab.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  decodeArrowTable,
  decodePreview,
  decodeSpectra,
  getEngineConnection,
  requestArrow,
  type Spectra,
  type SpectraPreview,
} from "@/api/client";
import { useProject } from "@/state/project";
import { columnLabel } from "@/viewers/columns";

import { compactRows, rowMeta } from "./spectraStats";
import { MAX_LINES, SpectraViewer, type ViewerMode } from "./SpectraViewer";

const PREVIEW = "/api/v1/projects/{project_id}/results/{result_key}/preview" as const;
/** Width asked for when the container cannot be measured yet (DATA_MODEL.md §2.8 default). */
const DEFAULT_WIDTH = 1200;
const MIN_WIDTH = 64;
const MAX_WIDTH = 4096;

/** A multiple of 64 px inside the engine's range, so a resize asks for a new preview only now and then. */
function quantize(width: number): number {
  const stepped = Math.round(width / MIN_WIDTH) * MIN_WIDTH;
  return Math.min(Math.max(stepped, MIN_WIDTH), MAX_WIDTH);
}

interface SpectraOutputProps {
  resultKey: string;
  /** Preview width in pixels, or `"auto"` to follow the container (DATA_MODEL.md §2.8 `width`). */
  width?: number | "auto";
  xUnit: string;
  yLabel: string;
  yUnit?: string;
  /** Rows drawn as lines over a density preview, e.g. `"0,3,10-19"`; without it the selection is used. */
  rows?: string;
}

export function SpectraOutput({
  resultKey,
  width = "auto",
  xUnit,
  yLabel,
  yUnit,
  rows,
}: SpectraOutputProps) {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const container = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(0);
  // Until the user picks one the engine decides by its own default (500 lines).
  const [mode, setMode] = useState<ViewerMode | undefined>(undefined);
  const [colourBy, setColourBy] = useState<string | undefined>(undefined);
  const [selectedRows, setSelectedRows] = useState<number[]>([]);
  // `max_lines` forces the mode: the cap for lines, 1 for density (n > 1 always rasters).
  const maxLines = mode === undefined ? undefined : mode === "lines" ? MAX_LINES : 1;

  useEffect(() => {
    const element = container.current;
    if (element === null) return;
    // The observer reports the current size as soon as it observes the element.
    const observer = new ResizeObserver(() => {
      setMeasured(element.clientWidth);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const fallback = typeof width === "number" && width > 0 ? width : DEFAULT_WIDTH;
  // Twice the pixels it is drawn on, so there is still detail to see after zooming in.
  const requestWidth = quantize(2 * (measured > 0 ? measured : fallback));
  const selection = rows ?? compactRows(selectedRows);

  const preview = useQuery({
    queryKey: ["preview", projectId, resultKey, requestWidth, maxLines],
    enabled: projectId !== undefined,
    queryFn: async (): Promise<SpectraPreview> =>
      decodePreview(
        await requestArrow(await getEngineConnection(), "get", PREVIEW, {
          path: { project_id: projectId ?? "", result_key: resultKey },
          query: {
            view: "spectra",
            width: requestWidth,
            ...(maxLines === undefined ? {} : { max_lines: maxLines }),
          },
        }),
      ),
    // Keep the old chart while the other mode of the same result loads: no flash, no other block's data.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === resultKey ? previous : undefined,
  });
  const overlay = useQuery({
    queryKey: ["preview-rows", projectId, resultKey, requestWidth, selection],
    enabled: projectId !== undefined && selection !== "" && preview.data?.mode === "density",
    queryFn: async (): Promise<Spectra> =>
      decodeSpectra(
        await requestArrow(await getEngineConnection(), "get", PREVIEW, {
          path: { project_id: projectId ?? "", result_key: resultKey },
          query: { view: "spectra", width: requestWidth, rows: selection, max_lines: MAX_LINES },
        }),
      ),
  });
  const table = useQuery({
    queryKey: ["preview-table", projectId, resultKey],
    enabled: projectId !== undefined,
    queryFn: async () =>
      decodeArrowTable(
        await requestArrow(await getEngineConnection(), "get", PREVIEW, {
          path: { project_id: projectId ?? "", result_key: resultKey },
          query: { view: "table" },
        }),
      ),
  });
  const meta = useMemo(
    () => (table.data === undefined ? undefined : rowMeta(table.data)),
    [table.data],
  );

  // A failed mode switch, rows or metadata request keeps the chart on screen and says so.
  const failed = preview.isError || overlay.isError || table.isError;
  return (
    <div ref={container} className="flex min-w-0 flex-col gap-1.5">
      {preview.data === undefined ? (
        <p role={preview.isError ? "alert" : undefined} className="text-muted-foreground text-xs">
          {preview.isError ? t("plots.viewer.failed") : t("plots.viewer.loading")}
        </p>
      ) : (
        <>
          {failed && (
            <p role="alert" className="text-state-error mb-1 text-xs">
              {t("plots.viewer.failed")}
            </p>
          )}
          {(meta?.variables.length ?? 0) > 0 && (
            <label className="flex items-center gap-1 text-xs">
              <span className="text-muted-foreground">{t("plots.viewer.colour_by")}</span>
              <select
                value={colourBy ?? ""}
                onChange={(event) => {
                  setColourBy(event.target.value === "" ? undefined : event.target.value);
                }}
                className="bg-surface-2 text-foreground focus-visible:outline-focus h-8 cursor-default rounded-md border px-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <option value="">{t("plots.viewer.colour_none")}</option>
                {(meta?.variables ?? []).map((variable) => (
                  <option key={variable.name} value={variable.name}>
                    {columnLabel(variable.name, false, t)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <SpectraViewer
            preview={preview.data}
            overlay={selection === "" ? undefined : overlay.data}
            xUnit={xUnit}
            yLabel={yLabel}
            {...(yUnit === undefined ? {} : { yUnit })}
            {...(meta === undefined ? {} : { meta })}
            {...(colourBy === undefined ? {} : { colourBy })}
            selectedRows={selectedRows}
            onSelectedRowsChange={setSelectedRows}
            onModeChange={setMode}
          />
        </>
      )}
    </div>
  );
}
