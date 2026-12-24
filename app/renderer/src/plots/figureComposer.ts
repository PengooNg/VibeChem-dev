// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/figureComposer.ts — pure state, live preflight and export helpers for
// the T6.12b figure composer (DATA_MODEL.md §2.9; figures.py is the strict wire contract).
import { create } from "zustand";

import { getEngineConnection, request, type Schemas } from "@/api/client";
import { pollExport } from "@/api/exportPoll";

// The one editable publisher table: the engine reads the same file (figures.py).
import presetData from "../../../../packages/engine/src/vibechem_engine/journal_presets.json";
import type { ExplorationChartSpec } from "./explorationCharts";

export type FigureTemplate = "single" | "one_and_half" | "double" | "custom";
export type FigureFormat = "tiff" | "pdf" | "eps" | "svg" | "png";

export type PanelLetterStyle = "a" | "A" | "(a)";
export type JournalColumn = "one" | "middle" | "two";

/** One publisher of `journal_presets.json`; null = the publisher states no value. */
export interface JournalPreset {
  label: string;
  unconfirmed: boolean;
  source: string | null;
  verified_date: string | null;
  widths_mm: Record<JournalColumn, number | null>;
  max_height_mm: number | null;
  text_pt_min: number | null;
  dpi: Record<string, number>;
}

export const GENERIC_JOURNAL = "generic";
export const JOURNAL_COLUMNS: JournalColumn[] = ["one", "middle", "two"];
export const JOURNAL_PRESETS: Record<string, JournalPreset> = presetData;

export interface FigureSeries {
  x: number[];
  y: number[];
  label?: string | null;
}

export interface FigurePanel {
  id: string;
  kind: "line" | "scatter";
  series: FigureSeries[];
  x_label?: string | null;
  y_label?: string | null;
  title?: string | null;
  invert_x: boolean;
}

export type FigureWarning = "FONT_BELOW_6PT" | "DPI_BELOW_300" | "FILE_SIZE_ABOVE_LIMIT";

/** A size limit of the chosen journal that the figure breaks, at the size it prints (pt or mm). */
export interface JournalWarning {
  code: "TEXT_BELOW_MIN" | "HEIGHT_ABOVE_MAX";
  value: number;
  limit: number;
}

export interface LivePreflight {
  widthMm: number;
  heightMm: number;
  widthPx: number;
  heightPx: number;
  dpi: number;
  minFontPt: number;
  columns: number;
  rows: number;
  warnings: FigureWarning[];
}

export interface FigureLastExport {
  format: FigureFormat;
  outputPath: string;
  fileSizeBytes: number;
  warnings: string[];
}

export const TEMPLATE_WIDTHS_MM: Record<Exclude<FigureTemplate, "custom">, number> = {
  single: 85,
  one_and_half: 130,
  double: 180,
};

export const MAX_FIGURE_PANELS = 12;
export const MAX_PANEL_SERIES = 12;

const GENERIC_TEMPLATES: Record<JournalColumn, Exclude<FigureTemplate, "custom">> = {
  one: "single",
  middle: "one_and_half",
  two: "double",
};

const DEFAULT_TEXT_PT_MIN = 6;
const MAX_COLUMNS = 4;

/** Best formats for plots (`vector`) or images and spectral maps (`raster`), as in figures.py. */
export const RECOMMENDED_FORMATS: Record<"vector" | "raster", FigureFormat[]> = {
  vector: ["pdf", "svg"],
  raster: ["tiff", "png"],
};

export const FIGURE_TEMPLATE_LABEL_KEYS: Record<FigureTemplate, string> = {
  single: "plots.figure.templates.single",
  one_and_half: "plots.figure.templates.one_and_half",
  double: "plots.figure.templates.double",
  custom: "plots.figure.templates.custom",
};

export const FIGURE_WARNING_MESSAGE_KEYS: Record<FigureWarning, string> = {
  FONT_BELOW_6PT: "plots.figure.warnings.FONT_BELOW_6PT",
  DPI_BELOW_300: "plots.figure.warnings.DPI_BELOW_300",
  FILE_SIZE_ABOVE_LIMIT: "plots.figure.warnings.FILE_SIZE_ABOVE_LIMIT",
};

