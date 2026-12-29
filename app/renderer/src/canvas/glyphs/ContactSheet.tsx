// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/glyphs/ContactSheet.tsx — dev-only review page for T4.04g (contact-sheet.html).
//
// Shows the block widget at its three zoom levels (Stripe near, Chip pill middle, Chip circle far;
// decided by Quan 2026-12-05), the port shapes, every glyph at 16/24/48 px, the S3 study sheet
// (`?s3`), and the 4-theme/width/scale stress sheet (`?stress`). URL parameters:
// `theme=<daylight|golden-hour|moonlight|campfire>` (`dark` = campfire), `stroke=2` (glyph stroke variant), `s3`, `stress`.
// English-only review tool, not part of the app: its headings are not i18n strings.
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { BlockWidget, type BlockWidgetProps } from "@/canvas/BlockWidget";
import type { Zoom } from "@/canvas/cardLook";
import { PortShape, type PortType } from "@/canvas/PortShape";
import { LANGUAGES, type Language, setLanguage } from "@/i18n";
import { THEMES } from "@/settings/theme";
import { Button } from "@/ui/Button";

import { Glyph } from "./Glyph";
import { BLOCK_CLASSES, GLYPHS, S3_GLYPHS } from "./glyphs";

const params = new URLSearchParams(location.search);
const STROKE = params.get("stroke") === "2" ? 2 : 1.5;

const ZOOMS: { zoom: Zoom; scale: number; label: string }[] = [
  {
    zoom: "far",
    scale: 0.5,
    label: "far (canvas zoom 50 % and below): Chip circle, glyph + state",
  },
  { zoom: "middle", scale: 0.75, label: "middle (75 %): Chip pill, + title" },
  { zoom: "near", scale: 1, label: "near (100 %): Stripe, + summary, port names, sparkline" },
];

const SPECTRUM = Array.from(
  { length: 60 },
  (_, i) => Math.sin(i / 6) + 0.6 * Math.sin(i / 2.3) + i / 30,
);
type Demo = Omit<BlockWidgetProps, "zoom">;
const S = (name: string, type: PortType = "Spectra", missing?: boolean) => ({
  name,
  type,
  missing,
});
const DEMO: Demo[] = [
  {
    glyph: "data.dataset",
    titleKey: "blocks.data.dataset.title",
    summary: "120 × 1,557",
    state: "done",
    inputs: [],
    outputs: [S("spectra")],
    sparkline: SPECTRUM,
  },
  {
    glyph: "preprocess.snv",
    titleKey: "blocks.preprocess.snv.title",
    summary: "per spectrum",
    state: "done",
    warning: true,
    fitted: true,
    inputs: [S("spectra")],
    outputs: [S("spectra")],
    sparkline: SPECTRUM.map((v) => v * 0.7),
  },
  {
    glyph: "preprocess.savgol",
    titleKey: "blocks.preprocess.savgol.title",
    summary: "w=15 · p=2 · d=1",
    state: "stale",
    inputs: [S("spectra")],
    outputs: [S("spectra")],
    sparkline: SPECTRUM.map((v, i) => v - (SPECTRUM[i - 1] ?? v)),
  },
  {
    glyph: "preprocess.msc",
    titleKey: "blocks.preprocess.msc.title",
    summary: "ref=mean",
    state: "running",
    progress: 0.6,
    fitted: true,
    inputs: [S("spectra"), S("reference")],
    outputs: [S("spectra"), S("transform", "Transform")],
  },
  {
    glyph: "model.pls",
    titleKey: "blocks.model.pls.title",
    summary: "LV=8 · SIMPLS",
    state: "error",
    fitted: true,
    inputs: [S("spectra"), S("y_transform", "Transform")],
    outputs: [S("predictions", "Table"), S("model", "Model")],
  },
  {
    glyph: "validate.kfold",
    titleKey: "blocks.validate.kfold.title",
    summary: "k=5 · seed=7",
    state: "queued",
    selected: true,
    inputs: [S("spectra")],
    outputs: [S("folds", "Folds")],
  },
  {
    glyph: "preprocess.detrend",
    titleKey: "blocks.preprocess.detrend.title",
    summary: "order=2",
    state: "idle",
    inputs: [S("spectra")],
    outputs: [S("spectra")],
  },
  {
    glyph: "validate.cv",
    titleKey: "blocks.validate.cv.title",
    summary: "RMSECV",
    state: "idle",
    inputs: [S("model", "Model", true), S("folds", "Folds")],
    outputs: [S("results", "Results"), S("model", "Model")],
  },
];

