// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/glyphs/directions/DirectionMock.tsx — dev-only T4.06r app mock screen for one
// design direction (`?mock&direction=a|b|ab`, `&theme=dark`, `&learn` opens the Learn tab): top bar
// with progress pill, execution toolbar and resource meter; library; canvas tabs; six blocks mid-run;
// minimap; dock (Inspector | Learn); plot drawer. Static data, labelled "Illustrative".
// English-only review tool, not part of the app.
import "./directions.css";

import { useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import { Glyph } from "../Glyph";
import { GLYPHS } from "../glyphs";
import { DirectionNode, type DirectionNodeProps } from "./DirectionNode";
import { Switcher } from "./DirectionSheet";
import { type Direction, type DirZoom, zoomFrom } from "./directions";
import { Icon, type IconName } from "./icons";

const hair = "1px solid var(--border)";
const mono: CSSProperties = {
  fontFamily: "var(--font-numbers)",
  fontVariantNumeric: "tabular-nums",
};

function IconButton(props: {
  icon: IconName;
  label: string;
  pressed?: boolean;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      aria-pressed={props.pressed}
      title={props.label}
      className="grid h-8 place-items-center active:scale-[0.98]"
      style={{
        width: props.primary === true ? 40 : 32,
        borderRadius: "var(--radius-control)",
        background:
          props.primary === true
            ? "var(--primary)"
            : props.pressed === true
              ? "var(--surface-2)"
              : undefined,
        color: props.primary === true ? "var(--bg)" : "var(--text)",
      }}
    >
      <Icon name={props.icon} />
    </button>
  );
}

function Meter({ label, value, share }: { label: string; value: string; share: number }) {
  return (
    <span className="flex items-center gap-1.5 text-xs" title={`${label} ${value}`}>
      <span className="text-muted-foreground">{label}</span>
      <span className="relative h-1.5 w-8" style={{ background: "var(--surface-2)" }}>
        <span
          className="absolute inset-y-0 left-0"
          style={{ width: `${String(share * 100)}%`, background: "var(--text-muted)" }}
        />
      </span>
      <span style={mono} className="w-[6ch] text-right">
        {value}
      </span>
    </span>
  );
}

function TopBar() {
  return (
    <header
      className="flex h-11 items-center gap-3 px-3"
      style={{ borderBottom: hair, background: "var(--surface)" }}
    >
      <span className="text-[13px] font-semibold">Gasoline octane · NIR</span>
      <span className="text-muted-foreground text-xs">Saved 14:02</span>
      <div className="flex flex-1 justify-center">
        <button
          type="button"
          className="flex h-8 items-center gap-2 px-3 text-xs"
          style={{ border: hair, borderRadius: 999, background: "var(--surface)" }}
          title="Centre the running block"
        >
          <svg aria-hidden width={12} height={12} viewBox="0 0 12 12">
            <circle
              cx={6}
              cy={6}
              r={4.5}
              fill="none"
              stroke="var(--state-ring)"
              strokeWidth={1.5}
            />
            <path
              d="M6 1.5a4.5 4.5 0 0 1 4.5 4.5"
              fill="none"
              stroke="var(--primary)"
              strokeWidth={1.5}
              strokeLinecap="round"
            />
          </svg>
          <span>Running · Savitzky–Golay</span>
          <span className="text-muted-foreground" style={mono}>
            3 / 7 · 00:04.2
          </span>
        </button>
      </div>
      <div className="flex items-center gap-1">
        <IconButton icon="play" label="Run all (Ctrl+Enter)" primary />
        <IconButton icon="runTo" label="Run to selected (Ctrl+Shift+Enter)" />
        <IconButton icon="stepNext" label="Run next block" />
        <IconButton icon="auto" label="Auto-run light blocks" pressed />
        <span className="mx-1 h-5 w-px" style={{ background: "var(--border)" }} />
        <IconButton icon="group" label="Group" />
        <IconButton icon="export" label="Export" />
        <span className="mr-1 ml-2 h-5 w-px" style={{ background: "var(--border)" }} />
        <IconButton icon="stop" label="Stop the run" />
      </div>
      <div className="flex items-center gap-3 pl-2" style={{ borderLeft: hair }}>
        <Meter label="CPU" value="62 %" share={0.62} />
        <Meter label="RAM" value="3.1 GB" share={0.39} />
      </div>
    </header>
  );
}

const LIBRARY: { cls: string; label: string; items: [string, string][] }[] = [
  { cls: "data", label: "Data", items: [["data.dataset", "Dataset"]] },
  {
    cls: "preprocess",
    label: "Preprocess",
    items: [
      ["preprocess.snv", "SNV"],
      ["preprocess.msc", "MSC"],
      ["preprocess.savgol", "Savitzky–Golay"],
      ["preprocess.detrend", "Detrend"],
      ["preprocess.cut", "Range cut"],
    ],
  },
  {
    cls: "split",
    label: "Split & validate",
    items: [
      ["split.kennard_stone", "Kennard–Stone split"],
      ["validate.kfold", "k-fold CV"],
      ["validate.cv", "Cross-validation"],
    ],
  },
  {
    cls: "model",
    label: "Model",
    items: [
      ["model.pls", "PLS regression"],
      ["model.plsda", "PLS-DA"],
    ],
  },
];

function Library() {
  return (
    <aside
      className="flex w-56 shrink-0 flex-col"
      style={{ borderRight: hair, background: "var(--surface)" }}
    >
      <div className="p-2" style={{ borderBottom: hair }}>
        <label
          className="flex h-8 items-center gap-2 px-2 text-[13px]"
          style={{ background: "var(--surface-2)", borderRadius: "var(--radius-control)" }}
        >
          <span className="text-muted-foreground">
            <Icon name="search" size={14} />
          </span>
          <input
            aria-label="Search blocks"
            placeholder="Search blocks  /"
            className="h-8 min-w-0 flex-1 bg-transparent placeholder:text-[var(--text-muted)]"
          />
        </label>
      </div>
      <div className="flex-1 overflow-auto px-1 py-2">
        {LIBRARY.map((g) => (
          <section key={g.label} className="mb-2">
            <h3 className="text-muted-foreground px-2 py-1 text-[11px] font-medium">{g.label}</h3>
            <ul>
              {g.items.map(([glyph, name]) => (
                <li key={glyph}>
                  <button
                    type="button"
                    className="flex h-8 w-full cursor-grab items-center gap-2.5 px-2 text-[13px] hover:bg-[var(--surface-2)]"
                    style={{ borderRadius: "var(--radius-control)" }}
                  >
                    <span style={{ color: `var(--block-${GLYPHS[glyph]?.cls ?? "data"})` }}>
                      <Glyph name={glyph} size={18} />
                    </span>
                    {name}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  );
}

const S = (name: string, type: DirectionNodeProps["inputs"][number]["type"] = "Spectra") => ({
  name,
  type,
});
type Placed = DirectionNodeProps & { x: number; y: number };
const NODES: Placed[] = [
  {
    x: 40,
    y: 60,
    glyph: "data.dataset",
    titleKey: "blocks.data.dataset.title",
    summary: "120 × 1,557",
    state: "done",
    inputs: [],
    outputs: [S("x"), S("y", "Table")],
    zoom: "near",
  },
  {
    x: 280,
    y: 60,
    glyph: "preprocess.snv",
    titleKey: "blocks.preprocess.snv.title",
    summary: "per spectrum",
    state: "done",
    inputs: [S("spectra")],
    outputs: [S("spectra")],
    zoom: "near",
  },
  {
    x: 520,
    y: 60,
    glyph: "preprocess.savgol",
    titleKey: "blocks.preprocess.savgol.title",
    summary: "w = 15 · p = 2 · d = 1",
    state: "running",
    progress: 0.6,

    inputs: [S("spectra")],
    outputs: [S("spectra")],
    zoom: "near",
  },
  {
    x: 760,
    y: 60,
    glyph: "model.pls",
    titleKey: "blocks.model.pls.title",
    summary: "8 LV · SIMPLS",
    state: "ready",
    fitted: true,
    inputs: [S("x"), S("y", "Table")],
    outputs: [S("model", "Model")],
    zoom: "near",
  },
  {
    x: 760,
    y: 240,
    glyph: "validate.kfold",
    titleKey: "blocks.validate.kfold.title",
    summary: "k = 5 · seed 7",
    state: "queued",
    inputs: [S("x")],
    outputs: [S("folds", "Folds")],
    zoom: "near",
  },
  {
    x: 1000,
    y: 60,
    glyph: "validate.cv",
    titleKey: "blocks.validate.cv.title",
    summary: "RMSECV",
    state: "ready",
    inputs: [S("model", "Model"), S("folds", "Folds")],
    outputs: [S("results", "Results")],
    zoom: "near",
  },
];
// Port anchors from DirectionNode's near layout: 192 px wide, header 46 px, rows of 20 px.
/** Near-layout metrics per direction, kept equal to `--node-pad` / `--node-row` in directions.css. */
const METRICS: Record<Direction, { pad: number; row: number }> = {
  a: { pad: 8, row: 20 },
  ab: { pad: 8, row: 20 },
  b: { pad: 12, row: 24 },
};
/** Node box per level (layout px, before the canvas zoom): near 192 wide, middle pill, far circle. */
const BOX: Record<DirZoom, { w: number; h: number }> = {
  near: { w: 192, h: 0 }, // height from METRICS rows
  middle: { w: 176, h: 42 }, // 1 + 4 + symbol box 32 + 4 + 1
  far: { w: 56, h: 56 },
};
// Port anchors = shape centres on the border line. Near: row centres (1 px border, header = symbol
// box 36 + 2 × pad, 1 px rule, 4 px padding, rows). Middle/far: (i + ½) / n of the node height.
function edges(direction: Direction, level: DirZoom) {
  const { pad, row } = METRICS[direction];
  const at = (n: number, side: "in" | "out", r: number): [number, number] => {
    const node = NODES[n] as Placed;
    const { w, h } = BOX[level];
    const count = (side === "in" ? node.inputs : node.outputs).length;
    const y =
      level === "near"
        ? node.y + 1 + 36 + 2 * pad + 1 + 4 + row / 2 + row * r
        : node.y + (h * (r + 0.5)) / count;
    return [node.x + (side === "out" ? w : 0), y];
  };
  // `run` = data flowing now (animated dashes; still under reduced motion).
  return [
    { from: at(0, "out", 0), to: at(1, "in", 0) },
    { from: at(1, "out", 0), to: at(2, "in", 0), run: true },
    { from: at(2, "out", 0), to: at(3, "in", 0) },
    { from: at(2, "out", 0), to: at(4, "in", 0) },
    { from: at(3, "out", 0), to: at(5, "in", 0) },
    { from: at(4, "out", 0), to: at(5, "in", 1) },
    { from: at(0, "out", 1), to: at(3, "in", 1) },
  ];
}
type EdgeProps = { from: [number, number]; to: [number, number]; run?: boolean };

function Edge({ from, to, run }: EdgeProps) {
  const [x1, y1] = from;
  const [x2, y2] = to;
  const dx = Math.max(Math.abs(x2 - x1) / 2, 40);
  const d =
    x2 > x1
      ? `M${String(x1)},${String(y1)} C${String(x1 + dx)},${String(y1)} ${String(x2 - dx)},${String(y2)} ${String(x2)},${String(y2)}`
      : `M${String(x1)},${String(y1)} C${String(x1 + 60)},${String(y1)} ${String(x2 - 60)},${String(y2)} ${String(x2)},${String(y2)}`;
  return (
    <path
      d={d}
      fill="none"
      stroke={run === true ? "var(--primary)" : "var(--text-muted)"}
      strokeOpacity={run === true ? 1 : 0.55}
      strokeWidth={1.5}
      strokeDasharray={run === true ? "6 6" : undefined}
      className={run === true ? "dir-edge-running" : undefined}
    />
  );
}

function Canvas({ direction }: { direction: Direction }) {
  // Click a block to select it; a click on the empty canvas clears the selection.
  const [selected, setSelected] = useState<string | null>("preprocess.savgol");
  // `?zoom=50|75|100`: canvas zoom (CSS zoom of the layer) and the semantic level it shows.
  const { level, scale } = zoomFrom(new URLSearchParams(location.search));
  const below = { near: 172, middle: 110, far: 124 }[level]; // first free row under the top nodes
  const { t } = useTranslation();
  const notes = direction !== "a";
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div
        className="flex h-8 items-end gap-0.5 px-2"
        style={{ borderBottom: hair, background: "var(--surface)" }}
      >
        {["Octane PLS", "Transfer to handheld"].map((tab, i) => (
          <button
            key={tab}
            type="button"
            className="h-8 px-3 text-[13px]"
            style={{
              fontWeight: i === 0 ? 600 : 400,
              color: i === 0 ? "var(--text)" : "var(--text-muted)",
              boxShadow: i === 0 ? "inset 0 -2px 0 var(--text)" : undefined,
            }}
          >
            {tab}
          </button>
        ))}
        <button
          type="button"
          aria-label="New pipeline"
          className="text-muted-foreground grid size-8 place-items-center"
        >
          <Icon name="plus" size={14} />
        </button>
      </div>
      <div
        className="relative flex-1 cursor-grab overflow-hidden"
        onClick={() => {
          setSelected(null);
        }}
        style={{
          backgroundImage: "radial-gradient(var(--border) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
        }}
      >
        <div className="absolute inset-0" style={{ zoom: scale }}>
          <svg
            aria-hidden
            className="absolute top-0 left-0 overflow-visible"
            width={3000}
            height={2000}
          >
            {edges(direction, level).map((e, i) => (
              <Edge key={i} {...e} />
            ))}
          </svg>
          {NODES.map((n) => (
            <div
              key={n.glyph}
              className="absolute cursor-grab"
              style={{ left: n.x, top: n.y }}
              onClick={(e) => {
                e.stopPropagation();
                setSelected(n.glyph);
              }}
            >
              <DirectionNode {...n} zoom={level} scale={scale} selected={selected === n.glyph} />
            </div>
          ))}
          <span
            className="absolute flex h-6 items-center gap-1.5 px-2 text-xs"
            style={{
              left: 290,
              top: below,
              border: hair,
              borderRadius: 999,
              background: "var(--surface)",
            }}
          >
            <svg aria-hidden width={8} height={8} viewBox="0 0 8 8">
              <circle cx={4} cy={4} r={3} fill="var(--text)" />
            </svg>
            Data here
            <span style={mono} className="text-muted-foreground">
              120 × 1,557
            </span>
          </span>
          {notes && (
            <aside
              className="absolute max-w-[26ch] pl-3 text-[13px] leading-5 italic"
              style={{
                left: 1000,
                top: below + 6,
                fontFamily: "var(--font-read)",
                borderLeft: hair,
                color: "var(--text-muted)",
              }}
            >
              4 Dec: venetian blinds gave RMSECV 0.241, worse than k-fold; kept k = 5. See{" "}
              {t("blocks.model.pls.title")} note on sample 47.
            </aside>
          )}
        </div>
        <div
          className="dir-glass absolute right-3 bottom-3 flex items-end gap-2 p-1.5"
          style={{ borderRadius: "var(--radius-card)" }}
        >
          <svg aria-label="Minimap" role="img" width={120} height={76} viewBox="0 0 120 76">
            {NODES.map((n) => (
              <rect
                key={n.glyph}
                x={n.x / 8}
                y={n.y / 8}
                width={24}
                height={8}
                rx={1}
                fill="var(--state-ring)"
              />
            ))}
            <rect
              x={2}
              y={4}
              width={104}
              height={64}
              fill="none"
              stroke="var(--text-muted)"
              strokeWidth={1}
            />
          </svg>
          <div className="flex flex-col gap-0.5 text-xs" style={mono}>
            <button type="button" aria-label="Zoom in" className="grid size-8 place-items-center">
              <Icon name="plus" size={14} />
            </button>
            <span className="text-center">{Math.round(scale * 100)} %</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <label className="grid grid-cols-[1fr_88px] items-center gap-2 py-1 text-[13px]">
      <span>{label}</span>
      <span
        className="flex h-8 items-center justify-between px-2"
        style={{ ...mono, background: "var(--surface-2)", borderRadius: "var(--radius-control)" }}
      >
        <input aria-label={label} defaultValue={value} className="h-8 w-12 bg-transparent" />
        <span className="text-muted-foreground">{unit}</span>
      </span>
    </label>
  );
}

function Inspector() {
  return (
    <div className="space-y-4 p-3">
      <div className="flex items-center gap-2">
        <span style={{ color: "var(--block-preprocess)" }}>
          <Glyph name="preprocess.savgol" size={20} />
        </span>
        <div>
          <h2 className="text-lg leading-6 font-semibold">Savitzky–Golay</h2>
          <p className="text-muted-foreground text-xs">Preprocess · light block, auto-runs</p>
        </div>
      </div>
      <div>
        <Field label="Window length" value="15" unit="pts" />
        <Field label="Polynomial order" value="2" />
        <Field label="Derivative" value="1" />
        <button
          type="button"
          className="text-muted-foreground mt-1 flex h-8 items-center gap-1 text-[13px]"
        >
          <Icon name="chevron" size={14} /> Advanced
        </button>
      </div>
      <dl
        className="grid grid-cols-[1fr_auto] gap-y-1 pt-3 text-[13px]"
        style={{ borderTop: hair }}
      >
        <dt className="text-muted-foreground">Output</dt>
        <dd style={mono}>120 × 1,557</dd>
        <dt className="text-muted-foreground">Last run</dt>
        <dd style={mono}>00:01.8</dd>
      </dl>
    </div>
  );
}

function Learn() {
  return (
    <article className="space-y-3 p-3" style={{ fontFamily: "var(--font-read)" }}>
      <h2 className="text-lg leading-6 font-semibold">Savitzky–Golay</h2>
      <p className="text-[15px] leading-6">
        Fits a polynomial of order <i>p</i> to each window of <i>w</i> points and keeps the fitted
        centre value, or its <i>d</i>-th derivative.
      </p>
      <h3 className="pt-2 text-[15px] font-semibold">Intuition</h3>
      <p className="text-[15px] leading-6">
        A moving average flattens a peak; a moving polynomial follows its curvature, so band
        positions survive the smoothing.
      </p>
      <h3 className="pt-2 text-[15px] font-semibold">Spectroscopy use</h3>
      <p className="text-[15px] leading-6">
        First derivative with <i>w</i> = 11–21 is common for NIR to remove baseline offsets
        <sup className="text-xs">1</sup>.
      </p>
      <p className="text-muted-foreground pt-2 text-xs leading-5" style={{ borderTop: hair }}>
        1 Savitzky A., Golay M. J. E. (1964). Anal. Chem. 36, 1627–1639.
      </p>
    </article>
  );
}

function Dock() {
  const [tab, setTab] = useState(
    new URLSearchParams(location.search).has("learn") ? "learn" : "inspector",
  );
  const tabs: [string, string][] = [
    ["inspector", "Inspector"],
    ["learn", "Learn"],
  ];
  return (
    <aside
      className="flex w-80 shrink-0 flex-col"
      style={{ borderLeft: hair, background: "var(--surface)" }}
    >
      <div
        role="tablist"
        className="flex h-8 items-end gap-0.5 px-2"
        style={{ borderBottom: hair }}
      >
        {tabs.map(([id, label]) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id);
            }}
            className="h-8 px-3 text-[13px]"
            style={{
              fontWeight: tab === id ? 600 : 400,
              color: tab === id ? "var(--text)" : "var(--text-muted)",
              boxShadow: tab === id ? "inset 0 -2px 0 var(--text)" : undefined,
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-auto">{tab === "inspector" ? <Inspector /> : <Learn />}</div>
    </aside>
  );
}

/** Illustrative NIR-like spectra: three bands on a sloping baseline, one per sample. */
function spectra(deriv: boolean): string[] {
  return Array.from({ length: 10 }, (_, s) => {
    const pts: string[] = [];
    let prev = 0;
    for (let i = 0; i <= 120; i++) {
      const x = 900 + i * 7;
      const band = (c: number, w: number, a: number) => a * Math.exp(-(((x - c) / w) ** 2));
      const v =
        0.15 +
        s * 0.03 +
        x * 0.0002 +
        band(1195, 25, 0.5 + s * 0.02) +
        band(1395, 35, 0.35) +
        band(1700, 40, 1.1 - s * 0.03);
      const y = deriv ? (v - prev) * 6 : v;
      prev = v;
      if (deriv && i === 0) continue;
      pts.push(`${(i * 2.5).toFixed(1)},${(deriv ? 60 - y * 40 : 100 - y * 55).toFixed(1)}`);
    }
    return pts.join(" ");
  });
}

function Plot({ title, yLabel, deriv }: { title: string; yLabel: string; deriv: boolean }) {
  return (
    <figure className="flex min-w-0 flex-1 flex-col px-3 py-2">
      <figcaption className="flex items-baseline justify-between text-[13px]">
        <span className="font-semibold">{title}</span>
        <span className="text-muted-foreground text-xs">Illustrative</span>
      </figcaption>
      <div className="flex items-stretch gap-1">
        <span className="text-muted-foreground self-center text-xs [writing-mode:vertical-rl] rotate-180">
          {yLabel}
        </span>
        <svg
          aria-label={title}
          role="img"
          viewBox="0 0 300 110"
          preserveAspectRatio="none"
          className="h-28 min-w-0 flex-1"
        >
          {[20, 50, 80].map((y) => (
            <line
              key={y}
              x1={0}
              x2={300}
              y1={y}
              y2={y}
              stroke="var(--border)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {spectra(deriv).map((p, i) => (
            <polyline
              key={i}
              points={p}
              fill="none"
              stroke="var(--block-data)"
              strokeOpacity={0.55}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
      </div>
      <div className="text-muted-foreground flex justify-between pl-5 text-xs" style={mono}>
        <span>900</span>
        <span>1,200</span>
        <span>1,500</span>
        <span>1,740</span>
      </div>
    </figure>
  );
}

function Drawer() {
  return (
    <section
      className="flex h-52 shrink-0 flex-col"
      style={{ borderTop: hair, background: "var(--surface)" }}
    >
      <div className="flex h-8 items-end gap-0.5 px-2" style={{ borderBottom: hair }}>
        {["Plots", "Data", "Results", "Jobs", "Log"].map((tab, i) => (
          <button
            key={tab}
            type="button"
            className="h-8 px-3 text-[13px]"
            style={{
              fontWeight: i === 0 ? 600 : 400,
              color: i === 0 ? "var(--text)" : "var(--text-muted)",
              boxShadow: i === 0 ? "inset 0 -2px 0 var(--text)" : undefined,
            }}
          >
            {tab}
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1">
        <Plot title="Dataset · raw" yLabel="log(1/R)" deriv={false} />
        <span className="w-px" style={{ background: "var(--border)" }} />
        <Plot title="After Savitzky–Golay · d = 1" yLabel="d log(1/R) / dλ" deriv />
      </div>
      <p className="text-muted-foreground pb-1 text-center text-xs">Wavelength (nm)</p>
    </section>
  );
}

export function DirectionMock({ direction }: { direction: Direction }) {
  return (
    <div data-direction={direction} className="flex h-screen flex-col overflow-hidden text-sm">
      <Switcher direction={direction} mock />
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <Library />
        <div className="flex min-w-0 flex-1 flex-col">
          <Canvas direction={direction} />
          <Drawer />
        </div>
        <Dock />
      </div>
    </div>
  );
}
