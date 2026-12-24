// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/FigureComposerTab.tsx — T6.12b figure composer screen: journal/custom
// templates, panel management, live scaled page preview and live preflight with warnings, then
// single and batch export (DATA_MODEL.md §2.9; the wire requests are built by figureComposer.ts).
import { ArrowDown, ArrowUp, Check, Trash2 } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { useProject } from "@/state/project";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import {
  computeLivePreflight,
  exportFigure,
  exportFigureBatch,
  FIGURE_I18N_KEYS,
  FIGURE_TEMPLATE_LABEL_KEYS,
  FIGURE_WARNING_MESSAGE_KEYS,
  GENERIC_JOURNAL,
  JOURNAL_COLUMNS,
  JOURNAL_PRESETS,
  journalColumnSettings,
  journalSettings,
  journalWarnings,
  panelLetter,
  RECOMMENDED_FORMATS,
  useFigureComposer,
  type FigureExportJob,
  type FigureFormat,
  type FigureLastExport,
  type FigurePanel,
  type FigureSeries,
  type FigureTemplate,
  type FigureWarning,
  type JournalColumn,
  type PanelLetterStyle,
} from "./figureComposer";

const FORMATS: FigureFormat[] = ["tiff", "pdf", "eps", "svg", "png"];
const TEMPLATES: FigureTemplate[] = ["single", "one_and_half", "double", "custom"];
const COLUMN_COUNTS = [1, 2, 3, 4];
const ROW_COUNTS = [1, 2, 3, 4, 5, 6];
const LETTER_STYLES: PanelLetterStyle[] = ["a", "A", "(a)"];

/** File-format names are proper nouns, identical in every locale (as in the save dialog). */
const FORMAT_LABELS: Record<FigureFormat, string> = {
  tiff: "TIFF",
  pdf: "PDF",
  eps: "EPS",
  svg: "SVG",
  png: "PNG",
};

const FIELD =
  "bg-surface-2 text-foreground focus-visible:outline-focus min-h-8 min-w-0 rounded-md border " +
  "px-2 text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2";
const CHECKBOX =
  "accent-primary focus-visible:outline-focus size-4 rounded-sm focus-visible:outline-2 " +
  "focus-visible:outline-offset-2";
const CHECK_LABEL = "inline-flex min-h-8 cursor-default items-center gap-1.5 text-xs select-none";
const ICON_BTN =
  "text-muted-foreground hover:text-foreground hover:bg-surface-2 inline-flex size-8 shrink-0 " +
  "cursor-default items-center justify-center rounded-md transition-colors duration-(--dur-1) " +
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2 " +
  "disabled:cursor-not-allowed disabled:opacity-40";

function formatNames(formats: readonly FigureFormat[]): string {
  return formats.map((format) => FORMAT_LABELS[format]).join(" / ");
}

/** At most two decimals, without trailing zeros. */
function short(value: number): string {
  return String(Number(value.toFixed(2)));
}

/** KB below one MB, MB above it (DATA_MODEL.md §2.9 preflight sizes). */
function formatFileSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;
}

function isFigureWarning(code: string): code is FigureWarning {
  return code in FIGURE_WARNING_MESSAGE_KEYS;
}

/** The stored post-export record of one finished job (`preflight` is loosely typed on the wire). */
function jobToLastExport(job: FigureExportJob, format: FigureFormat): FigureLastExport {
  const preflight: Record<string, unknown> = job.preflight ?? {};
  const size = preflight["file_size_bytes"];
  const rawWarnings = preflight["warnings"];
  return {
    format,
    outputPath: job.output_path,
    fileSizeBytes: typeof size === "number" && Number.isFinite(size) ? size : 0,
    warnings: Array.isArray(rawWarnings)
      ? rawWarnings.filter((warning): warning is string => typeof warning === "string")
      : [],
  };
}

