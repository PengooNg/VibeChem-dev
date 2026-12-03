// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/glyphs/ContactSheet.tsx — dev-only review page for T4.04g (contact-sheet.html).
//
// Shows the block widget variants (prototype picker), the port shapes with the `Transform`
// candidates, every glyph at 16/24/48 px, and the S3 study sheet (`?s3`). URL parameters:
// `v=1|2|3` widget variant, `theme=dark`, `stroke=2` (glyph stroke variant), `s3`.
// English-only review tool, not part of the app: its headings are not i18n strings.
import { useLayoutEffect, useRef, useState } from "react";

import {
  BlockWidget,
  type BlockWidgetProps,
  type WidgetVariant,
  type Zoom,
} from "@/canvas/BlockWidget";
import { PortShape, type PortType, type TransformShape } from "@/canvas/PortShape";

import { Glyph } from "./Glyph";
import { BLOCK_CLASSES, GLYPHS, S3_GLYPHS } from "./glyphs";

const params = new URLSearchParams(location.search);
const STROKE = params.get("stroke") === "2" ? 2 : 1.5;

const VARIANTS: { id: WidgetVariant; name: string }[] = [
  { id: "stripe", name: "Stripe" },
  { id: "tile", name: "Tile" },
  { id: "chip", name: "Chip" },
];
const ZOOMS: { zoom: Zoom; scale: number; label: string }[] = [
  { zoom: "far", scale: 0.5, label: "far (canvas zoom 50 %): glyph + state" },
  { zoom: "middle", scale: 0.75, label: "middle (75 %): + title" },
  { zoom: "near", scale: 1, label: "near (100 %): + summary, port names, sparkline" },
];

const SPECTRUM = Array.from(
  { length: 60 },
  (_, i) => Math.sin(i / 6) + 0.6 * Math.sin(i / 2.3) + i / 30,
);
type Demo = Omit<BlockWidgetProps, "zoom" | "variant">;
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
    inputs: [S("spectra")],
    outputs: [S("folds", "Folds")],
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

function Picker({ current, onPick }: { current: number; onPick: (i: number) => void }) {
  const nav = useRef<HTMLElement>(null);
  const highlight = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = nav.current?.querySelectorAll<HTMLButtonElement>(".proto-picker-item")[current];
    if (el && highlight.current) {
      highlight.current.style.width = `${String(el.offsetWidth)}px`;
      highlight.current.style.transform = `translateX(${String(el.offsetLeft)}px)`;
    }
  }, [current]);
  useLayoutEffect(() => {
    const id = requestAnimationFrame(() =>
      requestAnimationFrame(() => nav.current?.setAttribute("data-ready", "")),
    );
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const n = Number.parseInt(e.key, 10);
      if (n >= 1 && n <= VARIANTS.length) onPick(n - 1);
      else if (e.key === "ArrowRight") onPick(-1);
      else if (e.key === "ArrowLeft") onPick(-2);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener("keydown", onKey);
    };
  }, [onPick]);
  return (
    <nav ref={nav} className="proto-picker" aria-label="Prototype variants">
      <span ref={highlight} className="proto-picker-highlight" aria-hidden="true" />
      {VARIANTS.map((v, i) => (
        <button
          key={v.id}
          type="button"
          className="proto-picker-item"
          data-active={i === current ? "" : undefined}
          aria-current={i === current ? "true" : undefined}
          onClick={() => onPick(i)}
        >
          {v.name}
        </button>
      ))}
    </nav>
  );
}

function H2({ children }: { children: string }) {
  return <h2 className="mt-10 mb-3 text-base font-semibold">{children}</h2>;
}

function WidgetSection({ variant }: { variant: WidgetVariant }) {
  return (
    <section>
      <H2>{`Block widget — ${variant} (keys 1–3 or the picker switch variants)`}</H2>
      <div className="bg-background border-border space-y-8 rounded-lg border bg-[radial-gradient(var(--border)_1px,transparent_1px)] [background-size:16px_16px] p-8">
        {ZOOMS.map(({ zoom, scale, label }) => (
          <div key={zoom}>
            <p className="text-muted-foreground mb-3 font-mono text-xs">{label}</p>
            <div className="flex flex-wrap items-start gap-x-10 gap-y-6" style={{ zoom: scale }}>
              {DEMO.map((d) => (
                <BlockWidget key={d.glyph} {...d} zoom={zoom} variant={variant} />
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="text-muted-foreground mt-2 text-xs">
        States left to right: done · done · stale (dashed) · running 60 % (ring, fitted) · error
        (fitted) · queued (hollow dot) · idle with a missing required input (red hollow port).
      </p>
    </section>
  );
}

const PORT_TYPES: PortType[] = ["Spectra", "Table", "Model", "Folds", "Results", "ImageCube"];
const TRANSFORM: { shape: TransformShape; label: string }[] = [
  { shape: "outline", label: "A · diamond_outline (DATA_MODEL proposal)" },
  { shape: "dot", label: "B · diamond with centre dot" },
  { shape: "half", label: "C · half-filled diamond" },
];

function PortSection() {
  return (
    <section>
      <H2>Port shapes (UI_GUIDE §6) and Transform candidates (DATA_MODEL §4.7 point 1)</H2>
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
      <div className="mt-4 flex flex-wrap gap-8">
        {TRANSFORM.map((t) => (
          <span key={t.shape} className="flex items-center gap-2 font-mono text-xs">
            <PortShape type="Transform" transformShape={t.shape} size={14} />
            <PortShape type="Model" size={14} />
            {t.label}
          </span>
        ))}
      </div>
      <p className="text-muted-foreground mt-2 text-xs">
        Each candidate is shown next to the Model diamond: the two must not be confused at 10 px.
      </p>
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

export function ContactSheet() {
  const initial = Number.parseInt(params.get("v") ?? "", 10);
  const [current, setCurrent] = useState(
    initial >= 1 && initial <= VARIANTS.length ? initial - 1 : 0,
  );
  const pick = (i: number) =>
    setCurrent((c) => {
      const next =
        i === -1
          ? (c + 1) % VARIANTS.length
          : i === -2
            ? (c + VARIANTS.length - 1) % VARIANTS.length
            : i;
      const url = new URL(location.href);
      url.searchParams.set("v", String(next + 1));
      history.replaceState(null, "", url);
      return next;
    });
  const variant = VARIANTS[current]?.id ?? "stripe";
  return (
    <main className="p-8 pb-24">
      <h1 className="text-xl font-semibold">
        VibeChem glyph and block widget contact sheet (T4.04g draft)
      </h1>
      <p className="text-muted-foreground mt-1 text-sm">
        For Quan: pick a widget variant, a glyph stroke weight and a Transform shape; mark glyphs to
        redraw. URL: v=1|2|3 · theme=dark · stroke=2 · s3 (study sheet).
      </p>
      <WidgetSection key={variant} variant={variant} />
      <PortSection />
      <GlyphSection />
      <Picker current={current} onPick={pick} />
    </main>
  );
}
