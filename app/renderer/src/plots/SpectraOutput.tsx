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
import { usePersistentViewState } from "@/state/viewState";
import { Select } from "@/ui/Select";
import { columnLabel } from "@/viewers/columns";

import { type PaletteName, palettesForKind, resolveSpectraPalette } from "./palette";
import { compactRows, rowMeta } from "./spectraStats";
import { usePlotSelection } from "./selectedRows";
import { MAX_LINES, SpectraViewer, type ViewerMode } from "./SpectraViewer";

const PREVIEW = "/api/v1/projects/{project_id}/results/{result_key}/preview" as const;
/** Width asked for when the container cannot be measured yet (DATA_MODEL.md §2.8 default). */
const DEFAULT_WIDTH = 1200;
/** Previews are large, and each width and each brushed selection has its own: unused ones go soon. */
const PREVIEW_GC_MS = 30_000;
const MIN_WIDTH = 64;
const MAX_WIDTH = 4096;
/** Display resolutions offered besides "auto" (DATA_MODEL.md §2.8 `width` 64–4096). */
const RESOLUTIONS = [512, 1024, 2048] as const;

const PALETTE_LABELS: Record<PaletteName, string> = {
  viridis: "Viridis",
  plasma: "Plasma",
  cividis: "Cividis",
  rdbu: "RdBu",
  okabe_ito: "Okabe–Ito",
  tableau10: "Tableau 10",
  greys: "Greys",
};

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
  /** Optional listener notified when the colour-by palette changes. */
  onPaletteChange?: (palette: PaletteName) => void;
}

export function SpectraOutput({
  resultKey,
  width = "auto",
  xUnit,
  yLabel,
  yUnit,
  rows,
  onPaletteChange,
}: SpectraOutputProps) {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const container = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(0);
  // Until the user picks one the engine decides by its own default (500 lines).
  const [view, setView] = usePersistentViewState(
    projectId === undefined ? undefined : `spectra-output:${resultKey}`,
    {
      mode: undefined as ViewerMode | undefined,
      resolution: "auto" as number | "auto",
      colourBy: undefined as string | undefined,
      paletteChoice: null as { variable: string; palette: PaletteName } | null,
    },
  );
  const { mode, resolution, colourBy, paletteChoice } = view;
  const [ownRows, setOwnRows] = useState<number[]>([]);
  const shared = usePlotSelection();
  const selectedRows = shared?.rows ?? ownRows;
  const setSelectedRows = (next: number[]) => {
    if (shared !== null) shared.select(next);
    else setOwnRows(next);
  };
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
  const automatic = quantize(2 * (measured > 0 ? measured : fallback));
  const requestWidth = resolution === "auto" ? automatic : resolution;
  const selection = rows ?? compactRows(selectedRows);

  const preview = useQuery({
    queryKey: ["preview", projectId, resultKey, requestWidth, maxLines],
    enabled: projectId !== undefined,
    staleTime: Infinity, // a result never changes under its key
    gcTime: PREVIEW_GC_MS,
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
    staleTime: Infinity,
    gcTime: PREVIEW_GC_MS,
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
    staleTime: Infinity,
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
  const selectedVariable = useMemo(
    () => meta?.variables.find((variable) => variable.name === colourBy),
    [meta, colourBy],
  );
  const palette = resolveSpectraPalette(
    selectedVariable?.kind,
    colourBy !== undefined && paletteChoice?.variable === colourBy
      ? paletteChoice.palette
      : undefined,
  );

  // A failed mode switch, rows or metadata request keeps the chart on screen and says so.
  const failed = preview.isError || overlay.isError || table.isError;
  return (
    <div
      ref={container}
      data-palette={colourBy === undefined ? undefined : palette}
      className="flex min-w-0 flex-col gap-1.5"
    >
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
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {(meta?.variables.length ?? 0) > 0 && (
              <label className="flex items-center gap-1 text-xs">
                <span className="text-muted-foreground">{t("plots.viewer.colour_by")}</span>
                <Select
                  value={colourBy ?? ""}
                  onChange={(event) => {
                    const next = event.target.value === "" ? undefined : event.target.value;
                    setView({ colourBy: next });
                    if (next !== undefined) {
                      const nextVar = meta?.variables.find((variable) => variable.name === next);
                      onPaletteChange?.(resolveSpectraPalette(nextVar?.kind));
                    }
                  }}
                >
                  <option value="">{t("plots.viewer.colour_none")}</option>
                  {(meta?.variables ?? []).map((variable) => (
                    <option key={variable.name} value={variable.name}>
                      {columnLabel(variable.name, false, t)}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {colourBy !== undefined && (
              <label className="flex items-center gap-1 text-xs">
                <span className="text-muted-foreground">
                  {t("plots.viewer.palette", { defaultValue: "Palette" })}
                </span>
                <Select
                  value={palette}
                  onChange={(event) => {
                    const next = event.target.value as PaletteName;
                    setView({ paletteChoice: { variable: colourBy, palette: next } });
                    onPaletteChange?.(next);
                  }}
                >
                  {palettesForKind(selectedVariable?.kind).map((name) => (
                    <option key={name} value={name}>
                      {t(`plots.viewer.palettes.${name}`, {
                        defaultValue: PALETTE_LABELS[name],
                      })}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <label className="flex items-center gap-1 text-xs">
              <span className="text-muted-foreground">
                {t("plots.viewer.resolution", { defaultValue: "Display resolution" })}
              </span>
              <Select
                value={resolution === "auto" ? "auto" : String(resolution)}
                onChange={(event) => {
                  setView({
                    resolution: event.target.value === "auto" ? "auto" : Number(event.target.value),
                  });
                }}
              >
                <option value="auto">
                  {t("plots.viewer.resolution_auto", { defaultValue: "Auto" })}
                </option>
                {RESOLUTIONS.map((value) => (
                  <option key={value} value={String(value)}>
                    {value}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          <SpectraViewer
            preview={preview.data}
            overlay={selection === "" ? undefined : overlay.data}
            xUnit={xUnit}
            yLabel={yLabel}
            viewKey={projectId === undefined ? undefined : `viewer:${resultKey}`}
            {...(yUnit === undefined ? {} : { yUnit })}
            {...(meta === undefined ? {} : { meta })}
            {...(colourBy === undefined ? {} : { colourBy, palette })}
            selectedRows={selectedRows}
            onSelectedRowsChange={setSelectedRows}
            onModeChange={(nextMode) => {
              setView({ mode: nextMode });
            }}
          />
        </>
      )}
    </div>
  );
}