interface TraceRange {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

function panelRange(panel: FigurePanel): TraceRange | null {
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const series of panel.series) {
    const count = Math.min(series.x.length, series.y.length);
    for (let i = 0; i < count; i++) {
      const xv = series.x[i];
      const yv = series.y[i];
      if (xv === undefined || yv === undefined) continue;
      if (xv < xMin) xMin = xv;
      if (xv > xMax) xMax = xv;
      if (yv < yMin) yMin = yv;
      if (yv > yMax) yMax = yv;
    }
  }
  return Number.isFinite(xMin) && Number.isFinite(yMin) ? { xMin, xMax, yMin, yMax } : null;
}

/** One range over every panel, for shared axes. */
function unionRange(panels: readonly FigurePanel[]): TraceRange | null {
  const ranges = panels.map(panelRange).filter((range) => range !== null);
  if (ranges.length === 0) return null;
  return {
    xMin: Math.min(...ranges.map((range) => range.xMin)),
    xMax: Math.max(...ranges.map((range) => range.xMax)),
    yMin: Math.min(...ranges.map((range) => range.yMin)),
    yMax: Math.max(...ranges.map((range) => range.yMax)),
  };
}

const MAX_TRACE_POINTS = 120;

/** The panel's real points in a 0–100 box, stride-sampled so the DOM stays light. */
function tracePoints(series: FigureSeries, range: TraceRange, invertX: boolean): string {
  const count = Math.min(series.x.length, series.y.length);
  const xSpan = range.xMax - range.xMin || 1;
  const ySpan = range.yMax - range.yMin || 1;
  const stride = Math.max(1, Math.ceil(count / MAX_TRACE_POINTS));
  const parts: string[] = [];
  for (let i = 0; i < count; i += stride) {
    const xv = series.x[i];
    const yv = series.y[i];
    if (xv === undefined || yv === undefined) continue;
    const nx = (xv - range.xMin) / xSpan;
    const px = invertX ? 100 - nx * 100 : nx * 100;
    const py = 100 - ((yv - range.yMin) / ySpan) * 100;
    parts.push(`${px.toFixed(2)},${py.toFixed(2)}`);
  }
  return parts.join(" ");
}