export const FIGURE_I18N_KEYS = {
  tab: "drawer.figure",
  add_to_figure: "plots.exploration.add_to_figure",
  title: "plots.figure.title",
  empty: "plots.figure.empty",
  template: "plots.figure.template",
  width: "plots.figure.width",
  height: "plots.figure.height",
  auto_height: "plots.figure.auto_height",
  dpi: "plots.figure.dpi",
  font_size: "plots.figure.font_size",
  line_width: "plots.figure.line_width",
  columns: "plots.figure.columns",
  panel_labels: "plots.figure.panel_labels",
  provenance: "plots.figure.provenance",
  max_file_size: "plots.figure.max_file_size",
  format: "plots.figure.format",
  batch_formats: "plots.figure.batch_formats",
  export: "plots.figure.export",
  batch_export: "plots.figure.batch_export",
  clear: "plots.figure.clear",
  move_up: "plots.figure.move_up",
  move_down: "plots.figure.move_down",
  remove: "plots.figure.remove",
  preflight: {
    title: "plots.figure.preflight.title",
    size: "plots.figure.preflight.size",
    pixels: "plots.figure.preflight.pixels",
    dpi: "plots.figure.preflight.dpi",
    font: "plots.figure.preflight.font",
    file_size: "plots.figure.preflight.file_size",
  },
} as const;

/** Everything the export API and live preflight need from the composer state. */
export interface FigureComposerInput {
  panels: FigurePanel[];
  template: FigureTemplate;
  customWidthMm: number;
  customHeightMm: number | null;
  dpi: number;
  fontPt: number;
  linePt: number;
  columnsOverride: number | null;
  rowsOverride: number | null;
  panelLabels: boolean;
  panelLetterStyle: PanelLetterStyle;
  shareX: boolean;
  shareY: boolean;
  sharedLegend: boolean;
  journal: string;
  provenance: boolean;
  maxFileMb: number | null;
}

export interface FigureComposerSettings {
  template: FigureTemplate;
  customWidthMm: number;
  customHeightMm: number | null;
  dpi: number;
  fontPt: number;
  linePt: number;
  columnsOverride: number | null;
  rowsOverride: number | null;
  panelLabels: boolean;
  panelLetterStyle: PanelLetterStyle;
  shareX: boolean;
  shareY: boolean;
  sharedLegend: boolean;
  journal: string;
  provenance: boolean;
  maxFileMb: number | null;
  format: FigureFormat;
  batchFormats: FigureFormat[];
}

export interface FigureComposerData extends FigureComposerInput {
  format: FigureFormat;
  batchFormats: FigureFormat[];
  lastExport: FigureLastExport | null;
}

export interface FigureComposerState extends FigureComposerData {
  addPanel: (panel: FigurePanel) => void;
  removePanel: (id: string) => void;
  movePanel: (index: number, delta: number) => void;
  setSeriesLabel: (panelId: string, seriesIndex: number, label: string) => void;
  clearPanels: () => void;
  setSettings: (partial: Partial<FigureComposerSettings>) => void;
  toggleBatchFormat: (format: FigureFormat) => void;
  setLastExport: (lastExport: FigureLastExport | null) => void;
  reset: () => void;
}

export function initialFigureComposerState(): FigureComposerData {
  return {
    panels: [],
    template: "single",
    customWidthMm: 120,
    customHeightMm: null,
    dpi: 300,
    fontPt: 8,
    linePt: 1,
    columnsOverride: null,
    rowsOverride: null,
    panelLabels: true,
    panelLetterStyle: "a",
    shareX: false,
    shareY: false,
    sharedLegend: false,
    journal: GENERIC_JOURNAL,
    provenance: false,
    maxFileMb: null,
    format: "tiff",
    batchFormats: ["tiff", "pdf"],
    lastExport: null,
  };
}

/** The panel letter in the chosen style, as figures.py draws it. */
export function panelLetter(index: number, style: PanelLetterStyle): string {
  const letter = String.fromCharCode(97 + index);
  if (style === "a") return letter;
  return style === "A" ? letter.toUpperCase() : `(${letter})`;
}

