// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/glyphs/directions/DirectionSheet.tsx — dev-only T4.06r contact-sheet variant:
// one design direction (`?direction=a|b|ab`, `&theme=dark`) with its tokens, type, class hues and the
// block node in every state at the three zoom levels. `?mock&direction=…` opens its app mock screen.
// English-only review tool, not part of the app.
import "./directions.css";

import type { ReactNode } from "react";

import { BLOCK_CLASSES } from "../glyphs";
import { DirectionNode, type DirectionNodeProps, type DirZoom } from "./DirectionNode";
import { type Direction, DIRECTIONS, zoomFrom } from "./directions";

type Demo = Omit<DirectionNodeProps, "zoom">;
const P = (name: string, type: DirectionNodeProps["inputs"][number]["type"] = "Spectra") => ({
  name,
  type,
});
const DEMO: Demo[] = [
  {
    glyph: "data.dataset",
    titleKey: "blocks.data.dataset.title",
    summary: "120 × 1,557",
    state: "done",
    inputs: [],
    outputs: [P("x"), P("y", "Table")],
  },
  {
    glyph: "preprocess.snv",
    titleKey: "blocks.preprocess.snv.title",
    summary: "per spectrum",
    state: "warning",
    inputs: [P("spectra")],
    outputs: [P("spectra")],
  },
  {
    glyph: "preprocess.savgol",
    titleKey: "blocks.preprocess.savgol.title",
    summary: "w = 15 · p = 2 · d = 1",
    state: "running",
    progress: 0.6,
    inputs: [P("spectra")],
    outputs: [P("spectra")],
  },
  {
    glyph: "model.pls",
    titleKey: "blocks.model.pls.title",
    summary: "8 LV · SIMPLS",
    state: "ready",
    fitted: true,
    inputs: [P("x"), P("y", "Table")],
    outputs: [P("predictions", "Table"), P("model", "Model")],
  },
  {
    glyph: "validate.kfold",
    titleKey: "blocks.validate.kfold.title",
    summary: "k = 5 · seed 7",
    state: "queued",
    selected: true,
    inputs: [P("x")],
    outputs: [P("folds", "Folds")],
  },
  {
    glyph: "validate.cv",
    titleKey: "blocks.validate.cv.title",
    summary: "RMSECV",
    state: "error",
    inputs: [P("model", "Model"), P("folds", "Folds")],
    outputs: [P("results", "Results")],
  },
  {
    glyph: "preprocess.detrend",
    titleKey: "blocks.preprocess.detrend.title",
    summary: "order 2",
    state: "linked",
    inputs: [P("spectra")],
    outputs: [P("spectra")],
  },
  {
    glyph: "preprocess.msc",
    titleKey: "blocks.preprocess.msc.title",
    summary: "ref = mean",
    state: "idle",
    fitted: true,
    inputs: [{ name: "spectra", type: "Spectra", missing: true }],
    outputs: [P("spectra")],
  },
];

const READY = DEMO[3] as Demo; // PLS, ready to run
const RUNNING = DEMO[2] as Demo; // Savitzky–Golay, running

const ZOOMS: { zoom: DirZoom; scale: number; label: string }[] = [
  { zoom: "near", scale: 1, label: "Near · 100 %" },
  { zoom: "middle", scale: 0.75, label: "Middle · 75 %" },
  { zoom: "far", scale: 0.5, label: "Far · 50 %" },
];

