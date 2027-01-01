// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/SplitDataAnimation.tsx — calm pure SVG diagrams for every
// Split and Data block: one dedicated 5-step visual per method.
import { useTranslation } from "react-i18next";

import { AnimationStage } from "./AnimationStage";
import {
  type AnimationScene,
  type DataMethod,
  type SceneContext,
  type SplitMethod,
  curvePath,
  easeOutCubic,
  gaussian,
  lerp,
  stepT,
} from "./types";
import { useAnimationClock } from "./useAnimationClock";

const STEP_COUNT = 5;
const PLOT_LEFT = 54;
const PLOT_RIGHT = 566;
const PLOT_TOP = 38;
const PLOT_BOTTOM = 178;

export type SplitDataMode = SplitMethod | DataMethod;

const TITLES: Record<SplitDataMode, string> = {
  random: "Random split",
  kennard_stone: "Kennard–Stone split",
  spxy: "SPXY joint X–Y split",
  duplex: "Duplex split",
  by_group: "Split by group",
  by_column: "Split by label column",
  dataset: "Dataset assembly",
  average: "Replicate averaging",
  impute: "Missing-value imputation",
  interpolate: "Interpolation to a uniform grid",
  select: "Sample and variable selection",
  transform_columns: "Column transform",
};

const CAPTIONS: Record<SplitDataMode, readonly string[]> = {
  random: [
    "Start with all measured samples in one shuffled pool.",
    "Shuffle the sample order with a fixed random seed.",
    "Assign roughly two thirds to calibration and one third to test.",
    "Collect both partitions into separate boxes.",
    "A random split is simple but can separate replicate groups.",
  ],
  kennard_stone: [
    "Plot all samples in the measured X space.",
    "Select an extreme starting sample for calibration.",
    "Find the farthest remaining sample from the chosen set.",
    "Keep choosing farthest points to cover X space evenly.",
    "Alternate selections into balanced calibration and test sets.",
  ],
  spxy: [
    "Samples live in both X feature space and Y response space.",
    "Pick a starting sample at one extreme.",
    "Measure joint distance combining X and Y separations.",
    "Choose the farthest sample in the joint X–Y space.",
    "Alternate the selected samples into calibration and test.",
  ],
  duplex: [
    "Plot samples in X space before partitioning.",
    "Find the farthest pair of samples in the cloud.",
    "Send one point from each pair to calibration and one to test.",
    "Choose the next farthest pair and repeat the allocation.",
    "Duplex yields two balanced, evenly spread sets.",
  ],
  by_group: [
    "Samples carry group labels for biological or batch replicates.",
    "Sort samples by their group label without breaking groups.",
    "Assign whole groups to calibration or test.",
    "Move intact groups into the two partitions.",
    "No replicate group is split across train and test.",
  ],
  by_column: [
    "Metadata rows include a categorical label column.",
    "Highlight the label column used for partitioning.",
    "Collect rows with the same label value together.",
    "Assign whole label groups to calibration or test.",
    "Every row with a held-out label goes to the test set.",
  ],
  dataset: [
    "Start with a measured table of features and responses.",
    "Separate the feature columns into the X block.",
    "Separate the target response into the Y vector.",
    "Keep sample metadata in its own side table.",
    "Deliver aligned X, Y, and metadata outputs.",
  ],
  average: [
    "Replicates of each sample appear as separate rows.",
    "Group replicate measurements by sample identifier.",
    "Compute the mean inside each group.",
    "Collapse replicate noise into one averaged curve.",
    "Averaged samples are cleaner and ready for modelling.",
  ],
  impute: [
    "One sample has a missing stretch of values.",
    "Mark the gap where values are absent.",
    "Interpolate smoothly between the neighbouring good points.",
    "Fill the gap with the estimated segment.",
    "The completed sample is continuous again.",
  ],
  interpolate: [
    "Samples arrive on an irregular axis.",
    "Irregular sample positions leave uneven spacing.",
    "Define a uniform target grid.",
    "Interpolate each sample onto the grid points.",
    "All samples share one aligned uniform axis.",
  ],
  select: [
    "Start from the full sample × variable matrix.",
    "Remove outlier samples outside the valid row range.",
    "Keep only the informative variable columns.",
    "The selected submatrix shrinks along both axes.",
    "Continue with a cleaner, smaller data table.",
  ],
  transform_columns: [
    "A skewed column piles most values near zero.",
    "Apply a log or power transform to spread the tail.",
    "The transform compresses large values and lifts small ones.",
    "The histogram becomes more symmetric.",
    "Transformed columns satisfy model normality assumptions.",
  ],
};

const SAMPLE_GROUPS = [
  "A",
  "B",
  "A",
  "C",
  "B",
  "D",
  "A",
  "C",
  "E",
  "B",
  "D",
  "E",
  "C",
  "D",
  "E",
] as const;
const GROUP_LIST = ["A", "B", "C", "D", "E"] as const;
const N = 64;
const US = Array.from({ length: N }, (_, i) => i / (N - 1));

function baseSpectrum(u: number): number {
  return (
    0.18 +
    gaussian(u, 0.22, 0.055, 0.42) +
    gaussian(u, 0.48, 0.04, 0.72) +
    gaussian(u, 0.56, 0.032, 0.36) +
    gaussian(u, 0.78, 0.06, 0.52)
  );
}

interface Pt {
  readonly x: number;
  readonly y: number;
}

const SPLIT_POINTS: readonly Pt[] = [
  { x: -0.82, y: -0.45 },
  { x: -0.5, y: 0.5 },
  { x: -0.2, y: -0.7 },
  { x: 0.1, y: 0.25 },
  { x: 0.45, y: -0.4 },
  { x: 0.78, y: 0.5 },
  { x: -0.65, y: 0.15 },
  { x: -0.1, y: 0.65 },
  { x: 0.3, y: 0.7 },
  { x: 0.65, y: -0.15 },
  { x: -0.35, y: -0.15 },
  { x: 0.1, y: -0.35 },
  { x: 0.5, y: 0.15 },
  { x: -0.85, y: 0.65 },
  { x: 0.85, y: -0.65 },
];