/** The settings that give a journal's column width; null when the journal states none. */
export function journalColumnSettings(
  journal: string,
  column: JournalColumn,
): Partial<FigureComposerSettings> | null {
  if (journal === GENERIC_JOURNAL) return { template: GENERIC_TEMPLATES[column] };
  const width = JOURNAL_PRESETS[journal]?.widths_mm[column] ?? null;
  return width === null ? null : { template: "custom", customWidthMm: width };
}

/** Choosing a journal starts from its one-column width, or a custom width when it states none. */
export function journalSettings(journal: string): Partial<FigureComposerSettings> {
  return { journal, ...(journalColumnSettings(journal, "one") ?? { template: "custom" }) };
}

/** Panel grid; a fixed row count grows when it cannot hold every panel. */
function resolveGrid(
  state: Pick<FigureComposerInput, "panels" | "columnsOverride" | "rowsOverride">,
): { columns: number; rows: number } {
  const count = Math.max(1, state.panels.length);
  const columns =
    state.columnsOverride ??
    (state.rowsOverride === null
      ? Math.min(count, 2)
      : Math.min(MAX_COLUMNS, Math.ceil(count / state.rowsOverride)));
  return { columns, rows: Math.max(state.rowsOverride ?? 1, Math.ceil(count / columns)) };
}

/**
 * Limits of the chosen journal that the figure breaks. A page wider than the journal's widest
 * column is shrunk to it, and its text with it (the same rule as figures.py).
 */
export function journalWarnings(
  state: Pick<FigureComposerInput, "journal" | "fontPt">,
  size: Pick<LivePreflight, "widthMm" | "heightMm">,
): JournalWarning[] {
  const preset = JOURNAL_PRESETS[state.journal];
  if (state.journal === GENERIC_JOURNAL || preset === undefined) return [];
  const widths = Object.values(preset.widths_mm).filter((width) => width !== null);
  const scale = widths.length === 0 ? 1 : Math.min(1, Math.max(...widths) / size.widthMm);
  const text = state.fontPt * scale;
  const height = size.heightMm * scale;
  const textMin = preset.text_pt_min ?? DEFAULT_TEXT_PT_MIN;
  const found: JournalWarning[] = [];
  if (text < textMin) found.push({ code: "TEXT_BELOW_MIN", value: text, limit: textMin });
  if (preset.max_height_mm !== null && height > preset.max_height_mm) {
    found.push({ code: "HEIGHT_ABOVE_MAX", value: height, limit: preset.max_height_mm });
  }
  return found;
}

/**
 * Live preflight: the page size and pixel grid `figures.py` will render, plus the warnings
 * that are known before the export runs (font and DPI; file size is reported after export).
 */
export function computeLivePreflight(
  state: Pick<
    FigureComposerInput,
    | "panels"
    | "template"
    | "customWidthMm"
    | "customHeightMm"
    | "dpi"
    | "fontPt"
    | "columnsOverride"
    | "rowsOverride"
    | "journal"
  >,
): LivePreflight {
  const widthMm =
    state.template === "custom" ? state.customWidthMm : TEMPLATE_WIDTHS_MM[state.template];
  const { columns, rows } = resolveGrid(state);
  const heightMm = state.customHeightMm ?? rows * (widthMm / columns) * 0.75;
  const widthPx = Math.round((widthMm / 25.4) * state.dpi);
  const heightPx = Math.round((heightMm / 25.4) * state.dpi);
  const warnings: FigureWarning[] = [];
  // With a journal chosen, `journalWarnings` checks that journal's minimum instead.
  if (state.journal === GENERIC_JOURNAL && state.fontPt < DEFAULT_TEXT_PT_MIN) {
    warnings.push("FONT_BELOW_6PT");
  }
  if (state.dpi < 300) warnings.push("DPI_BELOW_300");
  return {
    widthMm,
    heightMm,
    widthPx,
    heightPx,
    dpi: state.dpi,
    minFontPt: state.fontPt,
    columns,
    rows,
    warnings,
  };
}