/** Direction switcher: plain links, so every variant has its own URL for screenshots. */
export function Switcher({ direction, mock }: { direction: Direction; mock: boolean }) {
  const dark = document.documentElement.dataset["theme"] === "campfire";
  const href = (d: Direction, m: boolean, dk: boolean) =>
    `?direction=${d}${m ? "&mock" : ""}${dk ? "&theme=dark" : ""}`;
  const link = (active: boolean, to: string, label: string) => (
    <a
      key={label}
      href={to}
      aria-current={active ? "page" : undefined}
      className="inline-flex h-8 items-center px-3 text-[13px]"
      style={{
        borderRadius: "var(--radius-control)",
        background: active ? "var(--surface-2)" : undefined,
        fontWeight: active ? 600 : 400,
      }}
    >
      {label}
    </a>
  );
  return (
    <nav
      aria-label="Design directions"
      className="flex flex-wrap items-center gap-1 px-4 py-1"
      style={{ borderBottom: "1px solid var(--border)", background: "var(--surface)" }}
    >
      {(Object.keys(DIRECTIONS) as Direction[]).map((d) =>
        link(d === direction, href(d, mock, dark), DIRECTIONS[d].name),
      )}
      <span className="mx-2 h-5 w-px" style={{ background: "var(--border)" }} />
      {link(!mock, href(direction, false, dark), "Sheet")}
      {link(mock, href(direction, true, dark), "App mock")}
      <span className="mx-2 h-5 w-px" style={{ background: "var(--border)" }} />
      {link(false, href(direction, mock, !dark), dark ? "Light" : "Dark")}
      {mock && <span className="mx-2 h-5 w-px" style={{ background: "var(--border)" }} />}
      {mock &&
        (["100", "75", "50"] as const).map((z) =>
          link(
            String(zoomFrom(new URLSearchParams(location.search)).scale * 100) === z,
            `${href(direction, true, dark)}&zoom=${z}`,
            `${z} %`,
          ),
        )}
    </nav>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="mb-4 text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

const SWATCH_TOKENS = [
  "bg",
  "surface",
  "surface-2",
  "border",
  "text-muted",
  "text",
  "primary",
  "focus",
  "state-ring",
  "state-ring-done",
  "state-warning",
  "state-error",
];

export function DirectionSheet({ direction }: { direction: Direction }) {
  const d = DIRECTIONS[direction];
  return (
    <div data-direction={direction} className="min-h-screen">
      <Switcher direction={direction} mock={false} />
      <main className="mx-auto max-w-6xl px-8 pt-8 pb-24">
        <h1 className="text-2xl font-semibold">{d.name}</h1>
        <p className="text-muted-foreground mt-1 max-w-[65ch] text-sm">{d.axis}.</p>

        <Section title="Tokens">
          <div className="grid grid-cols-6 gap-3">
            {SWATCH_TOKENS.map((tk) => (
              <figure key={tk} className="text-xs">
                <div
                  className="h-10"
                  style={{
                    background: `var(--${tk})`,
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius-control)",
                  }}
                />
                <figcaption className="text-muted-foreground mt-1">{tk}</figcaption>
              </figure>
            ))}
          </div>
        </Section>

        <Section title="Class hues (equal OKLCH lightness, glyph only)">
          <div className="grid grid-cols-5 gap-x-6 gap-y-3">
            {BLOCK_CLASSES.map((c) => (
              <div key={c} className="flex items-center gap-2 text-[13px]">
                <span
                  className="size-4"
                  style={{ background: `var(--block-${c})`, borderRadius: "var(--radius-inner)" }}
                />
                {c}
              </div>
            ))}
          </div>
        </Section>

        <Section title="Type">
          <div className="grid grid-cols-[1fr_1fr] gap-10">
            <div className="space-y-2">
              <p className="text-xl font-semibold">Savitzky–Golay derivative</p>
              <p className="text-base font-semibold">Inspector · Parameters</p>
              <p className="text-sm">
                Window length must be odd and larger than the polynomial order.
              </p>
              <p className="text-muted-foreground text-xs">Auto-run · light block</p>
              <p className="text-sm tabular-nums" style={{ fontFamily: "var(--font-numbers)" }}>
                RMSECV 0.214 · R² 0.973 · 120 × 1,557 · 1 650 cm⁻¹
              </p>
            </div>
            <div style={{ fontFamily: "var(--font-read)" }} className="max-w-[60ch] space-y-2">
              <p className="text-lg font-semibold">Reading layer (Learn, method docs, reports)</p>
              <p className="text-[15px] leading-6">
                Savitzky–Golay fits a polynomial of order <i>p</i> to each window of <i>w</i> points
                and replaces the centre point by the fitted value or its derivative. Larger windows
                smooth more but flatten narrow bands.
              </p>
            </div>
          </div>
        </Section>

        <Section title="Block node: states × zoom">
          <div
            className="space-y-10 p-10"
            style={{
              backgroundImage: "radial-gradient(var(--border) 1px, transparent 1px)",
              backgroundSize: "16px 16px",
            }}
          >
            {ZOOMS.map(({ zoom, scale, label }) => (
              <div key={zoom}>
                <p className="text-muted-foreground mb-4 w-fit bg-[var(--bg)] text-xs font-medium">
                  {label}
                </p>
                <div
                  className="flex flex-wrap items-start gap-x-12 gap-y-8"
                  style={{ zoom: scale }}
                >
                  {DEMO.map((n) => (
                    <DirectionNode key={n.glyph} {...n} zoom={zoom} scale={scale} />
                  ))}
                </div>
              </div>
            ))}
            <div>
              <p className="text-muted-foreground mb-4 w-fit bg-[var(--bg)] text-xs font-medium">
                Pointer on the symbol: Run (ready to run, done) or Stop (running); one click acts
              </p>
              <div className="flex gap-12">
                <DirectionNode {...READY} zoom="near" hover />
                <DirectionNode {...RUNNING} zoom="near" hover />
              </div>
            </div>
          </div>
          <p className="text-muted-foreground mt-3 max-w-[72ch] text-xs leading-5">
            Left to right: done · done, check this result ("!" mark, done border) · running 60 % ·
            ready to run (heavy block after an upstream edit; fitted) · queued, rotating dashes
            (selected: darker, bolder border) · error (one blocked sign over the slightly blurred
            symbol) · connected, nothing to compute · not connected (missing input, fitted). Far
            zoom: no border unless selected; Run/Stop on hover with a tall hidden hit area.
          </p>
        </Section>
      </main>
    </div>
  );
}
