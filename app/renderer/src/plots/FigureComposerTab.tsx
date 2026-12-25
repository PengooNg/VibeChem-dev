// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/FigureComposerTab.tsx — figure composer: the page first, beside it the choices a
// paper or a talk asks for, and the button that saves the files (DATA_MODEL.md §2.9; the wire requests
// are built by figureComposer.ts).
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { useProject } from "@/state/project";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import {
  computeLivePreflight,
  exportFigure,
  exportFigureBatch,
  type FigureComposerInput,
  type FigureFormat,
  GENERIC_JOURNAL,
  JOURNAL_COLUMNS,
  JOURNAL_PRESETS,
  type JournalColumn,
  journalColumnSettings,
  journalWarnings,
  MAX_COLUMNS,
  MAX_LEGEND_SERIES,
  panelLetter,
  type PanelLetterStyle,
  SLIDE,
  useFigureComposer,
} from "./figureComposer";
import { FigurePreview } from "./FigureComposerPreview";
import { paletteColour, PALETTES } from "./palette";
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

const RING =
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2 rounded-md";
const FIELD = cn(
  "bg-surface-2 text-foreground h-8 w-full min-w-0 shrink-0 border px-2 text-sm",
  RING,
);
const ICON_BTN = cn(
  "text-muted-foreground hover:text-foreground hover:bg-surface-2 inline-flex size-8 shrink-0 items-center",
  "cursor-pointer justify-center disabled:cursor-not-allowed disabled:opacity-40",
  RING,
);

/** At most two decimals, without trailing zeros. */
const short = (value: number): string => String(Number(value.toFixed(2)));

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="text-muted-foreground flex min-w-0 flex-col gap-1 text-xs">
      {label}
      {children}
    </label>
  );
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
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={shown}
        onChange={(event) => {
          onChange(Number(event.target.value));
        }}
        className={cn("accent-primary col-span-2 m-0 h-8 w-full cursor-pointer", RING)}
      />
    </div>
  );
}