const LINE_ONLY_KINDS = new Set<string>([
  "cv_curve",
  "model_spectra",
  "correlation_spectrum",
  "pca_loadings",
  "pca_variance",
  "selection_stability",
  "line",
]);

function finitePairs(xs: ArrayLike<number>, ys: ArrayLike<number>): FigureSeries | null {
  const x: number[] = [];
  const y: number[] = [];
  const count = Math.min(xs.length, ys.length);
  for (let i = 0; i < count; i++) {
    const xv = xs[i];
    const yv = ys[i];
    if (xv !== undefined && yv !== undefined && Number.isFinite(xv) && Number.isFinite(yv)) {
      x.push(xv);
      y.push(yv);
    }
  }
  return x.length > 0 ? { x, y } : null;
}

/** Convert an exploration chart into a strict figure panel; null when it has no finite points. */
export function specToFigurePanel(spec: ExplorationChartSpec, id: string): FigurePanel | null {
  const series: FigureSeries[] = [];
  if (spec.x.length > 0) {
    const primary = finitePairs(spec.x, spec.y);
    if (primary !== null) series.push(primary);
  } else if (spec.points !== undefined && spec.points.length > 0) {
    const x: number[] = [];
    const y: number[] = [];
    for (const point of spec.points) {
      if (Number.isFinite(point.x) && Number.isFinite(point.y)) {
        x.push(point.x);
        y.push(point.y);
      }
    }
    if (x.length > 0) series.push({ x, y });
  }
  for (const line of spec.extraLines ?? []) {
    if (series.length >= MAX_PANEL_SERIES) break;
    const extra = finitePairs(line.x, line.y);
    if (extra !== null) series.push(extra);
  }
  if (series.length === 0) return null;
  const scatter =
    spec.points !== undefined && spec.points.length > 0 && !LINE_ONLY_KINDS.has(spec.kind);
  return {
    id,
    kind: scatter ? "scatter" : "line",
    series: series.slice(0, MAX_PANEL_SERIES),
    x_label: spec.xLabel,
    y_label: spec.yLabel,
    title: spec.title,
    invert_x: spec.xDirection === -1,
  };
}

/** The same data in the same axes; the name a series got in the composer does not count. */
export function samePanel(a: FigurePanel, b: FigurePanel): boolean {
  const content = ({ kind, series, x_label, y_label, title, invert_x }: FigurePanel) =>
    JSON.stringify([kind, series.map(({ x, y }) => [x, y]), x_label, y_label, title, invert_x]);
  return content(a) === content(b);
}

function serialiseSeries(series: FigureSeries): Record<string, unknown> {
  return {
    x: series.x,
    y: series.y,
    ...(series.label === undefined ? {} : { label: series.label }),
  };
}

function serialisePanel(panel: FigurePanel): Record<string, unknown> {
  return {
    kind: panel.kind,
    series: panel.series.map(serialiseSeries),
    ...(panel.x_label === undefined ? {} : { x_label: panel.x_label }),
    ...(panel.y_label === undefined ? {} : { y_label: panel.y_label }),
    ...(panel.title === undefined ? {} : { title: panel.title }),
    invert_x: panel.invert_x,
  };
}

/**
 * Build the strict `FigureSpec` options object for `POST …/exports` (`extra="forbid"` in
 * figures.py): optional keys appear only when they are actually set, and panel `id`s are dropped.
 */
export function buildFigureOptions(state: FigureComposerInput): Record<string, unknown> {
  const grid = resolveGrid(state);
  return {
    template: state.template,
    ...(state.template === "custom" ? { width_mm: state.customWidthMm } : {}),
    ...(state.customHeightMm === null ? {} : { height_mm: state.customHeightMm }),
    dpi: state.dpi,
    font_pt: state.fontPt,
    line_pt: state.linePt,
    ...(state.columnsOverride === null && state.rowsOverride === null
      ? {}
      : { columns: grid.columns }),
    ...(state.rowsOverride === null ? {} : { rows: grid.rows }),
    panel_labels: state.panelLabels,
    ...(state.panelLetterStyle === "a" ? {} : { panel_label_style: state.panelLetterStyle }),
    ...(state.shareX ? { share_x: true } : {}),
    ...(state.shareY ? { share_y: true } : {}),
    ...(state.sharedLegend ? { shared_legend: true } : {}),
    ...(state.journal === GENERIC_JOURNAL ? {} : { journal: state.journal }),
    panels: state.panels.map(serialisePanel),
    provenance: state.provenance,
    ...(state.maxFileMb === null ? {} : { max_file_mb: state.maxFileMb }),
  };
}

