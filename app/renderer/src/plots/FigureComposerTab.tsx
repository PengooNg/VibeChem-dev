// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/FigureComposerTab.tsx — figure composer: the page first, beside it the choices a
// paper or a talk asks for, and the button that saves the files (DATA_MODEL.md §2.9; the wire requests
// are built by figureComposer.ts).
import { QueryClient, QueryClientContext } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { type ReactNode, useContext, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { exportErrorText } from "@/api/exportPoll";
import { blockName } from "@/drawer/nodes";
import { addSelectedFigure } from "@/plots/blockFigure";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import { Button } from "@/ui/Button";
import { Select } from "@/ui/Select";
import { Slider } from "@/ui/Slider";
import { cn } from "@/ui/utils";
import { isFigure } from "@/viewers/figure";
import { figurePanels } from "@/viewers/FigureViewer";

import {
  ASPECT_RATIOS,
  computeLivePreflight,
  exportFigure,
  exportFigureBatch,
  type FigureAspectRatio,
  type FigureComposerInput,
  type FigureExportJob,
  type FigureFormat,
  type FigureFrameStyle,
  type FigureLastExport,
  type FigurePanelSpacing,
  type FigureTickDirection,
  type FigureWarning,
  FIGURE_WARNING_MESSAGE_KEYS,
  FRAME_STYLES,
  GENERIC_JOURNAL,
  JOURNAL_COLUMNS,
  JOURNAL_PRESETS,
  type JournalColumn,
  journalColumnSettings,
  journalWarnings,
  MAX_COLUMNS,
  MAX_LEGEND_SERIES,
  PANEL_SPACINGS,
  panelLetter,
  type PanelLetterStyle,
  RECOMMENDED_FORMATS,
  samePanel,
  SLIDE,
  TICK_DIRECTIONS,
  useFigureComposer,
} from "./figureComposer";
import { FigurePreview } from "./FigureComposerPreview";
import { paletteColour, type PaletteName, PALETTES } from "./palette";
import { OptionCheck } from "./PlotOptions";

/** File-format names, the same in every language (as in the save dialog). */
const FORMATS: Record<FigureFormat, string> = {
  pdf: "PDF",
  svg: "SVG",
  eps: "EPS",
  tiff: "TIFF",
  png: "PNG",
};
const SHARPNESS = [300, 600, 1000, 1200];
const LETTER_STYLES: PanelLetterStyle[] = ["a", "A", "(a)"];
const ROW_COUNTS = [1, 2, 3, 4, 5, 6];

const WARNING_FALLBACK: Record<FigureWarning, string> = {
  FONT_BELOW_6PT: "Font size is below 6 pt; journals may require at least 6 pt.",
  DPI_BELOW_300: "DPI is below 300; print quality may be too low.",
  FILE_SIZE_ABOVE_LIMIT: "The exported file is larger than the maximum file size.",
};

const PALETTE_FALLBACK: Record<PaletteName, string> = {
  okabe_ito: "Okabe–Ito",
  tableau10: "Tableau 10",
  viridis: "Viridis",
  plasma: "Plasma",
  cividis: "Cividis",
  rdbu: "RdBu",
  greys: "Greys",
};

const ASPECT_RATIO_LABEL: Record<FigureAspectRatio, { key: string; fallback: string }> = {
  auto: { key: "plots.figure.aspect_ratio.auto", fallback: "Auto" },
  "4:3": { key: "plots.figure.aspect_ratio.4_3", fallback: "4:3" },
  "16:9": { key: "plots.figure.aspect_ratio.16_9", fallback: "16:9" },
  "3:2": { key: "plots.figure.aspect_ratio.3_2", fallback: "3:2" },
  "1:1": { key: "plots.figure.aspect_ratio.1_1", fallback: "1:1" },
  golden: { key: "plots.figure.aspect_ratio.golden", fallback: "Golden ratio" },
};

const FRAME_STYLE_LABEL: Record<FigureFrameStyle, { key: string; fallback: string }> = {
  open: { key: "plots.figure.frame_style.open", fallback: "Open axes" },
  box: { key: "plots.figure.frame_style.box", fallback: "Full box" },
};

const TICK_DIRECTION_LABEL: Record<FigureTickDirection, { key: string; fallback: string }> = {
  out: { key: "plots.figure.tick_direction.out", fallback: "Outside" },
  in: { key: "plots.figure.tick_direction.in", fallback: "Inside" },
};

const PANEL_SPACING_LABEL: Record<FigurePanelSpacing, { key: string; fallback: string }> = {
  tight: { key: "plots.figure.panel_spacing.tight", fallback: "Tight" },
  normal: { key: "plots.figure.panel_spacing.normal", fallback: "Normal" },
  wide: { key: "plots.figure.panel_spacing.wide", fallback: "Wide" },
};

const RING =
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2 rounded-md";
const FIELD = cn(
  "bg-surface text-foreground border-border hover:border-node-border shadow-(--shadow-control) h-8 w-full min-w-0 shrink-0 border px-2 text-sm cursor-pointer",
  RING,
);
const ICON_BTN = cn(
  "text-muted-foreground hover:text-foreground hover:bg-hover inline-flex size-8 shrink-0 items-center",
  "cursor-pointer justify-center disabled:cursor-not-allowed disabled:opacity-40",
  RING,
);

/** At most two decimals, without trailing zeros. */
const short = (value: number): string => String(Number(value.toFixed(2)));

/** KB below one MB, MB above it (DATA_MODEL.md §2.9 preflight sizes). */
function formatFileSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;
}