const KS_ORDER = [0, 14, 5, 13, 2, 9, 6, 10, 1, 12, 4, 7, 8, 11, 3] as const;
const SPXY_ORDER = [14, 0, 4, 13, 6, 9, 2, 12, 1, 10, 5, 7, 11, 3, 8] as const;
const DUPLEX_PAIRS = [
  [0, 14],
  [5, 13],
  [2, 9],
  [6, 12],
  [1, 10],
  [4, 7],
  [3, 8],
] as const;
const DUPLEX_LEFTOVER = 11;
const RANDOM_ORDER: readonly number[] = [7, 0, 12, 3, 9, 5, 14, 2, 10, 1, 6, 13, 4, 11, 8];

const TABLE_LABELS = ["B1", "B2", "B1", "B3", "B2", "B3", "B1"] as const;

function mapPoint(pt: Pt, cx: number, cy: number, sx: number, sy: number): Pt {
  return { x: cx + pt.x * sx, y: cy - pt.y * sy };
}

function pathOf(values: readonly number[]): string {
  return curvePath(values, PLOT_LEFT, PLOT_RIGHT, PLOT_TOP, PLOT_BOTTOM, -0.1, 1.2);
}

function Tile({
  x,
  y,
  label,
  fill = "var(--surface-2)",
  stroke = "var(--node-border)",
  opacity = 1,
  width = 24,
  height = 24,
}: {
  x: number;
  y: number;
  label: string;
  fill?: string;
  stroke?: string;
  opacity?: number;
  width?: number;
  height?: number;
}) {
  return (
    <g transform={`translate(${x.toFixed(2)}, ${y.toFixed(2)})`} opacity={opacity}>
      <rect
        x={0}
        y={0}
        width={width}
        height={height}
        rx={4}
        fill={fill}
        stroke={stroke}
        strokeWidth={1}
      />
      <text x={width / 2} y={height / 2 + 4} textAnchor="middle" fontSize="12" fill="var(--text)">
        {label}
      </text>
    </g>
  );
}