export const useFigureComposer = create<FigureComposerState>()((set) => ({
  ...initialFigureComposerState(),
  addPanel: (panel) => {
    set((state) =>
      state.panels.length >= MAX_FIGURE_PANELS ? state : { panels: [...state.panels, panel] },
    );
  },
  removePanel: (id) => {
    set((state) => ({ panels: state.panels.filter((panel) => panel.id !== id) }));
  },
  movePanel: (index, delta) => {
    set((state) => {
      const target = index + delta;
      if (
        delta === 0 ||
        index < 0 ||
        index >= state.panels.length ||
        target < 0 ||
        target >= state.panels.length
      ) {
        return state;
      }
      const panels = [...state.panels];
      const moved = panels[index];
      const replaced = panels[target];
      if (moved === undefined || replaced === undefined) return state;
      panels[index] = replaced;
      panels[target] = moved;
      return { panels };
    });
  },
  setSeriesLabel: (panelId, seriesIndex, label) => {
    set((state) => ({
      panels: state.panels.map((panel) =>
        panel.id === panelId
          ? {
              ...panel,
              series: panel.series.map((series, index) =>
                index === seriesIndex ? { ...series, label: label === "" ? null : label } : series,
              ),
            }
          : panel,
      ),
    }));
  },
  clearPanels: () => {
    set({ panels: [] });
  },
  setSettings: (partial) => {
    set(partial);
  },
  toggleBatchFormat: (format) => {
    set((state) => ({
      batchFormats: state.batchFormats.includes(format)
        ? state.batchFormats.filter((item) => item !== format)
        : [...state.batchFormats, format],
    }));
  },
  setLastExport: (lastExport) => {
    set({ lastExport });
  },
  reset: () => {
    set(initialFigureComposerState());
  },
}));

export type FigureExportJob = Schemas["ExportStatus"];

/** Export one figure and return the completed job (with its `preflight`), or throw on failure. */
export async function exportFigure(
  projectId: string,
  format: FigureFormat,
  outputPath: string,
  state: FigureComposerInput,
): Promise<FigureExportJob> {
  const connection = await getEngineConnection();
  const initial = await request(connection, "post", "/api/v1/projects/{project_id}/exports", {
    path: { project_id: projectId },
    body: {
      kind: "figure",
      format,
      output_path: outputPath,
      options: buildFigureOptions(state),
    },
  });
  if (initial.status === "succeeded") return initial;
  await pollExport(connection, projectId, initial);
  return request(connection, "get", "/api/v1/projects/{project_id}/exports/{export_id}", {
    path: { project_id: projectId, export_id: initial.export_id },
  });
}

export function joinFolder(folderPath: string, fileName: string): string {
  if (folderPath.endsWith("/") || folderPath.endsWith("\\")) return `${folderPath}${fileName}`;
  const separator = folderPath.includes("\\") && !folderPath.includes("/") ? "\\" : "/";
  return `${folderPath}${separator}${fileName}`;
}

/** Export every requested format in order to `<folderPath>/<baseName>.<format>`. */
export async function exportFigureBatch(
  projectId: string,
  folderPath: string,
  baseName: string,
  formats: readonly FigureFormat[],
  state: FigureComposerInput,
): Promise<FigureExportJob[]> {
  const results: FigureExportJob[] = [];
  for (const format of formats) {
    const outputPath = joinFolder(folderPath, `${baseName}.${format}`);
    results.push(await exportFigure(projectId, format, outputPath, state));
  }
  return results;
}