/** Buttons of which one or several are on. */
function Toggles<T extends string | number>({
  label,
  items,
  on,
  onPick,
}: {
  label: string;
  /** `show` is drawn instead of the name, which is then the tooltip. */
  items: readonly { value: T; name: string; show?: ReactNode }[];
  on: (value: T) => boolean;
  onPick: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs">
      <span id={id} className="text-muted-foreground">
        {label}
      </span>
      <div role="group" aria-labelledby={id} className="flex gap-1">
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
              "hover:bg-surface-2 aria-pressed:border-primary aria-pressed:bg-surface-2 aria-pressed:text-primary flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center border",
              RING,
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
  const widths = JOURNAL_PRESETS[state.journal]?.widths_mm;
  const column =
    state.journal === GENERIC_JOURNAL
      ? undefined
      : JOURNAL_COLUMNS.find((name) => widths?.[name] === state.customWidthMm);
  return column === undefined ? "custom" : `${state.journal} ${column}`;
}

export function FigureComposerTab() {
  const { t } = useTranslation();
  const projectId = useProject((state) => state.project?.project_id);
  const state = useFigureComposer();
  const { panels, formats, setSettings } = state;
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ path: string } | { error: Error } | null>(null);

  if (panels.length === 0) {
    return (
      <p data-figure-empty className="text-muted-foreground mx-auto max-w-md px-4 py-16 text-sm">
        {t("plots.figure.empty", {
          button: t("plots.exploration.add_to_figure"),
          tab: t("right_drawer.tab.results"),
        })}
      </p>
    );
  }

  const page = computeLivePreflight(state);
  const size = sizeOf(state);
  const several = panels.length > 1;
  const columnNames: Record<JournalColumn, string> = {
    one: t("plots.figure.size.one"),
    middle: t("plots.figure.size.middle"),
    two: t("plots.figure.size.two"),
  };
  // Publishers that state no width have nothing to choose here.
  const journals = Object.entries(JOURNAL_PRESETS).flatMap(([id, preset]) => {
    const columns = JOURNAL_COLUMNS.filter((column) => preset.widths_mm[column] !== null);
    const generic = id === GENERIC_JOURNAL;
    const name = generic ? t("plots.figure.size.any_journal") : preset.label;
    const journal = generic ? t("plots.figure.size.journal") : preset.label;
    return columns.length === 0 ? [] : [{ id, name, journal, columns, widths: preset.widths_mm }];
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
      const [journal = GENERIC_JOURNAL, column = "one"] = next.split(" ");
      const chosen = journalColumnSettings(journal, column as JournalColumn);
      setSettings({ ...paper, customHeightMm: null, ...chosen });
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
      } else {
        const folder = await window.vibechem?.pickFolder(title);
        if (folder == null) return;
        await exportFigureBatch(projectId, folder, "figure", formats, state);
        setResult({ path: folder });
      }
    } catch (error) {
      setResult({ error: error instanceof Error ? error : new Error(String(error)) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="grid min-h-0 grow gap-4 overflow-y-auto p-4 md:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="bg-surface-2 flex min-w-0 flex-col justify-center gap-3 self-start rounded-md p-4 md:sticky md:top-0">
          <FigurePreview state={state} size={page} onText={state.setPanelText} />
          <div role="status" className="flex flex-col gap-1">
            {journalWarnings(state, page).map(({ code, value, limit }) => (
              <p key={code} data-preflight-warning={code} className="text-state-warning text-xs">
                {t(`plots.figure.warnings.${code}`, { value: short(value), limit: short(limit) })}
              </p>
            ))}
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Field label={t("plots.figure.size.label")}>
            <select
              value={size}
              onChange={(event) => {
                pickSize(event.target.value);
              }}
              className={FIELD}
            >
              {journals.map(({ id, name, journal, columns, widths }) => (
                <optgroup key={id} label={name}>
                  {columns.map((column) => (
                    <option key={column} value={`${id} ${column}`}>
                      {t("plots.figure.size.entry", {
                        journal,
                        column: columnNames[column],
                        width: widths[column],
                      })}
                    </option>
                  ))}
                </optgroup>
              ))}
              <optgroup label={t("plots.figure.size.other")}>
                <option value="slide">{t("plots.figure.size.slide")}</option>
                <option value="custom">{t("plots.figure.size.custom")}</option>
              </optgroup>
            </select>
          </Field>
          {size === "custom" && (
            <Slide
              label={t("plots.figure.width")}
              unit="mm"
              value={page.widthMm}
              min={40}
              max={300}
              step={1}
              onChange={(customWidthMm) => {
                setSettings({ customWidthMm });
              }}
            />
          )}
          {size !== "slide" && (
            <Slide
              label={t("plots.figure.height")}
              unit="mm"
              value={Math.round(page.heightMm)}
              min={30}
              max={300}
              step={1}
              onChange={(customHeightMm) => {
                setSettings({ customHeightMm });
              }}
            />
          )}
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
            items={PALETTES.map((palette) => ({
              value: palette,
              name: t(`plots.figure.palettes.${palette}`),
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
          <div className="flex flex-col gap-1">
            <span className="text-muted-foreground text-xs">{t("plots.figure.charts")}</span>
            <ul className="flex flex-col">
              {panels.map((panel, index) => {
                const name = panel.title ?? panel.y_label ?? t("plots.figure.chart_title");
                return (
                  <li key={panel.id} className="flex items-center text-sm">
                    <span title={name} className="min-w-0 flex-1 truncate">
                      {several && <b className="mr-2">{panelLetter(index, "a")}</b>}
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
          </div>
          {several && (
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
              ? errorText(result.error, t)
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
          {t("plots.figure.save", {
            formats: formats.map((value) => FORMATS[value]).join(", "),
            size: `${String(Math.round(page.widthMm))} × ${String(Math.round(page.heightMm))} mm`,
          })}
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
  const distinctNames = new Set(
    panels.flatMap((panel) => panel.series.map((series) => series.label ?? "").filter(Boolean)),
  );
  const named = distinctNames.size > 0 && distinctNames.size <= MAX_LEGEND_SERIES;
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
            <select
              value={state.panelLabels ? state.panelLetterStyle : "none"}
              onChange={(event) => {
                const { value } = event.target;
                setSettings(
                  value === "none"
                    ? { panelLabels: false }
                    : { panelLabels: true, panelLetterStyle: value as PanelLetterStyle },
                );
              }}
              className={FIELD}
            >
              {LETTER_STYLES.map((style) => (
                <option key={style} value={style}>
                  {[0, 1, 2].map((index) => panelLetter(index, style)).join(", ")}
                </option>
              ))}
              <option value="none">{t("plots.figure.no_letters")}</option>
            </select>
          </Field>
        )}
        {raster && (
          <Field label={t("plots.figure.sharpness")}>
            <select
              value={String(state.dpi)}
              onChange={(event) => {
                setSettings({ dpi: Number(event.target.value) });
              }}
              className={FIELD}
            >
              {[...new Set([...SHARPNESS, state.dpi])]
                .sort((a, b) => a - b)
                .map((dpi) => (
                  <option key={dpi} value={String(dpi)}>
                    {t("plots.figure.dpi", { dpi })}
                  </option>
                ))}
            </select>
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
          {several && named && (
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
                const letter = several ? panelLetter(at, "a") : "";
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