function formatNames(formats: readonly FigureFormat[]): string {
  return formats.map((format) => FORMATS[format]).join(" / ");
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

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="text-muted-foreground flex min-w-0 flex-col gap-1 text-xs">
      {label}
      {children}
    </label>
  );
}

function withUnit(label: string, unit: string): string {
  return label.includes(unit) ? label : `${label} (${unit})`;
}

function Slide({
  label,
  unit,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  const id = useId();
  const shown = `${short(value)} ${unit}`;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] text-xs">
      <label htmlFor={id} className="text-muted-foreground">
        {label}
      </label>
      <span aria-hidden className="tabular-nums">
        {shown}
      </span>
      <Slider
        id={id}
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={shown}
        onChange={(event) => {
          onChange(Number(event.target.value));
        }}
        className="col-span-2"
      />
    </div>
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
  allowEmpty = false,
}: {
  label: string;
  value: number | null;
  min: number;
  max: number;
  step: number;
  onChange: (value: number | null) => void;
  placeholder?: string;
  allowEmpty?: boolean;
}) {
  const id = useId();
  // Keep half-typed input in a local draft; commit on Enter/blur and revert on Escape or invalid input.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value === null ? "" : String(value));
  const commit = () => {
    if (draft === null) return;
    const trimmed = draft.trim();
    setDraft(null);
    if (trimmed === "") {
      if (allowEmpty) onChange(null);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    onChange(Math.min(max, Math.max(min, parsed)));
  };
  return (
    <label htmlFor={id} className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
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
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setDraft(null);
          }
        }}
        className={cn(FIELD, "cursor-text tabular-nums")}
      />
    </label>
  );
}