function ScatterCloud({
  points,
  cx,
  cy,
  sx,
  sy,
  colors,
  radii,
  labels,
}: {
  points: readonly Pt[];
  cx: number;
  cy: number;
  sx: number;
  sy: number;
  colors: readonly string[];
  radii: readonly number[];
  labels?: readonly (string | undefined)[];
}) {
  return (
    <g>
      {points.map((pt, idx) => {
        const mapped = mapPoint(pt, cx, cy, sx, sy);
        return (
          <g key={idx}>
            <circle
              cx={mapped.x}
              cy={mapped.y}
              r={radii[idx] ?? 5}
              fill={colors[idx] ?? "var(--surface-2)"}
              fillOpacity={0.85}
              stroke="var(--node-border)"
              strokeWidth={1}
            />
            {labels?.[idx] !== undefined && (
              <text x={mapped.x + 8} y={mapped.y - 7} fontSize="12" fill="var(--text-muted)">
                {labels[idx]}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}

function OrderScene({
  ctx,
  order,
  label,
  withYAxis,
  componentName,
}: {
  ctx: SceneContext;
  order: readonly number[];
  label: SceneContext["label"];
  withYAxis?: boolean;
  componentName: string;
}) {
  const { step, p } = ctx;
  const revealed = step === 0 ? 0 : step === 1 ? 1 : step === 2 ? 2 : step === 3 ? 4 : 15;
  const cx = 300;
  const cy = 108;
  const sx = 220;
  const sy = 68;
  const pathPts = order.slice(0, Math.max(0, revealed)).map((idx) => {
    const pt = SPLIT_POINTS[idx];
    return mapPoint(pt ?? { x: 0, y: 0 }, cx, cy, sx, sy);
  });
  const d = pathPts
    .map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");
  const colors = SPLIT_POINTS.map((_, idx) => {
    const sel = order.indexOf(idx);
    if (sel < 0 || sel >= revealed) return "var(--surface-2)";
    return sel % 2 === 0 ? "var(--block-model)" : "var(--block-split)";
  });
  const radii = SPLIT_POINTS.map((_, idx) => {
    const sel = order.indexOf(idx);
    return sel >= 0 && sel < revealed ? 6.5 : 4.5;
  });
  const labels = SPLIT_POINTS.map((_, idx) => {
    const sel = order.indexOf(idx);
    return sel >= 0 && sel < revealed ? String(sel + 1) : undefined;
  });
  const first = pathPts[0];
  const second = pathPts[1];
  return (
    <g data-split-scene={componentName}>
      <rect
        x={54}
        y={34}
        width={492}
        height={152}
        rx={6}
        fill="var(--surface-2)"
        fillOpacity={0.3}
        stroke="var(--border)"
      />
      <line x1={70} y1={cy} x2={530} y2={cy} stroke="var(--border)" strokeDasharray="3 3" />
      <line x1={cx} y1={48} x2={cx} y2={176} stroke="var(--border)" strokeDasharray="3 3" />
      <text x={530} y={200} textAnchor="end" fontSize="12" fill="var(--text-muted)">
        {withYAxis ? label("axis_joint", "Joint X–Y distance") : label("axis_x", "X score")}
      </text>
      {pathPts.length >= 2 && (
        <path
          d={d}
          fill="none"
          stroke="var(--state-warning)"
          strokeWidth={1.5}
          strokeDasharray="4 3"
          opacity={step >= 2 ? 1 : 0}
        />
      )}
      {step >= 2 && first !== undefined && second !== undefined && (
        <g opacity={easeOutCubic(p)}>
          {withYAxis ? (
            <>
              <line
                x1={first.x}
                y1={first.y}
                x2={second.x}
                y2={first.y}
                stroke="var(--state-warning)"
                strokeWidth={1.25}
                strokeDasharray="2 2"
              />
              <line
                x1={second.x}
                y1={first.y}
                x2={second.x}
                y2={second.y}
                stroke="var(--primary)"
                strokeWidth={1.25}
                strokeDasharray="2 2"
              />
            </>
          ) : (
            <line
              x1={first.x}
              y1={first.y}
              x2={second.x}
              y2={second.y}
              stroke="var(--state-warning)"
              strokeWidth={1.5}
            />
          )}
        </g>
      )}
      <ScatterCloud
        points={SPLIT_POINTS}
        cx={cx}
        cy={cy}
        sx={sx}
        sy={sy}
        colors={colors}
        radii={radii}
        labels={labels}
      />
      {step >= 4 && (
        <g opacity={easeOutCubic(p)}>
          <circle cx={350} cy={23} r={5} fill="var(--block-model)" />
          <text x={360} y={27} fontSize="12" fill="var(--text-muted)">
            {label("cal", "Calibration")}
          </text>
          <circle cx={470} cy={23} r={5} fill="var(--block-split)" />
          <text x={480} y={27} fontSize="12" fill="var(--text-muted)">
            {label("test", "Test")}
          </text>
        </g>
      )}
      {withYAxis && (
        <g>
          <text x={54} y={27} fontSize="12" fill="var(--text-muted)">
            {label("y_axis", "Y response")}
          </text>
          <rect
            x={70}
            y={58}
            width={8}
            height={92}
            rx={2}
            fill="var(--primary)"
            fillOpacity={0.25}
          />
        </g>
      )}
      {step >= 3 && step < 4 && (
        <text x={546} y={27} textAnchor="end" fontSize="12" fontWeight={600} fill="var(--primary)">
          {label("extreme", "Farthest-point sequence")}
        </text>
      )}
    </g>
  );
}

const scenes: Record<SplitDataMode, AnimationScene> = {
  random: ({ step, p, label }) => {
    const shuffleT = stepT(step, p, 1);
    const splitT = stepT(step, p, 2);
    return (
      <g data-split-scene="random">
        <rect
          x={58}
          y={38}
          width={312}
          height={146}
          rx={6}
          fill="var(--surface-2)"
          fillOpacity={0.3}
          stroke="var(--border)"
          opacity={step >= 2 ? 1 : 0.4}
        />
        <rect
          x={396}
          y={38}
          width={148}
          height={146}
          rx={6}
          fill="var(--block-split)"
          fillOpacity={step >= 2 ? 0.06 : 0}
          stroke={step >= 2 ? "var(--block-split)" : "var(--border)"}
          strokeDasharray={step >= 2 ? undefined : "4 3"}
        />
        {step >= 2 && (
          <>
            <text
              x={214}
              y={54}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--block-model)"
            >
              {label("cal", "Calibration (10)")}
            </text>
            <text
              x={470}
              y={54}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--block-split)"
            >
              {label("test", "Test (5)")}
            </text>
          </>
        )}
        {Array.from({ length: 15 }, (_, idx) => {
          const raw = { x: 74 + idx * 31, y: 82 };
          const rank = Math.max(0, RANDOM_ORDER.indexOf(idx));
          const shuffled = { x: 74 + rank * 31, y: 82 };
          const isCal = rank < 10;
          const target = isCal
            ? { x: 86 + (rank % 5) * 44, y: 74 + Math.floor(rank / 5) * 38 }
            : { x: 420 + ((rank - 10) % 3) * 38, y: 74 + Math.floor((rank - 10) / 3) * 38 };
          const x = lerp(lerp(raw.x, shuffled.x, shuffleT), target.x, splitT);
          const y = lerp(lerp(raw.y, shuffled.y, shuffleT), target.y, splitT);
          return (
            <Tile
              key={idx}
              x={x}
              y={y}
              label={String(idx + 1)}
              fill={
                step >= 2
                  ? `color-mix(in srgb, var(--block-${isCal ? "model" : "split"}) 20%, var(--surface))`
                  : "var(--surface-2)"
              }
              stroke={
                step >= 2
                  ? isCal
                    ? "var(--block-model)"
                    : "var(--block-split)"
                  : "var(--node-border)"
              }
            />
          );
        })}
        <text x={552} y={202} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {step === 0
            ? label("pool", "Sample pool")
            : step === 1
              ? label("shuffle", "Shuffled order")
              : label("ratio", "≈ 67 % / 33 % split")}
        </text>
      </g>
    );
  },

  kennard_stone: (ctx) => (
    <OrderScene ctx={ctx} order={KS_ORDER} label={ctx.label} componentName="kennard_stone" />
  ),

  spxy: (ctx) => (
    <OrderScene ctx={ctx} order={SPXY_ORDER} label={ctx.label} withYAxis componentName="spxy" />
  ),

  duplex: ({ step, p, label }) => {
    const cx = 300;
    const cy = 110;
    const sx = 220;
    const sy = 68;
    const pairCount =
      step === 0 ? 0 : step === 1 ? 1 : step === 2 ? 1 : step === 3 ? 3 : DUPLEX_PAIRS.length;
    const colored = step >= 2;
    const colors = SPLIT_POINTS.map(() => "var(--surface-2)");
    const radii = SPLIT_POINTS.map(() => 4.5);
    const pairPositions = DUPLEX_PAIRS.map(([a, b]) => {
      const pa = SPLIT_POINTS[a];
      const pb = SPLIT_POINTS[b];
      if (pa === undefined || pb === undefined) return null;
      return { a: mapPoint(pa, cx, cy, sx, sy), b: mapPoint(pb, cx, cy, sx, sy) };
    });
    DUPLEX_PAIRS.forEach(([a, b], pIdx) => {
      if (pIdx >= pairCount) return;
      const colorA = colored ? "var(--block-model)" : "var(--state-warning)";
      const colorB = colored ? "var(--block-split)" : "var(--state-warning)";
      colors[a] = colorA;
      colors[b] = colorB;
      radii[a] = pIdx === 0 || step === 3 ? 7 : 5.5;
      radii[b] = pIdx === 0 || step === 3 ? 7 : 5.5;
    });
    if (step >= 4) {
      colors[DUPLEX_LEFTOVER] = "var(--block-model)";
      radii[DUPLEX_LEFTOVER] = 5.5;
    }
    return (
      <g data-split-scene="duplex">
        <rect
          x={54}
          y={34}
          width={492}
          height={152}
          rx={6}
          fill="var(--surface-2)"
          fillOpacity={0.3}
          stroke="var(--border)"
        />
        <line x1={70} y1={cy} x2={530} y2={cy} stroke="var(--border)" strokeDasharray="3 3" />
        <line x1={cx} y1={48} x2={cx} y2={176} stroke="var(--border)" strokeDasharray="3 3" />
        {pairPositions.map((pair, idx) =>
          pair !== null && idx < pairCount ? (
            <line
              key={idx}
              x1={pair.a.x}
              y1={pair.a.y}
              x2={pair.b.x}
              y2={pair.b.y}
              stroke={idx === 0 && step === 1 ? "var(--state-warning)" : "var(--border)"}
              strokeWidth={idx === 0 ? 2 : 1.25}
              strokeDasharray={idx === 0 ? undefined : "4 3"}
              opacity={step >= 1 ? 1 : 0}
            />
          ) : null,
        )}
        <ScatterCloud
          points={SPLIT_POINTS}
          cx={cx}
          cy={cy}
          sx={sx}
          sy={sy}
          colors={colors}
          radii={radii}
        />
        {step >= 2 && (
          <g opacity={easeOutCubic(p)}>
            {pairCount >= 1 && pairPositions[0] !== null && (
              <>
                <text
                  x={pairPositions[0]?.a.x ?? 0}
                  y={(pairPositions[0]?.a.y ?? 0) - 12}
                  textAnchor="middle"
                  fontSize="12"
                  fill="var(--block-model)"
                >
                  {label("cal", "cal")}
                </text>
                <text
                  x={pairPositions[0]?.b.x ?? 0}
                  y={(pairPositions[0]?.b.y ?? 0) - 12}
                  textAnchor="middle"
                  fontSize="12"
                  fill="var(--block-split)"
                >
                  {label("test", "test")}
                </text>
              </>
            )}
          </g>
        )}
        <text x={546} y={200} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {step === 4
            ? label("balanced", "Balanced two-way partition")
            : step >= 1
              ? label("pairs", "Farthest pairs alternate cal / test")
              : label("cloud", "Samples in X space")}
        </text>
      </g>
    );
  },

  by_group: ({ step, p, label }) => {
    const sortT = stepT(step, p, 1);
    const boxT = stepT(step, p, 2);
    const moveT = stepT(step, p, 3);
    const checkT = stepT(step, p, 4);
    return (
      <g data-split-scene="by_group">
        <rect
          x={50}
          y={40}
          width={228}
          height={140}
          rx={6}
          fill="var(--block-model)"
          fillOpacity={boxT * 0.07}
          stroke={boxT > 0 ? "var(--block-model)" : "var(--border)"}
          opacity={boxT}
        />
        <rect
          x={336}
          y={40}
          width={212}
          height={140}
          rx={6}
          fill="var(--block-split)"
          fillOpacity={boxT * 0.07}
          stroke={boxT > 0 ? "var(--block-split)" : "var(--border)"}
          opacity={boxT}
        />
        {step >= 2 && (
          <>
            <text
              x={164}
              y={56}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--block-model)"
            >
              {label("cal_groups", "Calibration: groups A, B, C")}
            </text>
            <text
              x={442}
              y={56}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--block-split)"
            >
              {label("test_groups", "Test: groups D, E")}
            </text>
          </>
        )}
        {Array.from({ length: 15 }, (_, idx) => {
          const group = SAMPLE_GROUPS[idx] ?? "A";
          const gIdx = Math.max(0, GROUP_LIST.indexOf(group));
          const members = Array.from({ length: 15 }, (_, j) => j).filter(
            (j) => SAMPLE_GROUPS[j] === group,
          );
          const slot = Math.max(0, members.indexOf(idx));
          const rank = gIdx * 3 + slot;
          const raw = { x: 74 + idx * 31, y: 108 };
          const sorted = { x: 74 + rank * 31, y: 108 };
          const isCal = gIdx < 3;
          const target = isCal
            ? { x: 72 + slot * 34, y: 68 + gIdx * 35 }
            : { x: 358 + slot * 34, y: 88 + (gIdx - 3) * 34 };
          const x = lerp(lerp(raw.x, sorted.x, sortT), target.x, moveT);
          const y = lerp(lerp(raw.y, sorted.y, sortT), target.y, moveT);
          return (
            <g
              key={idx}
              data-group-sample={group}
              transform={`translate(${x.toFixed(2)}, ${y.toFixed(2)})`}
            >
              <rect
                x={0}
                y={0}
                width={24}
                height={28}
                rx={4}
                fill={isCal ? "var(--block-model)" : "var(--block-split)"}
                fillOpacity={step >= 2 ? 0.2 : 0}
                stroke={
                  step >= 2
                    ? isCal
                      ? "var(--block-model)"
                      : "var(--block-split)"
                    : "var(--node-border)"
                }
              />
              <text x={12} y={11} textAnchor="middle" fontSize="12" fill="var(--text)">
                {idx + 1}
              </text>
              <text
                x={12}
                y={24}
                textAnchor="middle"
                fontSize="12"
                fontWeight={600}
                fill={
                  step >= 2
                    ? isCal
                      ? "var(--block-model)"
                      : "var(--block-split)"
                    : "var(--primary)"
                }
              >
                {group}
              </text>
            </g>
          );
        })}
        {step === 4 && (
          <g opacity={checkT}>
            <text
              x={552}
              y={200}
              textAnchor="end"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("intact", "All groups stay intact ✓")}
            </text>
          </g>
        )}
      </g>
    );
  },

  by_column: ({ step, p, label }) => {
    const groupT = stepT(step, p, 2);
    const splitT = stepT(step, p, 3);
    const rows = TABLE_LABELS;
    const x0 = 170;
    const y0 = 54;
    const rowH = 19;
    const colW = 110;
    return (
      <g data-split-scene="by_column">
        <text x={x0 + 55} y={42} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
          {label("sample", "Sample")}
        </text>
        <text x={x0 + colW + 55} y={42} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
          {label("batch", "Batch label")}
        </text>
        <text
          x={x0 + colW * 2 + 55}
          y={42}
          textAnchor="middle"
          fontSize="12"
          fill="var(--text-muted)"
        >
          {/* i18n-ignore */}Y
        </text>
        {rows.map((rowLabel, r) => {
          const y = y0 + r * rowH;
          return (
            <g key={r}>
              <rect
                x={x0}
                y={y}
                width={colW}
                height={rowH - 2}
                rx={2}
                fill="var(--surface-2)"
                stroke="var(--border)"
              />
              <rect
                x={x0 + colW}
                y={y}
                width={colW}
                height={rowH - 2}
                rx={2}
                fill={step >= 1 ? "var(--state-warning)" : "var(--surface-2)"}
                fillOpacity={step >= 1 ? 0.16 : 1}
                stroke={step >= 1 ? "var(--state-warning)" : "var(--border)"}
              />
              <rect
                x={x0 + colW * 2}
                y={y}
                width={colW}
                height={rowH - 2}
                rx={2}
                fill="var(--surface-2)"
                stroke="var(--border)"
              />
              <text x={x0 + 55} y={y + 14} textAnchor="middle" fontSize="12" fill="var(--text)">
                {/* i18n-ignore */}S{r + 1}
              </text>
              <text
                x={x0 + colW + 55}
                y={y + 14}
                textAnchor="middle"
                fontSize="12"
                fontWeight={step >= 1 ? 600 : 400}
                fill={step >= 1 ? "var(--state-warning)" : "var(--text)"}
              >
                {rowLabel}
              </text>
              <text
                x={x0 + colW * 2 + 55}
                y={y + 14}
                textAnchor="middle"
                fontSize="12"
                fill="var(--text-muted)"
              >
                {(0.4 + r * 0.08).toFixed(2)}
              </text>
            </g>
          );
        })}
        {step >= 2 && (
          <g opacity={groupT}>
            <path
              d={`M${x0 + colW - 4},${y0 + 14} q-10,0 -10,16 q0,16 10,16`}
              fill="none"
              stroke="var(--block-model)"
              strokeWidth={1.5}
            />
            <text x={x0 - 18} y={y0 + 40} textAnchor="end" fontSize="12" fill="var(--block-model)">
              {label("group_ab", "B1 / B2")}
            </text>
          </g>
        )}
        {step >= 3 && (
          <g opacity={splitT}>
            <rect
              x={64}
              y={180}
              width={196}
              height={28}
              rx={4}
              fill="var(--block-model)"
              fillOpacity={0.14}
              stroke="var(--block-model)"
            />
            <text
              x={162}
              y={198}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--block-model)"
            >
              {label("cal_rows", "Calibration rows: B1, B2")}
            </text>
            <rect
              x={330}
              y={180}
              width={206}
              height={28}
              rx={4}
              fill="var(--block-split)"
              fillOpacity={0.14}
              stroke="var(--block-split)"
            />
            <text
              x={433}
              y={198}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--block-split)"
            >
              {label("test_rows", "Test rows: B3")}
            </text>
          </g>
        )}
        {step >= 1 && step < 3 && (
          <text x={x0 + colW * 2 + 110} y={y0 + 8} fontSize="12" fill="var(--state-warning)">
            {label("label_col", "Partition by label")}
          </text>
        )}
      </g>
    );
  },

  dataset: ({ step, p, label }) => {
    const cols = 6;
    const rows = 7;
    const cellW = 52;
    const cellH = 20;
    const x0 = 72;
    const y0 = 54;
    const xBlockT = stepT(step, p, 1);
    const yColT = stepT(step, p, 2);
    const metaT = stepT(step, p, 3);
    return (
      <g data-split-scene="dataset">
        {Array.from({ length: rows }, (_, r) =>
          Array.from({ length: cols }, (_, c) => {
            const isX = c >= 0 && c <= 3;
            const isY = c === 4;
            const isMeta = c === 5;
            let fill = "var(--surface-2)";
            let opacity = 0.9;
            if (isX && step >= 1) {
              fill = "var(--block-model)";
              opacity = 0.22 + xBlockT * 0.16;
            } else if (isY && step >= 2) {
              fill = "var(--state-done)";
              opacity = 0.24 + yColT * 0.18;
            } else if (isMeta && step >= 3) {
              fill = "var(--state-warning)";
              opacity = 0.22 + metaT * 0.16;
            }
            return (
              <rect
                key={`${r}-${c}`}
                x={x0 + c * cellW}
                y={y0 + r * cellH}
                width={cellW - 3}
                height={cellH - 3}
                rx={2}
                fill={fill}
                fillOpacity={opacity}
                stroke="var(--border)"
                strokeWidth={0.75}
              />
            );
          }),
        )}
        {step >= 1 && (
          <g opacity={xBlockT}>
            <rect
              x={x0 - 4}
              y={y0 - 4}
              width={cellW * 4 + 5}
              height={rows * cellH + 5}
              rx={5}
              fill="none"
              stroke="var(--block-model)"
              strokeWidth={1.75}
            />
            <text
              x={x0 + cellW * 2}
              y={y0 + rows * cellH + 22}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--block-model)"
            >
              {label("x_block", "X — feature matrix")}
            </text>
          </g>
        )}
        {step >= 2 && (
          <g opacity={yColT}>
            <rect
              x={x0 + cellW * 4 - 4}
              y={y0 - 4}
              width={cellW + 5}
              height={rows * cellH + 5}
              rx={5}
              fill="none"
              stroke="var(--state-done)"
              strokeWidth={1.75}
            />
            <text
              x={x0 + cellW * 4 + cellW / 2}
              y={y0 - 12}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("y_vec", "Y")}
            </text>
          </g>
        )}
        {step >= 3 && (
          <g opacity={metaT}>
            <rect
              x={x0 + cellW * 5 - 4}
              y={y0 - 4}
              width={cellW + 5}
              height={rows * cellH + 5}
              rx={5}
              fill="none"
              stroke="var(--state-warning)"
              strokeWidth={1.75}
            />
            <text
              x={x0 + cellW * 5 + cellW / 2}
              y={y0 - 12}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-warning)"
            >
              {label("meta", "Metadata")}
            </text>
          </g>
        )}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <path
              d={`M${x0 + cellW * 4 + 8},${y0 + rows * cellH + 8} L360,${y0 + rows * cellH + 8}`}
              stroke="var(--text-muted)"
              strokeDasharray="3 3"
            />
            <text x={x0} y={204} fontSize="12" fontWeight={600} fill="var(--block-model)">
              {label("outputs", "Aligned outputs: X, Y, and metadata")}
            </text>
          </g>
        )}
      </g>
    );
  },

  average: ({ step, p, label }) => {
    const groupT = stepT(step, p, 1);
    const meanT = stepT(step, p, 2);
    const collapseT = stepT(step, p, 3);
    const finalT = stepT(step, p, 4);
    const groupRows = [80, 118, 156];
    const amplitudes = [0.36, 0.28, 0.24];
    return (
      <g data-split-scene="average">
        <line
          x1={PLOT_LEFT}
          y1={PLOT_BOTTOM}
          x2={PLOT_RIGHT}
          y2={PLOT_BOTTOM}
          stroke="var(--border)"
        />
        {groupRows.map((baseY, gIdx) => {
          const amp = amplitudes[gIdx] ?? 0.26;
          const meanVals = US.map(
            (u) => baseY - baseSpectrum(u) * amp * 110 - (1 - baseSpectrum(u)) * 18,
          );
          const meanPath = curvePath(
            meanVals,
            PLOT_LEFT + 34,
            PLOT_RIGHT - 20,
            PLOT_TOP,
            PLOT_BOTTOM,
            20,
            190,
          );
          const reps = [-1, 0, 1];
          return (
            <g key={gIdx}>
              {step >= 1 && (
                <g opacity={groupT}>
                  <path
                    d={`M${PLOT_LEFT + 6},${baseY - 18} L${PLOT_LEFT + 6},${baseY + 22}`}
                    stroke="var(--primary)"
                    strokeWidth={2}
                  />
                  <text
                    x={PLOT_LEFT - 4}
                    y={baseY + 5}
                    textAnchor="end"
                    fontSize="12"
                    fill="var(--primary)"
                  >
                    {label("rep_group", "Group {{n}}").replace("{{n}}", String(gIdx + 1))}
                  </text>
                </g>
              )}
              {reps.map((delta, rIdx) => {
                const repVals = US.map((u, i) => {
                  const noise = 0.07 * Math.sin(i * 1.7 + gIdx * 1.3 + rIdx * 2.1);
                  return (
                    baseY -
                    (baseSpectrum(u) + noise + 0.015 * delta) * amp * 110 -
                    (1 - baseSpectrum(u)) * 18
                  );
                });
                const opacity = step === 0 ? 0.55 : step >= 3 ? lerp(0.55, 0.14, collapseT) : 0.5;
                return (
                  <path
                    key={rIdx}
                    d={curvePath(
                      repVals,
                      PLOT_LEFT + 34,
                      PLOT_RIGHT - 20,
                      PLOT_TOP,
                      PLOT_BOTTOM,
                      20,
                      190,
                    )}
                    fill="none"
                    stroke="var(--text-muted)"
                    strokeWidth={1}
                    opacity={opacity}
                  />
                );
              })}
              {step >= 2 && (
                <path
                  d={meanPath}
                  fill="none"
                  stroke="var(--block-data)"
                  strokeWidth={lerp(1.5, 2.5, meanT)}
                  opacity={meanT}
                  strokeLinejoin="round"
                />
              )}
            </g>
          );
        })}
        <text
          x={PLOT_RIGHT}
          y={32}
          textAnchor="end"
          fontSize="12"
          fontWeight={step >= 4 ? 600 : 400}
          fill={step >= 4 ? "var(--state-done)" : "var(--text-muted)"}
          opacity={finalT > 0 ? 1 : 0.9}
        >
          {step === 0
            ? label("reps", "Replicate samples")
            : step === 1
              ? label("grouped", "Grouped by sample")
              : step === 2
                ? label("mean", "Mean inside each group")
                : step === 3
                  ? label("collapse", "Noise averages down")
                  : label("averaged", "Clean averaged samples")}
        </text>
      </g>
    );
  },

  impute: ({ step, p, label }) => {
    const gapStart = 22;
    const gapEnd = 36;
    const gapT = stepT(step, p, 1);
    const lineT = stepT(step, p, 2);
    const fillT = stepT(step, p, 3);
    const baseVals = US.map((u) => baseSpectrum(u));
    const left = baseVals.slice(0, gapStart + 1);
    const right = baseVals.slice(gapEnd);
    const xLeftEnd = PLOT_LEFT + (gapStart / (N - 1)) * (PLOT_RIGHT - PLOT_LEFT);
    const xRightStart = PLOT_LEFT + (gapEnd / (N - 1)) * (PLOT_RIGHT - PLOT_LEFT);
    const imputed = baseVals.map((v, i) => {
      if (i > gapStart && i < gapEnd) {
        const a = baseVals[gapStart] ?? v;
        const b = baseVals[gapEnd] ?? v;
        const f = (i - gapStart) / (gapEnd - gapStart);
        return lerp(a, b, f) + 0.04 * Math.sin(f * Math.PI);
      }
      return v;
    });
    const gapX = xLeftEnd;
    const gapW = xRightStart - xLeftEnd;
    return (
      <g data-split-scene="impute">
        <line
          x1={PLOT_LEFT}
          y1={PLOT_BOTTOM}
          x2={PLOT_RIGHT}
          y2={PLOT_BOTTOM}
          stroke="var(--border)"
        />
        <line x1={PLOT_LEFT} y1={PLOT_TOP} x2={PLOT_LEFT} y2={PLOT_BOTTOM} stroke="var(--border)" />
        <path
          d={curvePath(left, PLOT_LEFT, xLeftEnd, PLOT_TOP, PLOT_BOTTOM, -0.1, 1.2)}
          fill="none"
          stroke="var(--block-data)"
          strokeWidth={2.3}
          strokeLinejoin="round"
        />
        <path
          d={curvePath(right, xRightStart, PLOT_RIGHT, PLOT_TOP, PLOT_BOTTOM, -0.1, 1.2)}
          fill="none"
          stroke="var(--block-data)"
          strokeWidth={2.3}
          strokeLinejoin="round"
        />
        {step >= 1 && (
          <g opacity={gapT}>
            <rect
              x={gapX}
              y={PLOT_TOP}
              width={Math.max(4, gapW)}
              height={PLOT_BOTTOM - PLOT_TOP}
              fill="var(--state-warning)"
              fillOpacity={0.14}
              stroke="var(--state-warning)"
              strokeDasharray="3 3"
            />
            <text
              x={gapX + gapW / 2}
              y={PLOT_TOP - 8}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-warning)"
            >
              {label("missing", "Missing values")}
            </text>
          </g>
        )}
        {step >= 2 && (
          <g opacity={lineT}>
            <path
              d={curvePath(
                imputed.slice(gapStart, gapEnd + 1),
                xLeftEnd,
                xRightStart,
                PLOT_TOP,
                PLOT_BOTTOM,
                -0.1,
                1.2,
              )}
              fill="none"
              stroke="var(--primary)"
              strokeWidth={2}
              strokeDasharray="5 3"
              strokeLinejoin="round"
            />
          </g>
        )}
        {step >= 3 && (
          <path
            d={pathOf(imputed)}
            fill="none"
            stroke="var(--block-data)"
            strokeWidth={2.4}
            strokeLinejoin="round"
            opacity={fillT}
          />
        )}
        <text
          x={PLOT_RIGHT}
          y={200}
          textAnchor="end"
          fontSize="12"
          fill={step === 4 ? "var(--state-done)" : "var(--text-muted)"}
        >
          {step === 0
            ? label("gap", "Gap in the sample")
            : step === 1
              ? label("flagged", "Gap marked")
              : step === 2
                ? label("interp", "Interpolate across neighbours")
                : step === 3
                  ? label("filled", "Gap filled smoothly")
                  : label("complete", "Continuous sample restored")}
        </text>
      </g>
    );
  },

  interpolate: ({ step, p, label }) => {
    const gridT = stepT(step, p, 1);
    const snapT = stepT(step, p, 2);
    const finalT = stepT(step, p, 3);
    const irregular = [0.08, 0.17, 0.21, 0.34, 0.39, 0.52, 0.58, 0.66, 0.71, 0.8, 0.84, 0.95];
    const count = irregular.length;
    const base = US.map((u) => baseSpectrum(u));
    return (
      <g data-split-scene="interpolate">
        <line
          x1={PLOT_LEFT}
          y1={PLOT_BOTTOM}
          x2={PLOT_RIGHT}
          y2={PLOT_BOTTOM}
          stroke="var(--border)"
        />
        <line x1={PLOT_LEFT} y1={PLOT_TOP} x2={PLOT_LEFT} y2={PLOT_BOTTOM} stroke="var(--border)" />
        <path
          d={pathOf(base)}
          fill="none"
          stroke="var(--text-muted)"
          strokeWidth={1.25}
          strokeDasharray="4 3"
          opacity={0.55}
        />
        {step >= 2 &&
          Array.from({ length: count }, (_, i) => {
            const x = PLOT_LEFT + (i / (count - 1)) * (PLOT_RIGHT - PLOT_LEFT);
            return (
              <line
                key={i}
                x1={x}
                y1={PLOT_TOP}
                x2={x}
                y2={PLOT_BOTTOM}
                stroke="var(--border)"
                strokeWidth={0.75}
                opacity={0.6 * gridT}
              />
            );
          })}
        {irregular.map((u, idx) => {
          const targetU = idx / (count - 1);
          const curU = lerp(u, targetU, snapT);
          const cx = PLOT_LEFT + curU * (PLOT_RIGHT - PLOT_LEFT);
          const cy = PLOT_BOTTOM - ((baseSpectrum(u) + 0.1) / 1.3) * (PLOT_BOTTOM - PLOT_TOP);
          const cyTarget =
            PLOT_BOTTOM - ((baseSpectrum(targetU) + 0.1) / 1.3) * (PLOT_BOTTOM - PLOT_TOP);
          const yy = lerp(cy, cyTarget, snapT);
          return (
            <circle
              key={idx}
              cx={cx}
              cy={yy}
              r={4.5}
              fill="var(--block-data)"
              fillOpacity={0.82}
              stroke="var(--surface)"
              strokeWidth={1}
            />
          );
        })}
        {step >= 3 && (
          <path
            d={curvePath(
              US.map((u) => baseSpectrum(u)),
              PLOT_LEFT,
              PLOT_RIGHT,
              PLOT_TOP,
              PLOT_BOTTOM,
              -0.1,
              1.2,
            )}
            fill="none"
            stroke="var(--block-data)"
            strokeWidth={2.4}
            strokeLinejoin="round"
            opacity={finalT}
          />
        )}
        <text
          x={PLOT_RIGHT}
          y={200}
          textAnchor="end"
          fontSize="12"
          fill={step >= 3 ? "var(--state-done)" : "var(--text-muted)"}
        >
          {step === 0
            ? label("irregular", "Irregular sample positions")
            : step === 1
              ? label("uneven", "Uneven axis spacing")
              : step === 2
                ? label("grid", "Uniform target grid")
                : step === 3
                  ? label("snapped", "Samples snapped to grid")
                  : label("resampled", "Uniformly resampled samples")}
        </text>
      </g>
    );
  },

  select: ({ step, p, label }) => {
    const rowT = stepT(step, p, 1);
    const colT = stepT(step, p, 2);
    const keepT = stepT(step, p, 3);
    const cols = 10;
    const rows = 8;
    const cellW = 42;
    const cellH = 16;
    const x0 = 120;
    const y0 = 48;
    return (
      <g data-split-scene="select">
        {Array.from({ length: rows }, (_, r) =>
          Array.from({ length: cols }, (_, c) => {
            const rowKept = r >= 1 && r <= 6;
            const colKept = c >= 2 && c <= 7;
            const removedByRow = step >= 1 && !rowKept;
            const removedByCol = step >= 2 && !colKept;
            const fill = !rowKept || !colKept ? "var(--state-warning)" : "var(--block-data)";
            const opacity =
              removedByRow || removedByCol
                ? lerp(0.45, 0.08, Math.max(rowT, colT) * keepT)
                : 0.35 + keepT * 0.2;
            const cellOpacity =
              step === 0
                ? 0.5
                : (removedByRow ? 1 - rowT * 0.82 : 1) *
                  (removedByCol ? 1 - colT * 0.82 : 1) *
                  Math.max(0.14, opacity);
            return (
              <rect
                key={`${r}-${c}`}
                x={x0 + c * cellW}
                y={y0 + r * cellH}
                width={cellW - 3}
                height={cellH - 3}
                rx={2}
                fill={fill}
                fillOpacity={cellOpacity}
                stroke="var(--border)"
                strokeWidth={0.75}
              />
            );
          }),
        )}
        {step >= 3 && (
          <g opacity={keepT}>
            <rect
              x={x0 + 2 * cellW - 4}
              y={y0 + 1 * cellH - 4}
              width={6 * cellW + 5}
              height={6 * cellH + 5}
              rx={5}
              fill="none"
              stroke="var(--state-done)"
              strokeWidth={2}
            />
            <text
              x={x0 + 5 * cellW}
              y={y0 + rows * cellH + 22}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("kept", "6 samples × 6 variables kept")}
            </text>
          </g>
        )}
        {step >= 1 && step < 3 && (
          <text
            x={x0 + 5 * cellW}
            y={y0 + rows * cellH + 22}
            textAnchor="middle"
            fontSize="12"
            fill={step === 1 ? "var(--state-warning)" : "var(--text-muted)"}
          >
            {step === 1
              ? label("rows", "Outlier samples removed")
              : label("bands", "Informative variables selected")}
          </text>
        )}
      </g>
    );
  },

  transform_columns: ({ step, p, label }) => {
    const raw = [0.42, 0.3, 0.2, 0.12, 0.08, 0.05, 0.03, 0.02];
    const transformed = [0.06, 0.12, 0.2, 0.28, 0.24, 0.17, 0.1, 0.06];
    const transformT = stepT(step, p, 2);
    const curveT = stepT(step, p, 1);
    const x0 = 110;
    const yBottom = 168;
    const barW = 44;
    return (
      <g data-split-scene="transform_columns">
        <line x1={x0 - 20} y1={yBottom} x2={548} y2={yBottom} stroke="var(--border)" />
        <line x1={x0 - 20} y1={52} x2={x0 - 20} y2={yBottom} stroke="var(--border)" />
        <text x={x0 - 26} y={62} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {label("count", "Count")}
        </text>
        {raw.map((height, idx) => {
          const h = lerp(height, transformed[idx] ?? height, transformT);
          const x = x0 + idx * 54;
          const barH = h * 250;
          return (
            <rect
              key={idx}
              x={x}
              y={yBottom - barH}
              width={barW}
              height={Math.max(2, barH)}
              rx={2}
              fill={step >= 2 ? "var(--block-data)" : "var(--primary)"}
              fillOpacity={0.62}
              stroke="var(--border)"
            />
          );
        })}
        {step >= 1 && (
          <g opacity={curveT}>
            <path
              // A logarithm: steep at first, then flat.
              d={`M${x0 - 10},${yBottom - 8} Q${x0 + 30},${yBottom - 112} ${x0 + 332},${yBottom - 120}`}
              fill="none"
              stroke="var(--state-warning)"
              strokeWidth={2.25}
              strokeDasharray="6 3"
            />
            <text
              x={x0 + 332}
              y={yBottom - 128}
              textAnchor="end"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-warning)"
            >
              {label("transform", "log / power transform")}
            </text>
          </g>
        )}
        <text
          x={548}
          y={200}
          textAnchor="end"
          fontSize="12"
          fill={step >= 3 ? "var(--state-done)" : "var(--text-muted)"}
        >
          {step === 0
            ? label("skewed", "Right-skewed distribution")
            : step === 1
              ? label("apply", "Apply column transform")
              : step === 2
                ? label("morph", "Tail compressed, small values lifted")
                : step === 3
                  ? label("symmetric", "More symmetric distribution")
                  : label("ready", "Transformed column ready for modelling")}
        </text>
      </g>
    );
  },
};

export interface SplitDataAnimationProps {
  initialMode?: SplitDataMode;
  className?: string;
}

export function SplitDataAnimation({ initialMode = "random", className }: SplitDataAnimationProps) {
  const { t } = useTranslation("learn");
  const mode = initialMode;
  const clock = useAnimationClock({ stepCount: STEP_COUNT, stepDurationMs: 1600 });
  const { step, stepProgress } = clock;
  const title = t(`animations.${mode}.title`, { defaultValue: TITLES[mode] });
  const caption = t(`animations.${mode}.step${step + 1}`, {
    defaultValue: CAPTIONS[mode][step] ?? "",
  });
  const label = (key: string, defaultValue: string) =>
    String(t(`animations.${mode}.${key}`, { defaultValue }));
  const Scene = scenes[mode];

  return (
    <AnimationStage
      clock={clock}
      title={title}
      caption={caption}
      stepCount={STEP_COUNT}
      className={className}
    >
      <svg
        role="img"
        aria-label={title}
        data-split-data-mode={mode}
        viewBox="0 0 600 220"
        className="block h-auto w-full"
        style={{ fontFamily: "var(--font-ui)" }}
      >
        {Scene({ step, p: stepProgress, label })}
      </svg>
    </AnimationStage>
  );
}