function H2({ children }: { children: string }) {
  return <h2 className="mt-10 mb-3 text-base font-semibold">{children}</h2>;
}

function WidgetSection() {
  return (
    <section>
      <H2>Block widget</H2>
      <div className="bg-background border-border space-y-8 rounded-lg border bg-[radial-gradient(var(--border)_1px,transparent_1px)] [background-size:16px_16px] p-8">
        {ZOOMS.map(({ zoom, scale, label }) => (
          <div key={zoom}>
            <p className="text-muted-foreground mb-3 font-mono text-xs">{label}</p>
            <div className="flex flex-wrap items-start gap-x-10 gap-y-6" style={{ zoom: scale }}>
              {DEMO.map((d) => (
                <BlockWidget key={d.glyph} {...d} zoom={zoom} />
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="text-muted-foreground mt-2 text-xs">
        States left to right: done · done with a warning ("check this result", fitted) · ready to
        run (ring with a gap) · running 60 % (ink-blue arc on the grey track, fitted) · error
        (blocked sign) · queued (dashes turning; shown selected) · idle connected · idle unconnected
        (missing required input). Done: darker node border. No ring is filled.
      </p>
    </section>
  );
}

const PORT_TYPES: PortType[] = [
  "Spectra",
  "Table",
  "Model",
  "Transform",
  "Folds",
  "Results",
  "ImageCube",
];
function PortSection() {
  return (
    <section>
      <H2>Port shapes (UI_GUIDE §6; Transform = A, diamond_outline)</H2>
      <div className="flex flex-wrap gap-6">
        {PORT_TYPES.map((p) => (
          <span key={p} className="flex items-center gap-2 font-mono text-xs">
            <PortShape type={p} size={14} /> {p}
          </span>
        ))}
        <span className="flex items-center gap-2 font-mono text-xs">
          <PortShape type="Model" missing size={14} /> missing required input
        </span>
      </div>
    </section>
  );
}

function GlyphSection() {
  return (
    <section>
      <H2>{`Glyphs — stroke ${String(STROKE)} px (stroke=2 in the URL for the bolder variant); * = provisional key`}</H2>
      {BLOCK_CLASSES.map((cls) => {
        const entries = Object.entries(GLYPHS).filter(([, g]) => g.cls === cls);
        if (entries.length === 0) return null;
        return (
          <div key={cls} className="mb-6">
            <h3 className="mb-2 flex items-center gap-2 text-[13px] font-semibold">
              <span className="h-3 w-[3px]" style={{ background: `var(--block-${cls})` }} />
              {cls}
            </h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
              {entries.map(([id, g]) => (
                <figure key={id} className="bg-surface border-border rounded-lg border p-2">
                  <div className="flex items-end gap-3" style={{ color: `var(--block-${cls})` }}>
                    <Glyph name={id} size={48} stroke={STROKE} />
                    <Glyph name={id} size={24} stroke={STROKE} />
                    <Glyph name={id} size={16} stroke={STROKE} />
                    <span className="text-foreground">
                      <Glyph name={id} size={16} stroke={STROKE} />
                    </span>
                  </div>
                  <figcaption className="text-muted-foreground mt-1 truncate font-mono text-[10px]">
                    {id}
                    {g.provisional === true ? " *" : ""}
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        );
      })}
      <p className="text-muted-foreground text-xs">
        Each card: 48 · 24 · 16 px in the class tint, then 16 px in greyscale (§4.1: two methods of
        one class must differ in greyscale at 16 px).
      </p>
    </section>
  );
}

/** S3 recognition study: 20 glyphs, numbered, no labels, no class tint (UI_GUIDE.md §4.1). */
export function S3Sheet() {
  return (
    <main className="mx-auto max-w-3xl p-10">
      <h1 className="text-xl font-semibold">Symbol study S3</h1>
      <p className="text-muted-foreground mt-1 text-sm">
        Write what each symbol does in a pipeline of spectral data analysis. Guessing is fine.
      </p>
      <ol className="mt-8 grid grid-cols-5 gap-6">
        {S3_GLYPHS.map((id, i) => (
          <li
            key={id}
            className="border-border flex flex-col items-center gap-2 rounded-lg border p-3"
          >
            <Glyph name={id} size={48} stroke={STROKE} />
            <span className="font-mono text-sm">{i + 1}</span>
            <span className="border-border mt-6 w-full border-b" />
          </li>
        ))}
      </ol>
    </main>
  );
}

/** Phase 7 dev stress workbench (`?stress`): live width, font-scale, language and 4-theme check. */
export function StressSheet() {
  const { i18n } = useTranslation();
  const [width, setWidth] = useState(320);
  const [fontPx, setFontPx] = useState(14);
  const activeLang = (LANGUAGES.find((l) => l === i18n.language) ?? "en") as Language;

  return (
    <main className="p-6 pb-20">
      <div className="bg-surface border-border mb-6 flex flex-wrap items-center gap-4 rounded-lg border p-4">
        <div className="flex items-center gap-1.5">
          <span className="text-muted-foreground text-xs font-medium">Language:</span>
          {LANGUAGES.map((lang) => (
            <Button
              key={lang}
              variant={activeLang === lang ? "primary" : "outline"}
              className="uppercase"
              onClick={() => setLanguage(lang)}
            >
              {lang}
            </Button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground font-medium">Width</span>
          <input
            type="range"
            min={220}
            max={640}
            step={10}
            value={width}
            onChange={(e) => setWidth(Number(e.target.value))}
          />
          <span className="w-[6ch] font-mono tabular-nums">{`${String(width)} px`}</span>
        </label>
        <label className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground font-medium">Font scale</span>
          <input
            type="range"
            min={12}
            max={24}
            step={1}
            value={fontPx}
            onChange={(e) => setFontPx(Number(e.target.value))}
          />
          <span className="w-[5ch] font-mono tabular-nums">{`${String(fontPx)} px`}</span>
        </label>
        <Button
          variant="outline"
          onClick={() => {
            setWidth(320);
            setFontPx(14);
          }}
        >
          Reset
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {THEMES.map((theme) => (
          <section
            key={theme}
            data-theme={theme}
            className="bg-background text-foreground border-border overflow-x-auto rounded-lg border p-4"
          >
            <h2 className="text-muted-foreground mb-3 font-mono text-xs font-semibold uppercase">
              {theme}
            </h2>
            <div
              className="bg-surface border-border flex flex-col gap-3 rounded-md border p-3"
              style={{ width: `${String(width)}px`, fontSize: `${String(fontPx)}px` }}
            >
              <BlockWidget
                glyph="validate.nested_cv"
                titleKey="blocks.validate.nested_cv.title"
                summary="10x10 outer · 252 candidates · RMSECV 0.2445 octane units"
                state="done"
                warning
                fitted
                inputs={[S("model", "Model"), S("folds", "Folds"), S("spectra")]}
                outputs={[S("results", "Results"), S("model", "Model")]}
                sparkline={SPECTRUM}
                zoom="near"
              />
              <div className="flex flex-wrap items-center gap-4">
                <BlockWidget
                  glyph="model.pls"
                  titleKey="blocks.model.pls.title"
                  summary="LV=8 · SIMPLS"
                  state="error"
                  fitted
                  inputs={[S("spectra"), S("y_transform", "Transform")]}
                  outputs={[S("predictions", "Table"), S("model", "Model")]}
                  zoom="middle"
                />
                <BlockWidget
                  glyph="preprocess.msc"
                  titleKey="blocks.preprocess.msc.title"
                  summary="ref=mean"
                  state="running"
                  progress={0.6}
                  fitted
                  inputs={[S("spectra")]}
                  outputs={[S("spectra")]}
                  zoom="far"
                />
              </div>
              <div className="flex min-w-0 flex-wrap gap-2">
                <Button variant="primary">Run</Button>
                <Button variant="outline">Inspector</Button>
                <Button variant="outline" className="text-destructive border-destructive/40">
                  Delete
                </Button>
              </div>
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}

export function ContactSheet() {
  return (
    <main className="p-8 pb-24">
      <h1 className="text-xl font-semibold">VibeChem glyph and block widget contact sheet</h1>
      <p className="text-muted-foreground mt-1 text-sm">
        Mark glyphs to redraw. URL: theme=daylight|golden-hour|moonlight|campfire (dark = campfire)
        · stroke=2 · s3 (study sheet) · stress (4-theme/width/scale stress sheet).
      </p>
      <WidgetSection />
      <PortSection />
      <GlyphSection />
    </main>
  );
}