/** Buttons of which one or several are on. */
function Toggles<T extends string | number>({
  label,
  items,
  on,
  onPick,
  buttonClassName,
}: {
  label: string;
  /** `show` is drawn instead of the name, which is then the tooltip. */
  items: readonly { value: T; name: string; show?: ReactNode }[];
  on: (value: T) => boolean;
  onPick: (value: T) => void;
  buttonClassName?: string;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs">
      <span id={id} className="text-muted-foreground">
        {label}
      </span>
      <div role="group" aria-labelledby={id} className="flex flex-wrap gap-1">
        {items.map(({ value, name, show }) => (
          <button
            key={value}
            type="button"
            aria-pressed={on(value)}
            aria-label={name}
            title={show === undefined ? undefined : name}
            onClick={() => {
              onPick(value);
            }}
            className={cn(
              "hover:bg-hover aria-pressed:border-primary aria-pressed:bg-selected aria-pressed:text-primary flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center border px-1.5",
              RING,
              buttonClassName,
            )}
          >
            {show ?? name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The entry of the size list that the settings are, `custom` when they are none of it. */
function sizeOf(state: FigureComposerInput): string {
  if (state.template !== "custom") {
    const names = { single: "one", one_and_half: "middle", double: "two" } as const;
    return `${GENERIC_JOURNAL} ${names[state.template]}`;
  }
  if (
    state.customWidthMm === SLIDE.customWidthMm &&
    state.customHeightMm === SLIDE.customHeightMm
  ) {
    return "slide";
  }
  const preset = JOURNAL_PRESETS[state.journal];
  const widths = preset?.widths_mm;
  if (
    state.journal !== GENERIC_JOURNAL &&
    preset !== undefined &&
    !JOURNAL_COLUMNS.some((name) => widths?.[name] !== null)
  ) {
    return state.journal;
  }
  const column =
    state.journal === GENERIC_JOURNAL
      ? undefined
      : JOURNAL_COLUMNS.find((name) => widths?.[name] === state.customWidthMm);
  return column === undefined ? "custom" : `${state.journal} ${column}`;
}

/** Publisher metadata and unconfirmed guidance for the journal chosen. */
function JournalInfo() {
  const { t } = useTranslation();
  const journal = useFigureComposer((state) => state.journal);
  const preset = JOURNAL_PRESETS[journal];
  if (preset === undefined || journal === GENERIC_JOURNAL) return null;
  if (preset.unconfirmed) {
    return (
      <p data-journal-unconfirmed className="text-state-warning text-xs">
        {t("plots.figure.journal.unconfirmed", {
          defaultValue: "Sizes are not confirmed: check the journal's guide.",
        })}
      </p>
    );
  }
  const dpi = Object.entries(preset.dpi).map(
    ([kind, value]) =>
      `${t(`plots.figure.journal.dpi_kind.${kind}`, {
        defaultValue: kind.charAt(0).toUpperCase() + kind.slice(1),
      })} ${String(value)}`,
  );
  const sourceName =
    preset.source?.startsWith("https://") === true
      ? new URL(preset.source).hostname
      : preset.source;
  return (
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
      {preset.source !== null && (
        <span title={`${preset.source} (${preset.verified_date ?? ""})`}>
          {t("plots.figure.journal.source", {
            defaultValue: "Source: {{source}}, checked {{date}}",
            source: sourceName,
            date: preset.verified_date,
          })}
        </span>
      )}
    </p>
  );
}

function Preflight({
  warnings,
  sizeWarnings,
  preflight,
}: {
  warnings: readonly FigureWarning[];
  sizeWarnings: ReturnType<typeof journalWarnings>;
  preflight: ReturnType<typeof computeLivePreflight>;
}) {
  const { t } = useTranslation();
  const exportState = useFigureComposer((state) => state.lastExport);
  const sizeText = `${preflight.widthMm.toFixed(1)} × ${preflight.heightMm.toFixed(1)} mm`;
  const pixelText = `${String(preflight.widthPx)} × ${String(preflight.heightPx)} px`;
  const dpiText = `${String(preflight.dpi)} DPI`;
  const fontText = `${String(preflight.minFontPt)} pt`;
  return (
    <section
      aria-label={t("plots.figure.preflight.title", { defaultValue: "Preflight" })}
      className="flex flex-col gap-1"
    >
      <dl className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs tabular-nums">
        <div className="flex items-baseline gap-1">
          <dt className="sr-only">{t("plots.figure.preflight.size", { defaultValue: "Size" })}</dt>
          <dd className="font-mono">{sizeText}</dd>
        </div>
        <div className="flex items-baseline gap-1">
          <dt className="sr-only">
            {t("plots.figure.preflight.pixels", { defaultValue: "Pixels" })}
          </dt>
          <dd className="font-mono">{pixelText}</dd>
        </div>
        <div className="flex items-baseline gap-1">
          <dt className="sr-only">{t("plots.figure.preflight.dpi", { defaultValue: "DPI" })}</dt>
          <dd className="font-mono">{dpiText}</dd>
        </div>
        <div className="flex items-baseline gap-1">
          <dt className="sr-only">{t("plots.figure.preflight.font", { defaultValue: "Font" })}</dt>
          <dd className="font-mono">{fontText}</dd>
        </div>
        {exportState !== null && (
          <div className="flex items-baseline gap-1">
            <dt className="sr-only">
              {t("plots.figure.preflight.file_size", { defaultValue: "File size" })}
            </dt>
            <dd className="font-mono">{formatFileSize(exportState.fileSizeBytes)}</dd>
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
            {t(FIGURE_WARNING_MESSAGE_KEYS[code], { defaultValue: WARNING_FALLBACK[code] })}
          </p>
        ))}
      </div>
    </section>
  );
}

/** `addSelectedFigure` leaves biplots out: take every panel of the figure it has just read instead. */
function addWholeFigure(
  queries: QueryClient,
  nodeId: string,
  t: ReturnType<typeof useTranslation>["t"],
): void {
  const projectId = useProject.getState().project?.project_id;
  const pipelineId = usePipeline.getState().meta?.pipeline_id;
  const answer = queries.getQueryData<{
    outputs: readonly { port_type: string; result_key: string }[];
  }>(["outputs", projectId, pipelineId, nodeId]);
  const key = answer?.outputs.find((output) => output.port_type === "Figure")?.result_key;
  const figure: unknown = queries.getQueryData(["viewer-figure", projectId, key]);
  if (!isFigure(figure)) return;
  const whole = figurePanels(figure, t).panels;
  const { panels, clearPanels, addPanel } = useFigureComposer.getState();
  // A chart that came from elsewhere meanwhile stays.
  if (!panels.every((panel) => whole.some((other) => samePanel(panel, other)))) return;
  clearPanels();
  for (const panel of whole) addPanel(panel);
}

/** Add the primary plot of one finished block to the composer, temporarily selecting it. */
async function addNodeToFigure(
  queries: QueryClient,
  nodeId: string,
  t: ReturnType<typeof useTranslation>["t"],
): Promise<void> {
  const state = usePipeline.getState();
  if (!state.nodes.some((node) => node.id === nodeId)) return;
  const before = state.nodes.filter((node) => node.selected === true).map((node) => node.id);
  state.onNodesChange(
    state.nodes.map((node) => ({ type: "select", id: node.id, selected: node.id === nodeId })),
  );
  try {
    await addSelectedFigure(queries, t);
    addWholeFigure(queries, nodeId, t);
  } finally {
    const now = usePipeline.getState();
    if (now.nodes.some((node) => node.id === nodeId)) {
      now.onNodesChange(
        now.nodes.map((node) => ({
          type: "select",
          id: node.id,
          selected: before.includes(node.id),
        })),
      );
    }
  }
}

function EmptyFigure() {
  const { t } = useTranslation();
  const provided = useContext(QueryClientContext);
  const fallback = useRef<QueryClient | null>(null);
  if (fallback.current === null) fallback.current = new QueryClient();
  const queries = provided ?? fallback.current;
  const nodes = usePipeline((state) => state.nodes);
  const runs = useRun((state) => state.nodes);
  const stale = useProject((state) => state.checked?.staleNodes);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [nothing, setNothing] = useState(false);
  const available = nodes.filter(
    (node) => runs[node.id]?.state === "done" && stale?.includes(node.id) !== true,
  );
  return (
    <div
      data-figure-empty
      className="text-muted-foreground mx-auto flex max-w-lg flex-col items-center gap-3 px-4 py-16 text-sm"
    >
      <p className="text-center text-balance">
        {t("plots.figure.empty", {
          button: t("plots.exploration.add_to_figure"),
          tab: t("right_drawer.tab.results"),
        })}
      </p>
      {available.length === 0 ? (
        <p className="text-xs">
          {t("plots.figure.no_finished_blocks", {
            defaultValue: "Run a plot or result node to add a panel.",
          })}
        </p>
      ) : (
        <Select
          aria-label={t("plots.figure.add_from_pipeline", {
            defaultValue: "Add panel from pipeline…",
          })}
          value=""
          disabled={busy}
          wrapperClassName="w-full max-w-sm"
          onChange={(event) => {
            const nodeId = event.target.value;
            if (nodeId === "") return;
            setBusy(true);
            setFailed(null);
            setNothing(false);
            void addNodeToFigure(queries, nodeId, t)
              .then(() => {
                setNothing(useFigureComposer.getState().panels.length === 0);
              })
              .catch((error: unknown) => {
                setFailed(error instanceof Error ? error.message : String(error));
              })
              .finally(() => {
                setBusy(false);
              });
          }}
        >
          <option value="" disabled>
            {t("plots.figure.add_from_pipeline", { defaultValue: "Add panel from pipeline…" })}
          </option>
          {available.map((node) => (
            <option key={node.id} value={node.id}>
              {blockName(node, t)}
            </option>
          ))}
        </Select>
      )}
      {nothing && (
        <p role="status" className="text-xs">
          {t("plots.figure.nothing_to_add", {
            defaultValue:
              "This node has no chart that can be added directly: a figure file holds only lines and points. A heat map over an axis can be added as lines from its result.",
          })}
        </p>
      )}
      {failed !== null && (
        <p role="alert" className="text-state-error text-xs">
          {t("plots.figure.add_failed", {
            defaultValue: "The panel could not be added: {{reason}}",
            reason: failed,
          })}
        </p>
      )}
    </div>
  );
}

export function FigureComposerTab() {
  const { t } = useTranslation();
  const projectId = useProject((state) => state.project?.project_id);
  const state = useFigureComposer();
  const { panels, formats, setSettings } = state;
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ path: string } | { error: Error } | null>(null);

  if (panels.length === 0) {
    return <EmptyFigure />;
  }

  const page = computeLivePreflight(state);
  const size = sizeOf(state);
  const several = panels.length > 1;
  const warnings: FigureWarning[] = [...page.warnings];
  if (state.lastExport !== null) {
    for (const code of state.lastExport.warnings) {
      if (isFigureWarning(code) && !warnings.includes(code)) warnings.push(code);
    }
    if (
      state.maxFileMb !== null &&
      state.lastExport.fileSizeBytes > state.maxFileMb * 1024 * 1024 &&
      !warnings.includes("FILE_SIZE_ABOVE_LIMIT")
    ) {
      warnings.push("FILE_SIZE_ABOVE_LIMIT");
    }
  }
  const sizeWarnings = journalWarnings(state, page);
  const columnNames: Record<JournalColumn, string> = {
    one: t("plots.figure.size.one"),
    middle: t("plots.figure.size.middle"),
    two: t("plots.figure.size.two"),
  };
  const journals = Object.entries(JOURNAL_PRESETS).map(([id, preset]) => {
    const columns = JOURNAL_COLUMNS.filter((column) => preset.widths_mm[column] !== null);
    const generic = id === GENERIC_JOURNAL;
    return {
      id,
      name: generic ? t("plots.figure.size.any_journal") : preset.label,
      journal: generic ? t("plots.figure.size.journal") : preset.label,
      columns,
      widths: preset.widths_mm,
    };
  });

  const pickSize = (next: string) => {
    // The large text of a slide is not for paper.
    const paper = size === "slide" ? { fontPt: 8, linePt: 1 } : {};
    if (next === "slide") {
      setSettings({ ...SLIDE, journal: GENERIC_JOURNAL });
    } else if (next === "custom") {
      setSettings({
        journal: GENERIC_JOURNAL,
        template: "custom",
        // One step beside a slide, which would be the slide again.
        customWidthMm: Math.round(page.widthMm) - (size === "slide" ? 1 : 0),
        customHeightMm: Math.round(page.heightMm),
      });
    } else {
      const [journal = GENERIC_JOURNAL, column] = next.split(" ");
      const chosen = journalColumnSettings(journal, column as JournalColumn);
      setSettings({
        ...paper,
        customHeightMm: null,
        ...(chosen ?? { journal, template: "custom" as const }),
      });
    }
  };

  const save = async () => {
    if (projectId === undefined) return;
    setSaving(true);
    setResult(null);
    const [first = "pdf"] = formats;
    const title = t("plots.figure.modal_title");
    try {
      if (formats.length === 1) {
        const path = await window.vibechem?.saveFile(title, `figure.${first}`, first);
        if (path == null) return;
        const job = await exportFigure(projectId, first, path, state);
        setResult({ path: job.output_path });
        state.setLastExport(jobToLastExport(job, first));
      } else {
        const folder = await window.vibechem?.pickFolder(title);
        if (folder == null) return;
        const jobs = await exportFigureBatch(projectId, folder, "figure", formats, state);
        setResult({ path: folder });
        const job = jobs.at(-1);
        const format = formats.at(-1);
        if (job !== undefined && format !== undefined) {
          state.setLastExport(jobToLastExport(job, format));
        }
      }
    } catch (error) {
      setResult({ error: error instanceof Error ? error : new Error(String(error)) });
    } finally {
      setSaving(false);
    }
  };

  const widthLabel = withUnit(t("plots.figure.width"), "mm");
  const heightLabel = withUnit(t("plots.figure.height"), "mm");
  const dpiLabel = t("plots.figure.preflight.dpi", { defaultValue: "DPI" });
  const autoHeight = t("plots.figure.auto_height", { defaultValue: "Auto height" });
  const auto = t("plots.viewer.resolution_auto", { defaultValue: "Auto" });

  return (
    <>
      <div className="grid min-h-0 grow gap-4 overflow-y-auto p-4 md:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="bg-surface-2 flex min-h-0 min-w-0 flex-col justify-center gap-3 self-start rounded-md p-4 md:sticky md:top-0 md:max-h-[calc(100dvh-11rem)] md:overflow-y-auto">
          <Preflight warnings={warnings} sizeWarnings={sizeWarnings} preflight={page} />
          <FigurePreview state={state} size={page} onText={state.setPanelText} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Field label={t("plots.figure.size.label")}>
            <Select
              wrapperClassName="w-full"
              value={size}
              onChange={(event) => {
                pickSize(event.target.value);
              }}
            >
              {journals.map(({ id, name, journal, columns, widths }) => (
                <optgroup key={id} label={name}>
                  {columns.length === 0 ? (
                    <option value={id}>{journal}</option>
                  ) : (
                    columns.map((column) => (
                      <option key={column} value={`${id} ${column}`}>
                        {t("plots.figure.size.entry", {
                          journal,
                          column: columnNames[column],
                          width: widths[column],
                        })}
                      </option>
                    ))
                  )}
                </optgroup>
              ))}
              <optgroup label={t("plots.figure.size.other")}>
                <option value="slide">{t("plots.figure.size.slide")}</option>
                <option value="custom">{t("plots.figure.size.custom")}</option>
              </optgroup>
            </Select>
          </Field>
          <JournalInfo />
          <Field label={t("plots.figure.aspect_ratio.label", { defaultValue: "Aspect ratio" })}>
            <Select
              wrapperClassName="w-full"
              value={state.aspectRatio}
              onChange={(event) => {
                setSettings({
                  aspectRatio: event.target.value as FigureAspectRatio,
                  customHeightMm: null,
                });
              }}
            >
              {ASPECT_RATIOS.map((ratio) => (
                <option key={ratio} value={ratio}>
                  {t(ASPECT_RATIO_LABEL[ratio].key, {
                    defaultValue: ASPECT_RATIO_LABEL[ratio].fallback,
                  })}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
            {state.template === "custom" && (
              <NumberField
                label={widthLabel}
                value={page.widthMm}
                min={20}
                max={500}
                step={1}
                onChange={(value) => {
                  if (value !== null) setSettings({ customWidthMm: value });
                }}
              />
            )}
            <NumberField
              label={heightLabel}
              placeholder={autoHeight}
              value={state.customHeightMm}
              min={20}
              max={600}
              step={1}
              allowEmpty
              onChange={(value) => {
                setSettings({ customHeightMm: value });
              }}
            />
            {state.customHeightMm !== null && (
              <Button
                className="text-xs"
                onClick={() => {
                  setSettings({ customHeightMm: null });
                }}
              >
                {autoHeight}
              </Button>
            )}
            <NumberField
              label={dpiLabel}
              value={state.dpi}
              min={72}
              max={1200}
              step={1}
              onChange={(value) => {
                if (value !== null) setSettings({ dpi: value });
              }}
            />
            <NumberField
              label={t("plots.figure.max_file_size", { defaultValue: "Max file size (MB)" })}
              value={state.maxFileMb}
              min={0.1}
              max={1000}
              step={0.1}
              allowEmpty
              onChange={(value) => {
                setSettings({ maxFileMb: value });
              }}
            />
          </div>
          <Slide
            label={t("plots.figure.font_size")}
            unit="pt"
            value={state.fontPt}
            min={4}
            max={24}
            step={0.5}
            onChange={(fontPt) => {
              setSettings({ fontPt });
            }}
          />
          <Slide
            label={t("plots.figure.line_width")}
            unit="pt"
            value={state.linePt}
            min={0.25}
            max={4}
            step={0.25}
            onChange={(linePt) => {
              setSettings({ linePt });
            }}
          />
          <Toggles
            label={t("plots.figure.colours")}
            buttonClassName="min-w-[3.25rem]"
            items={PALETTES.map((palette) => ({
              value: palette,
              name: t(`plots.figure.palettes.${palette}`, {
                defaultValue: PALETTE_FALLBACK[palette],
              }),
              show: [0, 1, 2, 3].map((index) => (
                <span
                  key={index}
                  aria-hidden
                  className="h-4 w-2.5"
                  style={{ backgroundColor: paletteColour(palette, index, 4) }}
                />
              )),
            }))}
            on={(palette) => palette === state.palette}
            onPick={(palette) => {
              setSettings({ palette });
            }}
          />
          <div className="flex flex-col gap-2.5">
            <Toggles
              label={t("plots.figure.frame_style.label", { defaultValue: "Frame" })}
              items={FRAME_STYLES.map((style) => ({
                value: style,
                name: t(FRAME_STYLE_LABEL[style].key, {
                  defaultValue: FRAME_STYLE_LABEL[style].fallback,
                }),
              }))}
              on={(style) => style === state.frameStyle}
              onPick={(frameStyle) => {
                setSettings({ frameStyle });
              }}
            />
            <Toggles
              label={t("plots.figure.tick_direction.label", { defaultValue: "Tick marks" })}
              items={TICK_DIRECTIONS.map((dir) => ({
                value: dir,
                name: t(TICK_DIRECTION_LABEL[dir].key, {
                  defaultValue: TICK_DIRECTION_LABEL[dir].fallback,
                }),
              }))}
              on={(dir) => dir === state.tickDirection}
              onPick={(tickDirection) => {
                setSettings({ tickDirection });
              }}
            />
            <Toggles
              label={t("plots.figure.panel_spacing.label", {
                defaultValue: "Space between panels",
              })}
              items={PANEL_SPACINGS.map((spacing) => ({
                value: spacing,
                name: t(PANEL_SPACING_LABEL[spacing].key, {
                  defaultValue: PANEL_SPACING_LABEL[spacing].fallback,
                }),
              }))}
              on={(spacing) => spacing === state.panelSpacing}
              onPick={(panelSpacing) => {
                setSettings({ panelSpacing });
              }}
            />
            <OptionCheck
              label={t("plots.figure.show_grid", { defaultValue: "Gridlines" })}
              checked={state.showGrid}
              onChange={(showGrid) => {
                setSettings({ showGrid });
              }}
            />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-muted-foreground text-xs">{t("plots.figure.charts")}</span>
            <ul className="flex flex-col">
              {panels.map((panel, index) => {
                const name = panel.title ?? panel.y_label ?? t("plots.figure.chart_title");
                return (
                  <li key={panel.id} className="flex items-center text-sm">
                    <span title={name} className="min-w-0 flex-1 truncate">
                      {several && (
                        <b className="mr-2">{panelLetter(index, state.panelLetterStyle)}</b>
                      )}
                      {name}
                    </span>
                    {several && (
                      <>
                        <button
                          type="button"
                          aria-label={t("plots.figure.move_up")}
                          title={t("plots.figure.move_up")}
                          disabled={index === 0}
                          onClick={() => {
                            state.movePanel(index, -1);
                          }}
                          className={ICON_BTN}
                        >
                          <ArrowUp aria-hidden size={16} />
                        </button>
                        <button
                          type="button"
                          aria-label={t("plots.figure.move_down")}
                          title={t("plots.figure.move_down")}
                          disabled={index === panels.length - 1}
                          onClick={() => {
                            state.movePanel(index, 1);
                          }}
                          className={ICON_BTN}
                        >
                          <ArrowDown aria-hidden size={16} />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      aria-label={t("plots.figure.remove")}
                      title={t("plots.figure.remove")}
                      onClick={() => {
                        state.removePanel(panel.id);
                      }}
                      className={ICON_BTN}
                    >
                      <Trash2 aria-hidden size={16} />
                    </button>
                  </li>
                );
              })}
            </ul>
            <Button
              className="self-start text-xs"
              disabled={saving}
              onClick={() => {
                state.clearPanels();
              }}
            >
              {t("plots.figure.clear_all", { defaultValue: "Clear all" })}
            </Button>
          </div>
          {several && (
            <>
              <Toggles
                label={t("plots.figure.columns")}
                items={Array.from({ length: Math.min(MAX_COLUMNS, panels.length) }, (_, index) => ({
                  value: index + 1,
                  name: String(index + 1),
                }))}
                on={(count) => count === page.columns}
                onPick={(columnsOverride) => {
                  setSettings({ columnsOverride });
                }}
              />
              <Field label={t("plots.figure.rows", { defaultValue: "Rows" })}>
                <Select
                  wrapperClassName="w-full"
                  value={state.rowsOverride === null ? "" : String(state.rowsOverride)}
                  onChange={(event) => {
                    setSettings({
                      rowsOverride: event.target.value === "" ? null : Number(event.target.value),
                    });
                  }}
                >
                  <option value="">{auto}</option>
                  {ROW_COUNTS.map((count) => (
                    <option key={count} value={String(count)}>
                      {String(count)}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
          <Toggles
            label={t("plots.figure.formats")}
            items={(Object.keys(FORMATS) as FigureFormat[]).map((value) => ({
              value,
              name: FORMATS[value],
            }))}
            on={(value) => formats.includes(value)}
            onPick={state.toggleFormat}
          />
          {formats.length === 1 && (
            <p data-last-format-note className="text-muted-foreground text-xs">
              {t("plots.figure.keep_one_format", {
                defaultValue: "At least one file type is needed; the last one cannot be unchecked.",
              })}
            </p>
          )}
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
          <MoreOptions pixels={`${String(page.widthPx)} × ${String(page.heightPx)}`} />
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-3">
        {result !== null && (
          <p
            role={"error" in result ? "alert" : "status"}
            className={cn(
              "min-w-0 flex-1 text-xs break-words",
              "error" in result ? "text-state-error" : "text-muted-foreground",
            )}
          >
            {"error" in result
              ? exportErrorText(result.error, t)
              : t("predict.saved_model", { file: result.path })}
          </p>
        )}
        <Button
          variant="primary"
          className="text-xs"
          disabled={saving || projectId === undefined}
          onClick={() => {
            void save();
          }}
        >
          {saving
            ? t("plots.figure.exporting", { defaultValue: "Exporting…" })
            : t("plots.figure.export", { defaultValue: "Export" })}
        </Button>
      </div>
    </>
  );
}

/** What most figures do not need. An option that would change nothing is not shown. */
function MoreOptions({ pixels }: { pixels: string }) {
  const { t } = useTranslation();
  const state = useFigureComposer();
  const { panels, formats, setSettings } = state;
  const several = panels.length > 1;
  const raster = formats.includes("tiff") || formats.includes("png");
  const editablePanels = panels
    .map((panel, at) => ({ panel, at }))
    .filter(({ panel }) => panel.series.length <= MAX_LEGEND_SERIES);
  return (
    <details className="min-w-0">
      <summary
        className={cn(
          "text-muted-foreground hover:text-foreground w-fit cursor-pointer py-2 text-xs font-medium",
          RING,
        )}
      >
        {t("plots.figure.more")}
      </summary>
      <div className="flex flex-col gap-3 pt-1">
        {several && (
          <Field label={t("plots.figure.letters")}>
            <Select
              wrapperClassName="w-full"
              value={state.panelLabels ? state.panelLetterStyle : "none"}
              onChange={(event) => {
                const { value } = event.target;
                setSettings(
                  value === "none"
                    ? { panelLabels: false }
                    : { panelLabels: true, panelLetterStyle: value as PanelLetterStyle },
                );
              }}
            >
              {LETTER_STYLES.map((style) => (
                <option key={style} value={style}>
                  {[0, 1, 2].map((index) => panelLetter(index, style)).join(", ")}
                </option>
              ))}
              <option value="none">{t("plots.figure.no_letters")}</option>
            </Select>
          </Field>
        )}
        {raster && (
          <Field label={t("plots.figure.sharpness")}>
            <Select
              wrapperClassName="w-full"
              value={String(state.dpi)}
              onChange={(event) => {
                setSettings({ dpi: Number(event.target.value) });
              }}
            >
              {[...new Set([...SHARPNESS, state.dpi])]
                .sort((a, b) => a - b)
                .map((dpi) => (
                  <option key={dpi} value={String(dpi)}>
                    {t("plots.figure.dpi", { dpi })}
                  </option>
                ))}
            </Select>
            <span className="tabular-nums">{t("plots.figure.pixels", { pixels })}</span>
          </Field>
        )}
        <div className="flex flex-col">
          {several && (
            <OptionCheck
              label={t("plots.figure.share_x")}
              checked={state.shareX}
              onChange={(shareX) => {
                setSettings({ shareX });
              }}
            />
          )}
          {several && (
            <OptionCheck
              label={t("plots.figure.share_y")}
              checked={state.shareY}
              onChange={(shareY) => {
                setSettings({ shareY });
              }}
            />
          )}
          {several && (
            <OptionCheck
              label={t("plots.figure.shared_legend")}
              checked={state.sharedLegend}
              onChange={(sharedLegend) => {
                setSettings({ sharedLegend });
              }}
            />
          )}
          <OptionCheck
            label={t("plots.figure.provenance")}
            checked={state.provenance}
            onChange={(provenance) => {
              setSettings({ provenance });
            }}
          />
        </div>
        {editablePanels.length > 0 && (
          <fieldset className="flex min-w-0 flex-col gap-1">
            <legend className="text-muted-foreground pb-1 text-xs">
              {t("plots.figure.legend_names")}
            </legend>
            {editablePanels.flatMap(({ panel, at }) =>
              panel.series.map((series, index) => {
                const letter = several ? panelLetter(at, state.panelLetterStyle) : "";
                const name = t("plots.figure.series_name", {
                  number: `${letter}${String(index + 1)}`,
                });
                return (
                  <input
                    key={`${panel.id} ${String(index)}`}
                    type="text"
                    aria-label={name}
                    placeholder={name}
                    value={series.label ?? ""}
                    onChange={(event) => {
                      state.setSeriesLabel(panel.id, index, event.target.value);
                    }}
                    className={cn(FIELD, "cursor-text")}
                  />
                );
              }),
            )}
          </fieldset>
        )}
      </div>
    </details>
  );
}