function PanelTrace({
  panel,
  shared,
  invertX,
}: {
  panel: FigurePanel;
  shared: Partial<TraceRange>;
  invertX: boolean;
}) {
  const own = panelRange(panel);
  if (own === null) return null;
  const range = { ...own, ...shared };
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden
      className="text-primary h-full w-full"
    >
      {panel.series.map((series, index) => {
        const points = tracePoints(series, range, invertX);
        return points === "" ? null : (
          <polyline
            key={index}
            points={points}
            fill="none"
            stroke="currentColor"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}

function SelectField({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const id = useId();
  // `flex-auto`, here and in `NumberField`: the row wraps before a field is cut.
  return (
    <label
      htmlFor={id}
      className="text-muted-foreground flex max-w-full min-w-32 flex-auto items-center gap-1.5 text-xs"
    >
      <span className="shrink-0">{label}</span>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn(FIELD, "cursor-default")}
      >
        {children}
      </select>
    </label>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  step,
  onChange,
  placeholder,
}: {
  label: string;
  value: number | null;
  min: number;
  max: number;
  step: number;
  onChange: (value: number | null) => void;
  placeholder?: string;
}) {
  const id = useId();
  // A local draft keeps half-typed input visible; blur commits the clamped value.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value === null ? "" : String(value));
  return (
    <label
      htmlFor={id}
      className="text-muted-foreground flex max-w-full min-w-32 flex-auto items-center gap-1.5 text-xs"
    >
      <span className="shrink-0">{label}</span>
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        value={shown}
        onChange={(event) => {
          const raw = event.target.value;
          setDraft(raw);
          if (raw === "") {
            onChange(null);
            return;
          }
          const parsed = Number(raw);
          if (Number.isFinite(parsed)) onChange(parsed);
        }}
        onBlur={() => {
          const parsed = draft === null ? value : Number(draft);
          setDraft(null);
          if (parsed === null || !Number.isFinite(parsed)) {
            onChange(null);
          } else {
            onChange(Math.min(max, Math.max(min, parsed)));
          }
        }}
        className={cn(FIELD, "field-sizing-content min-w-16 cursor-text")}
      />
    </label>
  );
}

function CheckField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={CHECK_LABEL}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className={CHECKBOX}
      />
      <span>{label}</span>
    </label>
  );
}

/** Publisher choice, its column widths, and where and when its numbers were checked. */
function JournalFields({ widthMm }: { widthMm: number }) {
  const { t } = useTranslation();
  const journal = useFigureComposer((state) => state.journal);
  const setSettings = useFigureComposer((state) => state.setSettings);
  const preset = JOURNAL_PRESETS[journal];
  if (preset === undefined) return null;
  const columnLabels: Record<JournalColumn, string> = {
    one: t("plots.figure.journal.one", { defaultValue: "One column" }),
    middle: t("plots.figure.journal.middle", { defaultValue: "Middle" }),
    two: t("plots.figure.journal.two", { defaultValue: "Two columns" }),
  };
  const columns = JOURNAL_COLUMNS.filter((column) => preset.widths_mm[column] !== null);
  const dpi = Object.entries(preset.dpi).map(
    ([kind, value]) =>
      `${t(`plots.figure.journal.dpi_kind.${kind}`, { defaultValue: kind })} ${String(value)}`,
  );
  const sourceName = preset.source?.startsWith("https://")
    ? new URL(preset.source).hostname
    : preset.source;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <SelectField
          label={t("plots.figure.journal.label", { defaultValue: "Journal" })}
          value={journal}
          onChange={(value) => setSettings(journalSettings(value))}
        >
          {Object.entries(JOURNAL_PRESETS).map(([id, item]) => (
            <option key={id} value={id}>
              {id === GENERIC_JOURNAL
                ? t("plots.figure.journal.generic", { defaultValue: "Generic" })
                : item.label}
            </option>
          ))}
        </SelectField>
        {columns.length > 0 && (
          <div
            role="group"
            aria-label={t("plots.figure.journal.columns", { defaultValue: "Column width" })}
            className="flex flex-wrap gap-1"
          >
            {columns.map((column) => (
              <Button
                key={column}
                aria-pressed={preset.widths_mm[column] === widthMm}
                className="aria-pressed:bg-surface-2 aria-pressed:text-primary px-2 text-xs"
                onClick={() => setSettings(journalColumnSettings(journal, column) ?? {})}
              >
                {columnLabels[column]}
                <span className="text-muted-foreground tabular-nums">
                  {String(preset.widths_mm[column])}
                </span>
              </Button>
            ))}
          </div>
        )}
      </div>
      {preset.unconfirmed && (
        <p data-journal-unconfirmed className="text-state-warning text-xs">
          {t("plots.figure.journal.unconfirmed", {
            defaultValue: "Sizes are not confirmed: check the journal's guide.",
          })}
        </p>
      )}
      {journal !== GENERIC_JOURNAL && !preset.unconfirmed && (
        <p className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
          {preset.text_pt_min !== null && (
            <span>
              {t("plots.figure.journal.text_min", {
                defaultValue: "Text at least {{value}} pt",
                value: preset.text_pt_min,
              })}
            </span>
          )}
          {preset.max_height_mm !== null && (
            <span>
              {t("plots.figure.journal.max_height", {
                defaultValue: "Height up to {{value}} mm",
                value: preset.max_height_mm,
              })}
            </span>
          )}
          {dpi.length > 0 && (
            <span>
              {t("plots.figure.journal.dpi", {
                defaultValue: "DPI: {{values}}",
                values: dpi.join(", "),
              })}
            </span>
          )}
          <span title={`${preset.source ?? ""} (${preset.verified_date ?? ""})`}>
            {t("plots.figure.journal.source", {
              defaultValue: "Source: {{source}}, checked {{date}}",
              source: sourceName,
              date: preset.verified_date,
            })}
          </span>
        </p>
      )}
    </div>
  );
}

export function FigureComposerTab() {
  const { t } = useTranslation();
  const projectId = useProject((state) => state.project?.project_id);
  const state = useFigureComposer();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const preflight = computeLivePreflight(state);
  const warnings: FigureWarning[] = [...preflight.warnings];
  if (state.lastExport !== null) {
    for (const code of state.lastExport.warnings) {
      if (isFigureWarning(code) && !warnings.includes(code)) warnings.push(code);
    }
  }

  const sizeWarnings = journalWarnings(state, preflight);
  const union = state.shareX || state.shareY ? unionRange(state.panels) : null;
  const shared: Partial<TraceRange> =
    union === null
      ? {}
      : {
          ...(state.shareX ? { xMin: union.xMin, xMax: union.xMax } : {}),
          ...(state.shareY ? { yMin: union.yMin, yMax: union.yMax } : {}),
        };
  const legendLabels = [
    ...new Set(state.panels.flatMap((panel) => panel.series.map((series) => series.label))),
  ].filter((label) => label != null && label !== "");

  const sizeText = `${preflight.widthMm.toFixed(1)} × ${preflight.heightMm.toFixed(1)} mm`;
  const pixelText = `${String(preflight.widthPx)} × ${String(preflight.heightPx)} px`;
  const dpiText = `${String(preflight.dpi)} DPI`;
  const fontText = `${String(preflight.minFontPt)} pt`;
  const nothingToExport = state.panels.length === 0 || projectId === undefined;
  const exportDisabled = nothingToExport || exporting;
  const batchDisabled = exportDisabled || state.batchFormats.length === 0;

  const handleExport = async (): Promise<void> => {
    if (projectId === undefined || state.panels.length === 0) return;
    setExporting(true);
    setExportError(null);
    try {
      const format = state.format;
      const outputPath = await window.vibechem?.saveFile(
        t(FIGURE_I18N_KEYS.export),
        `figure.${format}`,
        format,
      );
      if (outputPath == null) return;
      const job = await exportFigure(projectId, format, outputPath, state);
      state.setLastExport(jobToLastExport(job, format));
    } catch (error) {
      setExportError(errorText(error instanceof Error ? error : new Error(String(error)), t));
    } finally {
      setExporting(false);
    }
  };

  const handleBatch = async (): Promise<void> => {
    if (projectId === undefined || state.panels.length === 0 || state.batchFormats.length === 0) {
      return;
    }
    setExporting(true);
    setExportError(null);
    try {
      const folder = await window.vibechem?.pickFolder(t(FIGURE_I18N_KEYS.batch_export));
      if (folder == null) return;
      const jobs = await exportFigureBatch(projectId, folder, "figure", state.batchFormats, state);
      const job = jobs.at(-1);
      const format = state.batchFormats.at(-1);
      if (job !== undefined && format !== undefined)
        state.setLastExport(jobToLastExport(job, format));
    } catch (error) {
      setExportError(errorText(error instanceof Error ? error : new Error(String(error)), t));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-wrap gap-3 p-2 min-w-0">
      <div className="flex-1 min-w-[16rem] max-w-[26rem] flex flex-col gap-2.5">
        <JournalFields widthMm={preflight.widthMm} />
        <div className="flex flex-wrap items-center gap-2">
          <SelectField
            label={t(FIGURE_I18N_KEYS.template)}
            value={state.template}
            onChange={(value) => state.setSettings({ template: value as FigureTemplate })}
          >
            {TEMPLATES.map((template) => (
              <option key={template} value={template}>
                {t(FIGURE_TEMPLATE_LABEL_KEYS[template])}
              </option>
            ))}
          </SelectField>
          {state.template === "custom" && (
            <NumberField
              label={t(FIGURE_I18N_KEYS.width)}
              value={state.customWidthMm}
              min={20}
              max={500}
              step={1}
              onChange={(value) => {
                if (value !== null) state.setSettings({ customWidthMm: value });
              }}
            />
          )}
          <NumberField
            label={t(FIGURE_I18N_KEYS.height)}
            placeholder={t("plots.viewer.resolution_auto")}
            value={state.customHeightMm}
            min={20}
            max={600}
            step={1}
            onChange={(value) => state.setSettings({ customHeightMm: value })}
          />
          <SelectField
            label={t(FIGURE_I18N_KEYS.columns)}
            value={String(state.columnsOverride ?? "")}
            onChange={(value) =>
              state.setSettings({ columnsOverride: value === "" ? null : Number(value) })
            }
          >
            {/* The one existing generic "Auto" string (viewer display resolution). */}
            <option value="">{t("plots.viewer.resolution_auto")}</option>
            {COLUMN_COUNTS.map((count) => (
              <option key={count} value={String(count)}>
                {String(count)}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t("plots.figure.rows", { defaultValue: "Rows" })}
            value={String(state.rowsOverride ?? "")}
            onChange={(value) =>
              state.setSettings({ rowsOverride: value === "" ? null : Number(value) })
            }
          >
            <option value="">{t("plots.viewer.resolution_auto")}</option>
            {ROW_COUNTS.map((count) => (
              <option key={count} value={String(count)}>
                {String(count)}
              </option>
            ))}
          </SelectField>
          <NumberField
            label={t(FIGURE_I18N_KEYS.dpi)}
            value={state.dpi}
            min={72}
            max={1200}
            step={1}
            onChange={(value) => {
              if (value !== null) state.setSettings({ dpi: value });
            }}
          />
          <NumberField
            label={t(FIGURE_I18N_KEYS.font_size)}
            value={state.fontPt}
            min={4}
            max={24}
            step={0.5}
            onChange={(value) => {
              if (value !== null) state.setSettings({ fontPt: value });
            }}
          />
          <NumberField
            label={t(FIGURE_I18N_KEYS.line_width)}
            value={state.linePt}
            min={0.25}
            max={4}
            step={0.25}
            onChange={(value) => {
              if (value !== null) state.setSettings({ linePt: value });
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <CheckField
            label={t(FIGURE_I18N_KEYS.panel_labels)}
            checked={state.panelLabels}
            onChange={(panelLabels) => state.setSettings({ panelLabels })}
          />
          {state.panelLabels && (
            <SelectField
              label={t("plots.figure.letter_style", { defaultValue: "Letters" })}
              value={state.panelLetterStyle}
              onChange={(value) =>
                state.setSettings({ panelLetterStyle: value as PanelLetterStyle })
              }
            >
              {LETTER_STYLES.map((style) => (
                <option key={style} value={style}>
                  {[0, 1, 2].map((index) => panelLetter(index, style)).join(", ")}
                </option>
              ))}
            </SelectField>
          )}
          <CheckField
            label={t("plots.figure.share_x", { defaultValue: "Share X axis" })}
            checked={state.shareX}
            onChange={(shareX) => state.setSettings({ shareX })}
          />
          <CheckField
            label={t("plots.figure.share_y", { defaultValue: "Share Y axis" })}
            checked={state.shareY}
            onChange={(shareY) => state.setSettings({ shareY })}
          />
          <CheckField
            label={t("plots.figure.shared_legend", { defaultValue: "Shared legend" })}
            checked={state.sharedLegend}
            onChange={(sharedLegend) => state.setSettings({ sharedLegend })}
          />
          <CheckField
            label={t(FIGURE_I18N_KEYS.provenance)}
            checked={state.provenance}
            onChange={(provenance) => state.setSettings({ provenance })}
          />
        </div>
        {state.panels.length === 0 ? (
          <p data-figure-empty className="text-muted-foreground text-xs">
            {t(FIGURE_I18N_KEYS.empty, {
              button: t(FIGURE_I18N_KEYS.add_to_figure),
              tab: t("right_drawer.tab.results"),
            })}
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <ul className="flex flex-col gap-1">
              {state.panels.map((panel, index) => (
                <li
                  key={panel.id}
                  className="flex flex-wrap items-center gap-1.5 rounded-md border px-1.5 py-1"
                >
                  {state.panelLabels && (
                    <span className="font-semibold">
                      {panelLetter(index, state.panelLetterStyle)}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate text-xs">
                    {panel.title != null && panel.title !== "" ? panel.title : panel.id}
                  </span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    ×{String(panel.series.length)}
                  </span>
                  <button
                    type="button"
                    aria-label={t(FIGURE_I18N_KEYS.move_up)}
                    disabled={index === 0}
                    onClick={() => state.movePanel(index, -1)}
                    className={ICON_BTN}
                  >
                    <ArrowUp aria-hidden size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label={t(FIGURE_I18N_KEYS.move_down)}
                    disabled={index === state.panels.length - 1}
                    onClick={() => state.movePanel(index, 1)}
                    className={ICON_BTN}
                  >
                    <ArrowDown aria-hidden size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label={t(FIGURE_I18N_KEYS.remove)}
                    onClick={() => state.removePanel(panel.id)}
                    className={ICON_BTN}
                  >
                    <Trash2 aria-hidden size={16} />
                  </button>
                  {/* Charts arrive without series names: the shared legend needs them typed. */}
                  {state.sharedLegend && (
                    <div className="flex w-full flex-wrap gap-1">
                      {panel.series.map((series, seriesIndex) => {
                        const name = t("plots.figure.series_name", {
                          defaultValue: "Legend name of series {{number}}",
                          number: seriesIndex + 1,
                        });
                        return (
                          <input
                            key={seriesIndex}
                            type="text"
                            aria-label={name}
                            placeholder={name}
                            value={series.label ?? ""}
                            onChange={(event) =>
                              state.setSeriesLabel(panel.id, seriesIndex, event.target.value)
                            }
                            className={cn(FIELD, "min-w-32 flex-1 cursor-text")}
                          />
                        );
                      })}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <Button
              className="self-start px-2 text-xs"
              onClick={() => state.clearPanels()}
              disabled={exporting}
            >
              {t(FIGURE_I18N_KEYS.clear)}
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <SelectField
            label={t(FIGURE_I18N_KEYS.format)}
            value={state.format}
            onChange={(value) => state.setSettings({ format: value as FigureFormat })}
          >
            {FORMATS.map((format) => (
              <option key={format} value={format}>
                {FORMAT_LABELS[format]}
              </option>
            ))}
          </SelectField>
          <Button
            variant="primary"
            disabled={exportDisabled}
            onClick={() => {
              void handleExport();
            }}
          >
            {t(FIGURE_I18N_KEYS.export)}
          </Button>
        </div>
        <p data-format-advice className="text-muted-foreground text-xs">
          <span className="bg-surface-2 text-foreground rounded-sm border px-1.5 py-0.5 font-medium">
            {t("plots.figure.format_plots", {
              defaultValue: "Best for plots: {{formats}}",
              formats: formatNames(RECOMMENDED_FORMATS.vector),
            })}
          </span>{" "}
          {t("plots.figure.format_images", {
            defaultValue: "For images and spectral maps: {{formats}}",
            formats: formatNames(RECOMMENDED_FORMATS.raster),
          })}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground text-xs">{t(FIGURE_I18N_KEYS.batch_formats)}</span>
          {FORMATS.map((format) => (
            <label key={format} className={CHECK_LABEL}>
              <input
                type="checkbox"
                checked={state.batchFormats.includes(format)}
                onChange={() => state.toggleBatchFormat(format)}
                className={CHECKBOX}
              />
              <span>{FORMAT_LABELS[format]}</span>
            </label>
          ))}
          <Button
            disabled={batchDisabled}
            onClick={() => {
              void handleBatch();
            }}
          >
            {t(FIGURE_I18N_KEYS.batch_export)}
          </Button>
        </div>
        {exportError !== null && (
          <p role="alert" className="text-state-error text-xs">
            {exportError}
          </p>
        )}
        {state.lastExport !== null && (
          <p role="status" className="flex items-center gap-1.5 text-xs">
            <Check aria-hidden size={14} className="text-state-done shrink-0" />
            <span
              title={state.lastExport.outputPath}
              className="font-mono min-w-0 truncate tabular-nums"
            >
              {state.lastExport.outputPath}
            </span>
            <span className="text-muted-foreground shrink-0 tabular-nums">
              {t(FIGURE_I18N_KEYS.preflight.file_size)}{" "}
              {formatFileSize(state.lastExport.fileSizeBytes)}
            </span>
          </p>
        )}
      </div>
      <div className="flex-1 min-w-[16rem] flex flex-col gap-2">
        <section aria-label={t(FIGURE_I18N_KEYS.preflight.title)} className="flex flex-col gap-1">
          <dl className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs tabular-nums">
            <div className="flex items-baseline gap-1">
              <dt className="sr-only">{t(FIGURE_I18N_KEYS.preflight.size)}</dt>
              <dd className="font-mono">{sizeText}</dd>
            </div>
            <div className="flex items-baseline gap-1">
              <dt className="sr-only">{t(FIGURE_I18N_KEYS.preflight.pixels)}</dt>
              <dd className="font-mono">{pixelText}</dd>
            </div>
            <div className="flex items-baseline gap-1">
              <dt className="sr-only">{t(FIGURE_I18N_KEYS.preflight.dpi)}</dt>
              <dd className="font-mono">{dpiText}</dd>
            </div>
            <div className="flex items-baseline gap-1">
              <dt className="sr-only">{t(FIGURE_I18N_KEYS.preflight.font)}</dt>
              <dd className="font-mono">{fontText}</dd>
            </div>
            {state.lastExport !== null && (
              <div className="flex items-baseline gap-1">
                <dt className="sr-only">{t(FIGURE_I18N_KEYS.preflight.file_size)}</dt>
                <dd className="font-mono">{formatFileSize(state.lastExport.fileSizeBytes)}</dd>
              </div>
            )}
          </dl>
          <div role="status" className="flex flex-col gap-0.5">
            {sizeWarnings.map(({ code, value, limit }) => (
              <p
                key={code}
                data-preflight-warning={code}
                className="border-state-warning text-state-warning rounded-md border px-2 py-1 text-xs"
              >
                {code === "TEXT_BELOW_MIN"
                  ? t("plots.figure.warnings.TEXT_BELOW_MIN", {
                      defaultValue: "Text prints at {{value}} pt; the minimum is {{limit}} pt.",
                      value: short(value),
                      limit: short(limit),
                    })
                  : t("plots.figure.warnings.HEIGHT_ABOVE_MAX", {
                      defaultValue: "Height is {{value}} mm; the journal allows {{limit}} mm.",
                      value: short(value),
                      limit: short(limit),
                    })}
              </p>
            ))}
            {warnings.map((code) => (
              <p key={code} data-preflight-warning={code} className="text-state-warning text-xs">
                {t(FIGURE_WARNING_MESSAGE_KEYS[code])}
              </p>
            ))}
          </div>
        </section>
        <div
          role="img"
          aria-label={t(FIGURE_I18N_KEYS.title)}
          className="bg-surface flex min-h-36 flex-1 flex-col items-center gap-1 justify-center overflow-hidden rounded-md border p-2"
        >
          <div
            className="grid max-h-full w-full gap-1"
            style={{
              aspectRatio: `${String(preflight.widthMm)} / ${String(preflight.heightMm)}`,
              gridTemplateColumns: `repeat(${String(preflight.columns)}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${String(preflight.rows)}, minmax(0, 1fr))`,
            }}
          >
            {state.panels.map((panel, index) => (
              <div
                key={panel.id}
                className="relative min-h-0 min-w-0 overflow-hidden rounded-sm border"
              >
                {state.panelLabels && (
                  <span
                    aria-hidden
                    className="absolute top-0 left-0.5 text-xs leading-tight font-bold"
                  >
                    {panelLetter(index, state.panelLetterStyle)}
                  </span>
                )}
                <PanelTrace
                  panel={panel}
                  shared={shared}
                  // One shared axis has one direction: the first panel's (as figures.py).
                  invertX={(state.shareX ? (state.panels[0] ?? panel) : panel).invert_x}
                />
              </div>
            ))}
          </div>
          {state.sharedLegend && legendLabels.length > 0 && (
            <p data-shared-legend className="max-w-full truncate text-xs">
              {legendLabels.join(" · ")}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
