// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/KFoldAnimation.tsx — calm 3Blue1Brown-style pure SVG
// validation diagrams: one dedicated 5-step visual for every Validate block.
import { useTranslation } from "react-i18next";

import { AnimationStage } from "./AnimationStage";
import {
  type AnimationScene,
  type CvMethod,
  easeInOutCubic,
  easeOutCubic,
  lerp,
  stepT,
} from "./types";
import { useAnimationClock } from "./useAnimationClock";

const STEP_COUNT = 5;
const SAMPLE_COUNT = 15;
const TILE_SIZE = 24;

const TITLES: Record<CvMethod, string> = {
  validation: "Hold-out validation",
  cv: "Cross-validation overview",
  kfold: "k-fold cross-validation",
  repeated_kfold: "Repeated k-fold cross-validation",
  group_kfold: "Group k-fold",
  venetian_blinds: "Venetian blinds",
  contiguous_blocks: "Contiguous blocks",
  loo: "Leave-one-out validation",
  monte_carlo: "Monte Carlo validation",
  nested_cv: "Nested cross-validation",
  test_set: "Locked test set",
  permutation: "Permutation test",
  grid_search: "Grid search",
  compare: "Model comparison",
  iso12099: "ISO 12099 checks",
};

const CAPTIONS: Record<CvMethod, readonly string[]> = {
  validation: [
    "Start with all 15 measured samples in one pool.",
    "Split into a calibration set and a held-out validation set.",
    "Fit the model on calibration samples only.",
    "Predict the untouched validation samples.",
    "Report validation error on data the model never saw.",
  ],
  cv: [
    "Cross-validation compares several train / validate partitions.",
    "Each fold reserves a different slice for validation.",
    "Every sample is validated exactly once.",
    "Cycle through all folds and collect each fold error.",
    "Average the fold errors for a stable performance estimate.",
  ],
  kfold: [
    "Shuffle the 15 samples and divide them into 5 equal folds.",
    "Each fold holds 3 samples in turn.",
    "Hold Fold 1 out for validation and train on the rest.",
    "Rotate the validation fold across all five folds.",
    "Average the five fold errors into one RMSECV.",
  ],
  repeated_kfold: [
    "One k-fold split can depend on a lucky shuffle.",
    "Repeat k-fold with a fresh shuffled assignment.",
    "Run another independent shuffle and fold partition.",
    "Complete several repeats to sample split variability.",
    "Average errors across repeats for a robust estimate.",
  ],
  group_kfold: [
    "Replicates of the same biological group are scattered in the strip.",
    "Assign whole groups to folds so replicates stay together.",
    "Hold Group A out as validation, train on Groups B–E.",
    "Rotate the held-out group through every group.",
    "Group k-fold prevents replicate leakage across folds.",
  ],
  venetian_blinds: [
    "Line up all samples in acquisition order.",
    "Assign folds cyclically: every 5th sample belongs to the same fold.",
    "Hold Fold 1 out, spread evenly down the strip.",
    "Rotate the validation stripes through all five folds.",
    "Venetian blinds guards against slow instrument drift.",
  ],
  contiguous_blocks: [
    "Line up all samples in acquisition order.",
    "Split the strip into contiguous blocks of adjacent samples.",
    "Hold the first block out for validation.",
    "Rotate the held-out contiguous block across the strip.",
    "Contiguous blocks expose drift or seasonal ordering effects.",
  ],
  loo: [
    "Leave-one-out keeps 14 samples for training and 1 for validation.",
    "Hold sample 1 out and fit on the remaining samples.",
    "Slide the held-out sample through all 15 samples.",
    "Record one prediction error for every left-out sample.",
    "Average all 15 leave-one-out errors for the final estimate.",
  ],
  monte_carlo: [
    "Monte Carlo validation repeats random train / validation draws.",
    "Draw a random 70 / 30 split and fit the model.",
    "Draw a fresh random split and repeat the evaluation.",
    "Accumulate many subsample splits and their errors.",
    "Summarise the error distribution with its mean.",
  ],
  nested_cv: [
    "Nested CV uses separate inner and outer loops.",
    "Reserve an outer test fold and keep it untouched.",
    "Tune hyperparameters with inner cross-validation.",
    "Evaluate the tuned model once on the outer test fold.",
    "Nested CV estimates performance without tuning optimism.",
  ],
  test_set: [
    "Start with all measured samples before any modelling.",
    "Lock a test partition away from the calibration set.",
    "Fit and tune only on the calibration partition.",
    "Keep the locked test samples untouched until the end.",
    "Unlock once and report the final unbiased test error.",
  ],
  permutation: [
    "The real model pairs each sample with its true response.",
    "Randomly shuffle the response labels to break the link.",
    "Refit many times to build a null score distribution.",
    "Place the real model score beside the null distribution.",
    "A score far in the tail gives a small permutation p-value.",
  ],
  grid_search: [
    "Define a 2D grid of candidate hyperparameter pairs.",
    "Evaluate cross-validated error at every grid point.",
    "Colour each cell by its validation error.",
    "Identify the grid cell with the lowest error.",
    "Select the best hyperparameter pair from the heatmap.",
  ],
  compare: [
    "Fit four candidate models on the same calibration data.",
    "Measure each model’s validation error under identical folds.",
    "Show each model’s error with its fold spread.",
    "Highlight the model with the lowest error.",
    "Choose the best-performing candidate for deployment.",
  ],
  iso12099: [
    "ISO 12099 defines routine-method performance checks.",
    "Measure bias, SEP, and the slope of predicted versus reference.",
    "Place each metric inside its allowed tolerance band.",
    "Compare the marker against the ISO limits.",
    "Pass all checks to accept the calibration transfer.",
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
const KFOLD_ASSIGNMENT = [0, 2, 4, 1, 3, 4, 2, 0, 3, 1, 4, 2, 3, 0, 1] as const;
const SHUFFLES = [
  [0, 2, 4, 1, 3, 4, 2, 0, 3, 1, 4, 2, 3, 0, 1],
  [3, 1, 4, 0, 2, 0, 3, 4, 1, 2, 4, 1, 0, 3, 2],
  [1, 4, 2, 3, 0, 2, 1, 3, 4, 1, 0, 4, 2, 3, 1],
  [4, 0, 3, 2, 1, 3, 0, 4, 2, 0, 3, 1, 4, 2, 0],
] as const;
const KFOLD_ERRORS = [0.42, 0.37, 0.45, 0.39, 0.41] as const;
const LOO_ERRORS = [
  0.36, 0.39, 0.44, 0.35, 0.42, 0.47, 0.34, 0.4, 0.43, 0.38, 0.46, 0.37, 0.41, 0.39, 0.45,
] as const;
const MONTE_CARLO_ROUNDS = [
  [1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1, 1, 0, 1],
  [0, 1, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0],
  [1, 1, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 0, 1, 1],
] as const;
const MONTE_CARLO_ERRORS = [0.41, 0.46, 0.38, 0.44, 0.49, 0.4, 0.43] as const;
const PERMUTATION_SCORES = [
  0.04, 0.11, 0.19, 0.08, 0.26, 0.15, 0.32, 0.22, 0.12, 0.28, 0.17, 0.06, 0.24, 0.14, 0.2,
] as const;
const GRID_ERRORS = [
  [0.62, 0.55, 0.49, 0.47, 0.52],
  [0.51, 0.44, 0.36, 0.39, 0.45],
  [0.46, 0.37, 0.29, 0.34, 0.42],
  [0.48, 0.4, 0.35, 0.38, 0.44],
] as const;
const COMPARE_MODELS = [
  { id: "mlr", error: 0.62, spread: 0.06 },
  { id: "pcr", error: 0.48, spread: 0.05 },
  { id: "pls", error: 0.34, spread: 0.03 },
  { id: "ridge", error: 0.39, spread: 0.04 },
] as const;

function stripX(idx: number, left = 74, step = 31): number {
  return left + idx * step;
}

interface TileProps {
  x: number;
  y: number;
  label: string;
  fill?: string;
  stroke?: string;
  fillOpacity?: number;
  strokeWidth?: number;
  opacity?: number;
  width?: number;
  height?: number;
  dashed?: boolean;
}

function Tile({
  x,
  y,
  label,
  fill = "var(--surface-2)",
  stroke = "var(--node-border)",
  fillOpacity = 1,
  strokeWidth = 1,
  opacity = 1,
  width = TILE_SIZE,
  height = TILE_SIZE,
  dashed = false,
}: TileProps) {
  return (
    <g transform={`translate(${x.toFixed(2)}, ${y.toFixed(2)})`} opacity={opacity}>
      <rect
        x={0}
        y={0}
        width={width}
        height={height}
        rx={4}
        fill={fill}
        fillOpacity={fillOpacity}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={dashed ? "3 2" : undefined}
      />
      <text
        x={width / 2}
        y={height / 2 + 4}
        textAnchor="middle"
        fontSize="12"
        fontWeight={500}
        fill="var(--text)"
      >
        {label}
      </text>
    </g>
  );
}

function Bin({
  x,
  y,
  width,
  height,
  title,
  active,
  dashed = true,
  opacity = 1,
  tone = "split",
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  active: boolean;
  dashed?: boolean;
  opacity?: number;
  tone?: "split" | "primary" | "warning";
}) {
  const color =
    tone === "primary"
      ? "var(--primary)"
      : tone === "warning"
        ? "var(--state-warning)"
        : "var(--block-split)";
  return (
    <g opacity={opacity}>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={6}
        fill={active ? color : "var(--surface)"}
        fillOpacity={active ? 0.12 : 0.7}
        stroke={active ? color : "var(--border)"}
        strokeWidth={active ? 1.75 : 1}
        strokeDasharray={dashed && !active ? "3 3" : undefined}
      />
      <text
        x={x + width / 2}
        y={y + 15}
        textAnchor="middle"
        fontSize="12"
        fontWeight={500}
        fill={active ? color : "var(--text-muted)"}
      >
        {title}
      </text>
    </g>
  );
}

function ErrorBars({
  values,
  xLeft = 84,
  xRight = 548,
  top = 150,
  bottom = 194,
  maxValue = 0.65,
  revealCount,
  highlightIndex = -1,
  meanValue,
  meanAlpha = 0,
  color = "var(--primary)",
}: {
  values: readonly number[];
  xLeft?: number;
  xRight?: number;
  top?: number;
  bottom?: number;
  maxValue?: number;
  revealCount: number;
  highlightIndex?: number;
  meanValue?: number;
  meanAlpha?: number;
  color?: string;
}) {
  const height = bottom - top;
  const slotWidth = (xRight - xLeft) / values.length;
  const barWidth = Math.max(7, Math.min(30, slotWidth * 0.56));
  const meanY = meanValue !== undefined ? bottom - (meanValue / maxValue) * height : bottom;
  // Up to six bars have numbers above them: the mean stands beside the chart, or between two bars.
  const meanAt =
    values.length > 6
      ? ({ x: xRight, y: meanY - 5, textAnchor: "end" } as const)
      : xRight < 540
        ? ({ x: xRight + 6, y: meanY + 4, textAnchor: "start" } as const)
        : ({ x: xLeft + slotWidth, y: meanY + 14, textAnchor: "middle" } as const);
  return (
    <g>
      <line x1={xLeft - 18} y1={bottom} x2={xRight} y2={bottom} stroke="var(--border)" />
      <line x1={xLeft - 18} y1={top} x2={xLeft - 18} y2={bottom} stroke="var(--border)" />
      <text
        x={xLeft - 24}
        y={top + height / 2 + 4}
        textAnchor="end"
        fontSize="12"
        fill="var(--text-muted)"
      >
        {/* i18n-ignore */}
        RMSECV
      </text>
      {values.map((val, idx) => {
        const cx = xLeft + idx * slotWidth + slotWidth / 2;
        const shown = idx < revealCount;
        const h = shown ? (val / maxValue) * height : 2;
        const isCurrent = idx === highlightIndex;
        return (
          <g key={idx} opacity={shown ? 1 : 0.25}>
            <rect
              x={cx - barWidth / 2}
              y={bottom - h}
              width={barWidth}
              height={h}
              rx={2}
              fill={isCurrent ? "var(--block-split)" : color}
              fillOpacity={isCurrent ? 0.88 : 0.55}
            />
            {shown && values.length <= 6 && (
              <text x={cx} y={bottom - h - 4} textAnchor="middle" fontSize="12" fill="var(--text)">
                {val.toFixed(2)}
              </text>
            )}
          </g>
        );
      })}
      {meanAlpha > 0 && (
        <g opacity={meanAlpha}>
          <line
            x1={xLeft - 18}
            y1={meanY}
            x2={xRight}
            y2={meanY}
            stroke="var(--state-done)"
            strokeWidth={1.75}
            strokeDasharray="5 3"
          />
          <text {...meanAt} fontSize="12" fontWeight={600} fill="var(--state-done)">
            {/* i18n-ignore */}μ = {meanValue?.toFixed(2)}
          </text>
        </g>
      )}
    </g>
  );
}

function Padlock({ x, y, open = false }: { x: number; y: number; open?: boolean }) {
  return (
    <g transform={`translate(${x}, ${y})`} data-padlock={open ? "open" : "locked"}>
      <rect x={0} y={7} width={16} height={12} rx={2} fill="var(--state-warning)" />
      <path
        d={open ? "M3,7 L3,3 Q3,-2 8,-2 Q13,-2 13,3" : "M3,7 L3,3 Q3,-2 8,-2 Q13,-2 13,3 L13,7"}
        fill="none"
        stroke="var(--state-warning)"
        strokeWidth={2}
        strokeLinecap="round"
      />
      <circle cx={8} cy={13} r={1.8} fill="var(--surface)" />
    </g>
  );
}

const scenes: Record<CvMethod, AnimationScene> = {
  validation: ({ step, p, label }) => {
    const splitT = stepT(step, p, 1);
    const fitT = stepT(step, p, 2);
    const predT = stepT(step, p, 3);
    const evalT = stepT(step, p, 4);
    return (
      <g data-validate-scene="validation">
        <Bin
          x={76}
          y={36}
          width={208}
          height={94}
          title={label("cal", "Calibration (10)")}
          active={step >= 1}
          opacity={splitT}
        />
        <Bin
          x={398}
          y={36}
          width={142}
          height={94}
          title={label("val", "Validation (5)")}
          active={step >= 3}
          opacity={splitT}
          tone="warning"
        />
        {Array.from({ length: SAMPLE_COUNT }, (_, idx) => {
          const isVal = idx >= 10;
          const raw = { x: stripX(idx), y: 72 };
          const target = isVal
            ? { x: 420 + (idx - 10) * 26, y: 86 }
            : { x: 92 + (idx % 5) * 38, y: 68 + Math.floor(idx / 5) * 32 };
          return (
            <Tile
              key={idx}
              x={lerp(raw.x, target.x, splitT)}
              y={lerp(raw.y, target.y, splitT)}
              label={String(idx + 1)}
              fill={isVal ? "var(--block-split)" : "var(--surface-2)"}
              fillOpacity={isVal ? 0.22 : 1}
              stroke={isVal ? "var(--block-split)" : "var(--node-border)"}
              strokeWidth={isVal ? 1.6 : 1}
            />
          );
        })}
        {step >= 2 && (
          <g opacity={fitT}>
            <rect
              x={292}
              y={64}
              width={96}
              height={34}
              rx={5}
              fill="var(--surface)"
              stroke="var(--primary)"
            />
            <text
              x={340}
              y={86}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--primary)"
            >
              {label("fit", "fit model")}
            </text>
          </g>
        )}
        {step >= 3 && (
          <g opacity={predT}>
            {Array.from({ length: 5 }, (_, j) => (
              <path
                key={j}
                d={`M${(482 + j * 8).toFixed(1)},${112 + (j % 2) * 3} l3,3 l5,-6`}
                fill="none"
                stroke="var(--state-done)"
                strokeWidth={1.75}
                strokeLinecap="round"
              />
            ))}
          </g>
        )}
        <line x1={76} y1={170} x2={540} y2={170} stroke="var(--border)" />
        <rect
          x={84}
          y={182 - 22 * evalT}
          width={56}
          height={Math.max(2, 22 * evalT)}
          rx={2}
          fill="var(--state-done)"
          fillOpacity={0.75}
        />
        <text x={150} y={182} fontSize="12" fill="var(--text-muted)">
          {step === 4
            ? label("rmsep", "Validation error = 0.36")
            : label("pending", "Held-out error pending")}
        </text>
      </g>
    );
  },

  cv: ({ step, p, label }) => {
    const rows = 5;
    const cols = 8;
    const reveal =
      step === 0
        ? 0
        : step === 1
          ? 1
          : step === 2
            ? 2 + Math.min(2, Math.floor(p * 2))
            : step === 3
              ? 4
              : rows;
    const activeRow =
      step === 1 ? 0 : step === 2 ? Math.min(3, 1 + Math.floor(p * 3)) : step === 3 ? 4 : -1;
    const cellW = 42;
    const cellH = 14;
    const x0 = 164;
    const y0 = 42;
    return (
      <g data-validate-scene="cv">
        <text x={78} y={30} fontSize="12" fill="var(--text-muted)">
          {label("folds", "Folds")}
        </text>
        <text
          x={x0 + (cols * cellW) / 2}
          y={30}
          textAnchor="middle"
          fontSize="12"
          fill="var(--text-muted)"
        >
          {label("samples", "Samples in order")}
        </text>
        {Array.from({ length: rows }, (_, r) => (
          <g key={r} opacity={r <= reveal - 1 ? 1 : 0.18}>
            <text
              x={112}
              y={y0 + r * 25 + 12}
              textAnchor="end"
              fontSize="12"
              fill={r === activeRow ? "var(--block-split)" : "var(--text-muted)"}
              fontWeight={r === activeRow ? 600 : 400}
            >
              {label("fold_n", "Fold {{n}}").replace("{{n}}", String(r + 1))}
            </text>
            {Array.from({ length: cols }, (_, c) => {
              const isVal = c === r;
              return (
                <rect
                  key={c}
                  x={x0 + c * cellW}
                  y={y0 + r * 25}
                  width={cellW - 3}
                  height={cellH}
                  rx={2}
                  fill={isVal ? "var(--block-split)" : "var(--surface-2)"}
                  fillOpacity={isVal ? 0.82 : 0.9}
                  stroke={r === activeRow ? "var(--block-split)" : "var(--border)"}
                  strokeWidth={r === activeRow ? 1.4 : 0.8}
                />
              );
            })}
          </g>
        ))}
        <g transform="translate(132, 176)">
          <rect
            x={0}
            y={0}
            width={10}
            height={10}
            rx={2}
            fill="var(--surface-2)"
            stroke="var(--border)"
          />
          <text x={15} y={10} fontSize="12" fill="var(--text-muted)">
            {label("train", "Train")}
          </text>
          <rect x={94} y={0} width={10} height={10} rx={2} fill="var(--block-split)" />
          <text x={109} y={10} fontSize="12" fill="var(--text-muted)">
            {label("validate", "Validate")}
          </text>
          {step === 4 && (
            <text x={282} y={10} fontSize="12" fontWeight={600} fill="var(--state-done)">
              {label("avg", "Mean fold error = 0.41")}
            </text>
          )}
        </g>
      </g>
    );
  },

  kfold: ({ step, p, label }) => {
    const partitionT = step === 0 ? 0 : step === 1 ? easeInOutCubic(p) : 1;
    const activeFold =
      step < 2 ? -1 : step === 2 ? 0 : step === 3 ? Math.min(4, 1 + Math.floor(p * 4)) : -1;
    const binWidth = 92;
    const binGap = 10;
    const totalWidth = 5 * binWidth + 4 * binGap;
    const startX = (600 - totalWidth) / 2;
    const binX = (fold: number) => startX + fold * (binWidth + binGap);
    const errors = KFOLD_ERRORS;
    const meanError = errors.reduce((a, b) => a + b, 0) / errors.length;
    return (
      <g data-validate-scene="kfold">
        {[0, 1, 2, 3, 4].map((fold) => (
          <Bin
            key={fold}
            x={binX(fold) - 2}
            y={42}
            width={binWidth + 4}
            height={62}
            title={label("fold_n", "Fold {{n}}").replace("{{n}}", String(fold + 1))}
            active={fold === activeFold}
            opacity={partitionT}
          />
        ))}
        {Array.from({ length: SAMPLE_COUNT }, (_, idx) => {
          const fold = KFOLD_ASSIGNMENT[idx] ?? 0;
          const members = Array.from({ length: SAMPLE_COUNT }, (_, j) => j).filter(
            (j) => (KFOLD_ASSIGNMENT[j] ?? 0) === fold,
          );
          const slot = Math.max(0, members.indexOf(idx));
          const target = { x: binX(fold) + 5 + slot * 29, y: 66 };
          const raw = { x: stripX(idx), y: 72 };
          const isVal = fold === activeFold;
          return (
            <Tile
              key={idx}
              x={lerp(raw.x, target.x, partitionT)}
              y={lerp(raw.y, target.y, partitionT)}
              label={String(idx + 1)}
              fill={isVal ? "var(--block-split)" : "var(--surface-2)"}
              fillOpacity={isVal ? 0.24 : 1}
              stroke={isVal ? "var(--block-split)" : "var(--node-border)"}
              strokeWidth={isVal ? 1.8 : 1}
            />
          );
        })}
        <ErrorBars
          values={errors}
          revealCount={
            step < 2 ? 0 : step === 2 ? 1 : step === 3 ? Math.min(5, 2 + Math.floor(p * 4)) : 5
          }
          highlightIndex={activeFold}
          meanValue={step === 4 ? meanError : undefined}
          meanAlpha={step === 4 ? easeOutCubic(p) : 0}
        />
      </g>
    );
  },

  repeated_kfold: ({ step, p, label }) => {
    const reveal = step === 0 ? 0 : step === 1 ? 1 : step === 2 ? 2 : step === 3 ? 4 : 4;
    const errorBars = SHUFFLES.map((_, r) => [0.42, 0.38, 0.45, 0.4][r] ?? 0.4);
    const meanError = errorBars.reduce((a, b) => a + b, 0) / errorBars.length;
    return (
      <g data-validate-scene="repeated_kfold">
        {SHUFFLES.map((shuffle, r) => {
          const visible = r < reveal;
          const y = 40 + r * 26;
          const activeFold = r === Math.min(reveal - 1, 3) ? Math.min(4, Math.floor(p * 5)) : -1;
          return (
            <g key={r} opacity={visible ? 1 : 0.15}>
              <text x={54} y={y + 15} fontSize="12" fill="var(--text-muted)">
                {label("repeat_n", "R{{n}}").replace("{{n}}", String(r + 1))}
              </text>
              {shuffle.map((fold, idx) => (
                <rect
                  key={idx}
                  x={84 + idx * 28}
                  y={y}
                  width={22}
                  height={18}
                  rx={3}
                  fill={fold === activeFold ? "var(--block-split)" : "var(--primary)"}
                  fillOpacity={0.25 + fold * 0.11}
                  stroke={fold === activeFold ? "var(--block-split)" : "var(--node-border)"}
                  strokeWidth={fold === activeFold ? 1.5 : 0.75}
                />
              ))}
            </g>
          );
        })}
        <ErrorBars
          values={errorBars}
          xLeft={180}
          xRight={480}
          top={154}
          bottom={192}
          maxValue={0.6}
          revealCount={step >= 4 ? 4 : Math.max(0, reveal - 1)}
          meanValue={step === 4 ? meanError : undefined}
          meanAlpha={step === 4 ? easeOutCubic(p) : 0}
          color="var(--block-split)"
        />
        {step === 4 && (
          <text
            x={540}
            y={30}
            textAnchor="end"
            fontSize="12"
            fontWeight={600}
            fill="var(--state-done)"
          >
            {label("averaged", "Averaged across repeats")}
          </text>
        )}
      </g>
    );
  },

  group_kfold: ({ step, p, label }) => {
    const partitionT = step === 0 ? 0 : step === 1 ? easeInOutCubic(p) : 1;
    const activeFold =
      step < 2 ? -1 : step === 2 ? 0 : step === 3 ? Math.min(4, 1 + Math.floor(p * 4)) : -1;
    const binWidth = 92;
    const binGap = 10;
    const totalWidth = 5 * binWidth + 4 * binGap;
    const startX = (600 - totalWidth) / 2;
    const binX = (fold: number) => startX + fold * (binWidth + binGap);
    const errors = [0.56, 0.52, 0.58, 0.54, 0.55] as const;
    const meanError = errors.reduce((a, b) => a + b, 0) / errors.length;
    return (
      <g data-validate-scene="group_kfold">
        {GROUP_LIST.map((group, fold) => (
          <Bin
            key={group}
            x={binX(fold) - 2}
            y={42}
            width={binWidth + 4}
            height={64}
            title={label("group_x", "Group {{g}}").replace("{{g}}", group)}
            active={fold === activeFold}
            opacity={partitionT}
          />
        ))}
        {Array.from({ length: SAMPLE_COUNT }, (_, idx) => {
          const group = SAMPLE_GROUPS[idx] ?? "A";
          const fold = GROUP_LIST.indexOf(group);
          const members = Array.from({ length: SAMPLE_COUNT }, (_, j) => j).filter(
            (j) => SAMPLE_GROUPS[j] === group,
          );
          const slot = Math.max(0, members.indexOf(idx));
          const target = { x: binX(Math.max(0, fold)) + 6 + slot * 28, y: 62 };
          const raw = { x: stripX(idx), y: 70 };
          const isVal = fold === activeFold;
          const x = lerp(raw.x, target.x, partitionT);
          const y = lerp(raw.y, target.y, partitionT);
          return (
            <g
              key={idx}
              data-sample-tile={String(idx + 1)}
              data-group-tag={group}
              transform={`translate(${x.toFixed(2)}, ${y.toFixed(2)})`}
            >
              <rect
                x={0}
                y={0}
                width={24}
                height={30}
                rx={4}
                fill={isVal ? "var(--block-split)" : "var(--surface-2)"}
                fillOpacity={isVal ? 0.24 : 1}
                stroke={isVal ? "var(--block-split)" : "var(--node-border)"}
                strokeWidth={isVal ? 1.8 : 1}
              />
              <text
                x={12}
                y={12}
                textAnchor="middle"
                fontSize="12"
                fontWeight={500}
                fill="var(--text)"
              >
                {idx + 1}
              </text>
              <text
                x={12}
                y={25}
                textAnchor="middle"
                fontSize="12"
                fontWeight={600}
                fill="var(--primary)"
              >
                {group}
              </text>
            </g>
          );
        })}
        <ErrorBars
          values={errors}
          revealCount={
            step < 2 ? 0 : step === 2 ? 1 : step === 3 ? Math.min(5, 2 + Math.floor(p * 4)) : 5
          }
          highlightIndex={activeFold}
          meanValue={step === 4 ? meanError : undefined}
          meanAlpha={step === 4 ? easeOutCubic(p) : 0}
          color="var(--block-split)"
        />
      </g>
    );
  },

  venetian_blinds: ({ step, p, label }) => {
    const activeFold =
      step < 2 ? -1 : step === 2 ? 0 : step === 3 ? Math.min(4, 1 + Math.floor(p * 4)) : -1;
    const foldColors = [
      "var(--primary)",
      "var(--block-split)",
      "var(--state-warning)",
      "var(--state-done)",
      "var(--block-model)",
    ];
    const reveal = step === 0 ? 0 : 1;
    return (
      <g data-validate-scene="venetian_blinds">
        <text x={74} y={40} fontSize="12" fill="var(--text-muted)">
          {label("order", "Acquisition order →")}
        </text>
        {Array.from({ length: SAMPLE_COUNT }, (_, idx) => {
          const fold = idx % 5;
          const x = stripX(idx);
          const y = 78;
          const isVal = fold === activeFold;
          const color = foldColors[fold] ?? "var(--primary)";
          return (
            <g key={idx} data-venetian-fold={String(fold + 1)}>
              <Tile
                x={x}
                y={isVal ? y - 12 : y}
                label={String(idx + 1)}
                fill={isVal ? color : "var(--surface-2)"}
                fillOpacity={isVal ? 0.22 : 1}
                stroke={isVal ? color : "var(--node-border)"}
                strokeWidth={isVal ? 1.8 : 1}
              />
              {step >= 1 && (
                <g opacity={reveal}>
                  <circle cx={x + 12} cy={50} r={5} fill={color} fillOpacity={0.85} />
                  <text
                    x={x + 12}
                    y={54}
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight={600}
                    fill="var(--surface)"
                  >
                    {fold + 1}
                  </text>
                </g>
              )}
            </g>
          );
        })}
        {step >= 1 &&
          [0, 1, 2, 3, 4].map((fold) => {
            const xs = Array.from({ length: SAMPLE_COUNT }, (_, idx) => idx).filter(
              (idx) => idx % 5 === fold,
            );
            const first = xs[0] ?? 0;
            const last = xs[xs.length - 1] ?? 0;
            return (
              <g key={fold} opacity={step === 4 ? easeOutCubic(p) : fold === activeFold ? 1 : 0.25}>
                <path
                  d={`M${stripX(first) + 12},116 Q${(stripX(first) + stripX(last) + 24) / 2},138 ${stripX(last) + 12},116`}
                  fill="none"
                  stroke={foldColors[fold] ?? "var(--primary)"}
                  strokeWidth={fold === activeFold || step === 4 ? 2 : 1}
                  strokeDasharray={fold === activeFold ? undefined : "4 3"}
                />
              </g>
            );
          })}
        <text x={PLOT_RIGHT_LABEL} y={188} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {step === 4
            ? label("striped", "Five evenly spread validation folds")
            : step >= 2
              ? label("active", "Validation stripes rotate through folds")
              : label("mod", "Fold = sample position mod 5")}
        </text>
      </g>
    );
  },

  contiguous_blocks: ({ step, p, label }) => {
    const activeBlock =
      step < 2 ? -1 : step === 2 ? 0 : step === 3 ? Math.min(4, 1 + Math.floor(p * 4)) : -1;
    const splitT = stepT(step, p, 1);
    const blockX = (block: number) => 58 + block * 100;
    return (
      <g data-validate-scene="contiguous_blocks">
        {[0, 1, 2, 3, 4].map((block) => (
          <g key={block} opacity={splitT}>
            <path
              d={`M${blockX(block)},112 L${blockX(block)},122 L${blockX(block) + 78},122 L${blockX(block) + 78},112`}
              fill="none"
              stroke={block === activeBlock ? "var(--block-split)" : "var(--border)"}
              strokeWidth={block === activeBlock ? 1.75 : 1}
            />
            <text
              x={blockX(block) + 39}
              y={138}
              textAnchor="middle"
              fontSize="12"
              fill={block === activeBlock ? "var(--block-split)" : "var(--text-muted)"}
            >
              {label("block_n", "Block {{n}}").replace("{{n}}", String(block + 1))}
            </text>
          </g>
        ))}
        {Array.from({ length: SAMPLE_COUNT }, (_, idx) => {
          const block = Math.floor(idx / 3);
          const slot = idx % 3;
          const targetX = blockX(block) + slot * 26;
          const rawX = stripX(idx);
          const x = lerp(rawX, targetX, splitT);
          const targetY = 76;
          const rawY = 74 + Math.sin(idx * 0.9) * 2;
          const y = lerp(rawY, targetY, splitT);
          const isVal = block === activeBlock;
          return (
            <Tile
              key={idx}
              x={x}
              y={isVal ? y - 8 : y}
              label={String(idx + 1)}
              fill={isVal ? "var(--block-split)" : "var(--surface-2)"}
              fillOpacity={isVal ? 0.24 : 1}
              stroke={isVal ? "var(--block-split)" : "var(--node-border)"}
              strokeWidth={isVal ? 1.8 : 1}
            />
          );
        })}
        <text x={552} y={188} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {step === 4
            ? label("sequential", "Adjacent samples stay in one block")
            : step >= 2
              ? label("rotate", "Held-out block rotates through the strip")
              : label("blocks", "Five contiguous blocks of three")}
        </text>
      </g>
    );
  },

  loo: ({ step, p, label }) => {
    const activeIdx =
      step < 1
        ? -1
        : step === 1
          ? 0
          : step === 2
            ? Math.min(SAMPLE_COUNT - 1, Math.floor(p * SAMPLE_COUNT))
            : step === 3
              ? Math.min(SAMPLE_COUNT - 1, 5 + Math.floor(p * 10))
              : -1;
    const revealCount =
      step < 2 ? 0 : step === 2 ? 1 : step === 3 ? Math.min(15, 2 + Math.floor(p * 13)) : 15;
    const meanError = LOO_ERRORS.reduce((a, b) => a + b, 0) / LOO_ERRORS.length;
    return (
      <g data-validate-scene="loo">
        {Array.from({ length: SAMPLE_COUNT }, (_, idx) => {
          const isVal = idx === activeIdx;
          return (
            <Tile
              key={idx}
              x={stripX(idx)}
              y={isVal ? 54 : 72}
              label={String(idx + 1)}
              fill={isVal ? "var(--block-split)" : "var(--surface-2)"}
              fillOpacity={isVal ? 0.25 : 1}
              stroke={isVal ? "var(--block-split)" : "var(--node-border)"}
              strokeWidth={isVal ? 1.9 : 1}
            />
          );
        })}
        {activeIdx >= 0 && (
          <g>
            <text
              x={stripX(activeIdx) + 12}
              y={42}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--block-split)"
            >
              {label("held", "held out")}
            </text>
            <text
              x={stripX(activeIdx) + 12}
              y={104}
              textAnchor="middle"
              fontSize="12"
              fill="var(--text-muted)"
            >
              {label("n_minus_one", "n − 1 train")}
            </text>
          </g>
        )}
        <ErrorBars
          values={LOO_ERRORS}
          revealCount={revealCount}
          meanValue={step === 4 ? meanError : undefined}
          meanAlpha={step === 4 ? easeOutCubic(p) : 0}
          color="var(--block-split)"
        />
      </g>
    );
  },

  monte_carlo: ({ step, p, label }) => {
    const rows = step === 0 ? 0 : step === 1 ? 1 : step === 2 ? 2 : 3;
    const reveal = step === 4 ? 1 : 1;
    return (
      <g data-validate-scene="monte_carlo">
        <text x={74} y={34} fontSize="12" fill="var(--text-muted)">
          {label("subsets", "Repeated random train / validation draws")}
        </text>
        {MONTE_CARLO_ROUNDS.map((pattern, r) => (
          <g key={r} opacity={r < rows ? 1 : 0.12}>
            <text x={62} y={58 + r * 28} textAnchor="end" fontSize="12" fill="var(--text-muted)">
              {label("draw_n", "Draw {{n}}").replace("{{n}}", String(r + 1))}
            </text>
            {pattern.map((isVal, idx) => (
              <rect
                key={idx}
                x={76 + idx * 29}
                y={46 + r * 28}
                width={21}
                height={17}
                rx={3}
                fill={isVal === 1 ? "var(--block-split)" : "var(--surface-2)"}
                fillOpacity={isVal === 1 ? 0.75 : 0.95}
                stroke={isVal === 1 ? "var(--block-split)" : "var(--node-border)"}
              />
            ))}
          </g>
        ))}
        <g opacity={step >= 3 ? 1 : 0.25}>
          <text x={544} y={34} textAnchor="end" fontSize="12" fill="var(--text-muted)">
            {label("distribution", "Subsample error distribution")}
          </text>
          {MONTE_CARLO_ERRORS.map((val, idx) => {
            const x = 196 + idx * 34;
            const h = Math.max(3, (val / 0.6) * 68 * (step >= 3 ? reveal : 0.35));
            return (
              <rect
                key={idx}
                x={x}
                y={128 - h + 70}
                width={22}
                height={h}
                rx={2}
                fill={idx === 2 ? "var(--block-split)" : "var(--primary)"}
                fillOpacity={0.65}
              />
            );
          })}
          <line x1={176} y1={198} x2={448} y2={198} stroke="var(--border)" />
          {step === 4 && (
            <g opacity={easeOutCubic(p)}>
              <line
                x1={176}
                y1={166}
                x2={448}
                y2={166}
                stroke="var(--state-done)"
                strokeWidth={1.75}
                strokeDasharray="5 3"
              />
              <text x={456} y={170} fontSize="12" fontWeight={600} fill="var(--state-done)">
                {label("mean", "mean 0.43")}
              </text>
            </g>
          )}
        </g>
      </g>
    );
  },

  nested_cv: ({ step, p, label }) => {
    const partitionT = step === 0 ? 0 : step === 1 ? easeInOutCubic(p) : 1;
    const innerFold = step === 2 ? Math.min(3, Math.floor(p * 4)) : -1;
    const outerT = stepT(step, p, 3);
    const innerX = (fold: number) => 34 + fold * 100;
    return (
      <g data-validate-scene="nested_cv">
        <g opacity={partitionT} data-nested-layer="inner">
          <rect
            x={24}
            y={36}
            width={414}
            height={82}
            rx={6}
            fill="var(--primary)"
            fillOpacity={0.05}
            stroke="var(--primary)"
            strokeWidth={1.25}
            strokeDasharray="4 3"
          />
          <text x={38} y={52} fontSize="12" fontWeight={500} fill="var(--primary)">
            {label("inner", "Inner CV — tune hyperparameters")}
          </text>
          {[0, 1, 2, 3].map((fold) => (
            <Bin
              key={fold}
              x={innerX(fold)}
              y={58}
              width={88}
              height={48}
              title={label("fold_n", "Fold {{n}}").replace("{{n}}", String(fold + 1))}
              active={fold === innerFold}
              tone="primary"
            />
          ))}
        </g>
        <g opacity={partitionT} data-nested-layer="outer">
          <rect
            x={456}
            y={36}
            width={114}
            height={82}
            rx={6}
            fill="var(--block-split)"
            fillOpacity={step >= 3 ? 0.16 : 0.08}
            stroke="var(--block-split)"
            strokeWidth={step >= 3 ? 2 : 1.25}
          />
          <text
            x={513}
            y={52}
            textAnchor="middle"
            fontSize="12"
            fontWeight={500}
            fill="var(--block-split)"
          >
            {label("outer", "Outer test")}
          </text>
        </g>
        {Array.from({ length: SAMPLE_COUNT }, (_, idx) => {
          const isOuter = idx >= 12;
          const fold = Math.floor(idx / 3);
          const local = idx % 3;
          const raw = { x: stripX(idx, 72, 31), y: 140 };
          const target = isOuter
            ? { x: 472 + (idx - 12) * 30, y: 86 }
            : { x: innerX(fold) + 8 + local * 26, y: 82 };
          const isInnerVal = !isOuter && fold === innerFold;
          const isOuterVal = isOuter && step >= 3;
          const isVal = isInnerVal || isOuterVal;
          return (
            <Tile
              key={idx}
              x={lerp(raw.x, target.x, partitionT)}
              y={lerp(raw.y, target.y, partitionT)}
              label={String(idx + 1)}
              fill={
                isVal ? (isOuter ? "var(--block-split)" : "var(--primary)") : "var(--surface-2)"
              }
              fillOpacity={isVal ? 0.24 : 1}
              stroke={
                isVal ? (isOuter ? "var(--block-split)" : "var(--primary)") : "var(--node-border)"
              }
              strokeWidth={isVal ? 1.8 : 1}
            />
          );
        })}
        {step >= 3 && (
          <g opacity={outerT}>
            <text
              x={513}
              y={136}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--block-split)"
            >
              {label("outer_eval", "Outer test scored once")}
            </text>
            <text x={231} y={136} textAnchor="middle" fontSize="12" fill="var(--primary)">
              {label("inner_tuned", "Inner folds tuned the model")}
            </text>
          </g>
        )}
      </g>
    );
  },

  test_set: ({ step, p, label }) => {
    const splitT = stepT(step, p, 1);
    const fitT = stepT(step, p, 2);
    const lockT = stepT(step, p, 3);
    const unlockT = stepT(step, p, 4);
    return (
      <g data-validate-scene="test_set">
        <Bin
          x={70}
          y={38}
          width={230}
          height={96}
          title={label("cal", "Calibration set")}
          active={step >= 1}
          opacity={splitT}
        />
        <Bin
          x={404}
          y={38}
          width={148}
          height={96}
          title={label("test", "Locked test set")}
          active={false}
          opacity={splitT}
          tone="warning"
          dashed
        />
        {step >= 1 && (
          <g opacity={splitT}>
            <Padlock x={468} y={40} open={step >= 4 && unlockT > 0.5} />
          </g>
        )}
        {Array.from({ length: SAMPLE_COUNT }, (_, idx) => {
          const isTest = idx >= 10;
          const raw = { x: stripX(idx), y: 72 };
          const target = isTest
            ? { x: 422 + (idx - 10) * 25, y: 88 }
            : { x: 86 + (idx % 5) * 42, y: 70 + Math.floor(idx / 5) * 32 };
          return (
            <Tile
              key={idx}
              x={lerp(raw.x, target.x, splitT)}
              y={lerp(raw.y, target.y, splitT)}
              label={String(idx + 1)}
              fill={isTest ? "var(--state-warning)" : "var(--surface-2)"}
              fillOpacity={isTest ? 0.18 : 1}
              stroke={isTest ? "var(--state-warning)" : "var(--node-border)"}
              strokeWidth={isTest ? 1.6 : 1}
              dashed={isTest && step < 4}
              opacity={isTest && step === 3 ? 1 - lockT * 0.25 : 1}
            />
          );
        })}
        {step >= 2 && (
          <g opacity={fitT}>
            <rect
              x={302}
              y={68}
              width={88}
              height={32}
              rx={5}
              fill="var(--surface)"
              stroke="var(--primary)"
            />
            <text
              x={346}
              y={89}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--primary)"
            >
              {label("train", "train only")}
            </text>
          </g>
        )}
        {step === 3 && (
          <text x={478} y={156} textAnchor="middle" fontSize="12" fill="var(--state-warning)">
            {label("untouched", "Untouched lock")}
          </text>
        )}
        {step === 4 && (
          <g opacity={unlockT}>
            <rect
              x={404}
              y={156}
              width={148}
              height={26}
              rx={4}
              fill="var(--state-done)"
              fillOpacity={0.14}
              stroke="var(--state-done)"
            />
            <text
              x={478}
              y={174}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("sep", "Final SEP 0.36")}
            </text>
          </g>
        )}
      </g>
    );
  },

  permutation: ({ step, p, label }) => {
    const shuffleT = stepT(step, p, 1);
    const histT = stepT(step, p, 2);
    const realT = stepT(step, p, 3);
    const tailT = stepT(step, p, 4);
    const x0 = 74;
    const x1 = 540;
    const yTop = 44;
    const yBottom = 176;
    const shuffled = [13, 2, 9, 0, 11, 5, 14, 7, 3, 12, 6, 1, 10, 4, 8];
    return (
      <g data-validate-scene="permutation">
        {step <= 1 && (
          <g opacity={1 - histT}>
            <line x1={x0} y1={yBottom} x2={x1} y2={yBottom} stroke="var(--border)" />
            <line x1={x0} y1={yTop} x2={x0} y2={yBottom} stroke="var(--border)" />
            {Array.from({ length: SAMPLE_COUNT }, (_, idx) => {
              const origY = 0.2 + idx * 0.045;
              const shufIdx = shuffled[idx] ?? idx;
              const shufY = 0.2 + shufIdx * 0.045;
              const yVal = lerp(origY, shufY, shuffleT);
              const cx = 120 + idx * 28;
              return (
                <g key={idx}>
                  <circle
                    cx={cx}
                    cy={yBottom - yVal * (yBottom - yTop)}
                    r={5}
                    fill={step === 0 ? "var(--primary)" : "var(--block-split)"}
                    fillOpacity={0.75}
                  />
                  {step === 1 && shuffleT > 0.1 && (
                    <line
                      x1={cx}
                      y1={yBottom - origY * (yBottom - yTop)}
                      x2={cx}
                      y2={yBottom - yVal * (yBottom - yTop)}
                      stroke="var(--state-warning)"
                      strokeWidth={1}
                      strokeDasharray="2 2"
                      opacity={0.5}
                    />
                  )}
                </g>
              );
            })}
            <text x={x1} y={yTop + 14} textAnchor="end" fontSize="12" fill="var(--text-muted)">
              {step === 0
                ? label("aligned", "Aligned X and Y")
                : label("shuffled", "Shuffled Y labels")}
            </text>
          </g>
        )}
        {step >= 2 && (
          <g opacity={histT}>
            <line x1={x0} y1={yBottom} x2={x1} y2={yBottom} stroke="var(--border)" />
            <line x1={x0} y1={yTop} x2={x0} y2={yBottom} stroke="var(--border)" />
            {PERMUTATION_SCORES.map((score, idx) => {
              const h = Math.max(3, ((score + 0.05) / 0.42) * (yBottom - yTop) * histT);
              const x = 84 + idx * 26;
              return (
                <rect
                  key={idx}
                  x={x}
                  y={yBottom - h}
                  width={18}
                  height={h}
                  rx={2}
                  fill="var(--block-split)"
                  fillOpacity={0.55}
                />
              );
            })}
            <path
              d={`M92,${yBottom - 8} Q230,${yTop + 6} 368,${yBottom - 10}`}
              fill="none"
              stroke="var(--text-muted)"
              strokeWidth={1.5}
              strokeDasharray="5 3"
            />
            {step >= 3 && (
              <g opacity={realT}>
                <line
                  x1={482}
                  y1={yTop}
                  x2={482}
                  y2={yBottom}
                  stroke="var(--primary)"
                  strokeWidth={2.5}
                />
                <text
                  x={482}
                  y={yTop - 6}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight={600}
                  fill="var(--primary)"
                >
                  {label("real", "real score")}
                </text>
              </g>
            )}
            {step === 4 && (
              <g opacity={easeOutCubic(tailT)}>
                <rect
                  x={452}
                  y={yTop}
                  width={88}
                  height={yBottom - yTop}
                  fill="var(--state-warning)"
                  fillOpacity={0.12}
                />
                <text
                  x={496}
                  y={yBottom - 8}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight={600}
                  fill="var(--state-warning)"
                >
                  {label("pvalue", "tail p-value")}
                </text>
              </g>
            )}
            <text x={x0} y={yBottom + 18} fontSize="12" fill="var(--text-muted)">
              {label("null", "Null distribution of permuted scores")}
            </text>
          </g>
        )}
      </g>
    );
  },

  grid_search: ({ step, p, label }) => {
    const cols = 5;
    const rows = 4;
    const cellW = 68;
    const cellH = 30;
    const x0 = 128;
    const y0 = 52;
    const cells = step === 0 ? 0 : step === 1 ? Math.floor(p * cols * rows) : cols * rows;
    const scanCol = step === 2 ? Math.min(cols - 1, Math.floor(p * cols)) : -1;
    const minRow = 2;
    const minCol = 2;
    const minError = GRID_ERRORS[minRow]?.[minCol] ?? 0.29;
    return (
      <g data-validate-scene="grid_search">
        <text
          x={x0 + (cols * cellW) / 2}
          y={40}
          textAnchor="middle"
          fontSize="12"
          fill="var(--text-muted)"
        >
          {label("axis_x", "Hyperparameter A")}
        </text>
        <text
          x={102}
          y={y0 + (rows * cellH) / 2}
          textAnchor="middle"
          fontSize="12"
          fill="var(--text-muted)"
          transform={`rotate(-90 102 ${y0 + (rows * cellH) / 2})`}
        >
          {label("axis_y", "Hyperparameter B")}
        </text>
        {GRID_ERRORS.map((row, r) =>
          row.map((err, c) => {
            const idx = r * cols + c;
            if (idx >= cells) return null;
            const norm = (err - 0.25) / 0.4;
            const isMin = r === minRow && c === minCol && step >= 3;
            const isScan = c === scanCol && step === 2;
            return (
              <g key={`${r}-${c}`}>
                <rect
                  x={x0 + c * cellW}
                  y={y0 + r * cellH}
                  width={cellW - 4}
                  height={cellH - 4}
                  rx={3}
                  fill={isMin ? "var(--state-done)" : "var(--block-split)"}
                  fillOpacity={isMin ? 0.85 : Math.max(0.12, 0.85 - norm * 0.7)}
                  stroke={isScan ? "var(--primary)" : isMin ? "var(--state-done)" : "var(--border)"}
                  strokeWidth={isScan || isMin ? 2 : 0.75}
                />
                {(step >= 3 || isScan) && (
                  <text
                    x={x0 + c * cellW + (cellW - 4) / 2}
                    y={y0 + r * cellH + 17}
                    textAnchor="middle"
                    fontSize="12"
                    fill={isMin ? "var(--surface)" : "var(--text)"}
                    fontWeight={isMin ? 600 : 400}
                  >
                    {err.toFixed(2)}
                  </text>
                )}
              </g>
            );
          }),
        )}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <line
              x1={x0 + minCol * cellW - 4}
              y1={y0 + minRow * cellH - 6}
              x2={x0 + minCol * cellW - 4}
              y2={y0 + (rows + 1) * cellH}
              stroke="var(--state-done)"
              strokeDasharray="3 2"
              opacity={0.65}
            />
            <line
              x1={x0 - 4}
              y1={y0 + minRow * cellH - 4}
              x2={x0 + cols * cellW}
              y2={y0 + minRow * cellH - 4}
              stroke="var(--state-done)"
              strokeDasharray="3 2"
              opacity={0.65}
            />
            <text
              x={x0 + cols * cellW}
              y={y0 + rows * cellH + 22}
              textAnchor="end"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("best", "Minimum error {{e}}").replace("{{e}}", minError.toFixed(2))}
            </text>
          </g>
        )}
      </g>
    );
  },

  compare: ({ step, p, label }) => {
    const x0 = 100;
    const x1 = 540;
    const yTop = 46;
    const yBottom = 168;
    const maxError = 0.78;
    const slot = (x1 - x0) / COMPARE_MODELS.length;
    const bestId = "pls";
    const barT = stepT(step, p, 1);
    const ciT = stepT(step, p, 2);
    return (
      <g data-validate-scene="compare">
        <line x1={x0} y1={yBottom} x2={x1} y2={yBottom} stroke="var(--border)" />
        <line x1={x0} y1={yTop} x2={x0} y2={yBottom} stroke="var(--border)" />
        <text x={x0 - 10} y={yTop + 6} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {/* i18n-ignore */}
          RMSE
        </text>
        {COMPARE_MODELS.map((model, idx) => {
          const cx = x0 + idx * slot + slot / 2;
          const barW = 46;
          const h = ((model.error * barT) / maxError) * (yBottom - yTop);
          const isBest = step >= 3 && model.id === bestId;
          const top = yBottom - h;
          return (
            <g key={model.id} opacity={step >= 1 ? 1 : 0.3}>
              <rect
                x={cx - barW / 2}
                y={top}
                width={barW}
                height={h}
                rx={3}
                fill={isBest ? "var(--state-done)" : "var(--primary)"}
                fillOpacity={isBest ? 0.9 : 0.55}
                stroke={isBest ? "var(--state-done)" : "var(--border)"}
                strokeWidth={isBest ? 2 : 1}
              />
              <text
                x={cx}
                y={top - 6}
                textAnchor="middle"
                fontSize="12"
                fill="var(--text)"
                fontWeight={isBest ? 600 : 400}
              >
                {model.error.toFixed(2)}
              </text>
              <text
                x={cx}
                y={yBottom + 18}
                textAnchor="middle"
                fontSize="12"
                fill={isBest ? "var(--state-done)" : "var(--text-muted)"}
              >
                {label(model.id, model.id.toUpperCase())}
              </text>
              {step >= 2 && (
                <g opacity={ciT}>
                  <line
                    x1={cx}
                    y1={top - ((model.error - model.spread) / maxError) * (yBottom - yTop)}
                    x2={cx}
                    y2={top + ((model.spread * 0.6) / maxError) * (yBottom - yTop)}
                    stroke="var(--text)"
                    strokeWidth={1.25}
                  />
                  <line
                    x1={cx - 6}
                    y1={top - ((model.error - model.spread) / maxError) * (yBottom - yTop)}
                    x2={cx + 6}
                    y2={top - ((model.error - model.spread) / maxError) * (yBottom - yTop)}
                    stroke="var(--text)"
                    strokeWidth={1.25}
                  />
                </g>
              )}
              {isBest && (
                <g opacity={easeOutCubic(p)}>
                  <path d={`M${cx - 7},${top - 26} l7,-7 l7,7 l-7,-3 z`} fill="var(--state-done)" />
                  <text
                    x={cx}
                    y={top - 38}
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight={600}
                    fill="var(--state-done)"
                  >
                    {label("best", "best")}
                  </text>
                </g>
              )}
            </g>
          );
        })}
        {step === 4 && (
          <text
            x={x1}
            y={30}
            textAnchor="end"
            fontSize="12"
            fontWeight={600}
            fill="var(--state-done)"
          >
            {label("selected", "Selected: PLS (lowest error)")}
          </text>
        )}
      </g>
    );
  },

  iso12099: ({ step, p, label }) => {
    const rows = [
      {
        id: "bias",
        name: label("bias", "Bias"),
        min: -0.12,
        max: 0.12,
        value: 0.04,
        limitMin: -0.1,
        limitMax: 0.1,
      },
      {
        id: "sep",
        name: label("sep", "SEP"),
        min: 0,
        max: 0.7,
        value: 0.28,
        limitMin: 0,
        limitMax: 0.5,
      },
      {
        id: "slope",
        name: label("slope", "Slope"),
        min: 0.85,
        max: 1.15,
        value: 0.97,
        limitMin: 0.9,
        limitMax: 1.1,
      },
    ];
    const trackLeft = 160;
    const trackRight = 500;
    const reveal = step === 0 ? 0 : step === 1 ? 0.5 : 1;
    const markerT = stepT(step, p, 2);
    return (
      <g data-validate-scene="iso12099">
        <text x={trackLeft} y={30} fontSize="12" fill="var(--text-muted)">
          {label("caption", "ISO 12099 tolerance checks")}
        </text>
        {rows.map((row, idx) => {
          const y = 64 + idx * 48;
          const span = row.max - row.min;
          const xOf = (v: number) => trackLeft + ((v - row.min) / span) * (trackRight - trackLeft);
          const limitL = xOf(row.limitMin);
          const limitR = xOf(row.limitMax);
          const markerX = lerp(xOf((row.min + row.max) / 2), xOf(row.value), markerT);
          const within = row.value >= row.limitMin && row.value <= row.limitMax;
          return (
            <g key={row.id} opacity={reveal}>
              <text x={136} y={y + 4} textAnchor="end" fontSize="12" fill="var(--text)">
                {row.name}
              </text>
              <rect
                x={trackLeft}
                y={y - 10}
                width={trackRight - trackLeft}
                height={20}
                rx={4}
                fill="var(--surface-2)"
                stroke="var(--border)"
              />
              <rect
                x={limitL}
                y={y - 10}
                width={Math.max(2, limitR - limitL)}
                height={20}
                rx={4}
                fill="var(--state-done)"
                fillOpacity={0.16}
                stroke="var(--state-done)"
                strokeDasharray="4 3"
              />
              <line
                x1={limitL}
                y1={y - 14}
                x2={limitL}
                y2={y + 14}
                stroke="var(--state-done)"
                strokeWidth={1.25}
              />
              <line
                x1={limitR}
                y1={y - 14}
                x2={limitR}
                y2={y + 14}
                stroke="var(--state-done)"
                strokeWidth={1.25}
              />
              <circle
                cx={markerX}
                cy={y}
                r={6}
                fill={within ? "var(--primary)" : "var(--state-error)"}
                stroke="var(--surface)"
                strokeWidth={2}
              />
              <text
                x={trackRight + 12}
                y={y + 4}
                fontSize="12"
                fontWeight={600}
                fill={within ? "var(--state-done)" : "var(--state-error)"}
                opacity={step >= 3 ? 1 : 0}
              >
                {within ? "✓" : "×"}
              </text>
              {step >= 3 && (
                <text x={limitR} y={y - 16} textAnchor="end" fontSize="12" fill="var(--text-muted)">
                  {row.limitMin.toFixed(2)} … {row.limitMax.toFixed(2)}
                </text>
              )}
            </g>
          );
        })}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <rect
              x={340}
              y={188}
              width={220}
              height={24}
              rx={4}
              fill="var(--state-done)"
              fillOpacity={0.14}
              stroke="var(--state-done)"
            />
            <text
              x={450}
              y={204}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("pass", "All metrics within tolerance")}
            </text>
          </g>
        )}
      </g>
    );
  },
};

const PLOT_RIGHT_LABEL = 552;

export interface KFoldAnimationProps {
  initialMode?: CvMethod;
  className?: string;
}

export function KFoldAnimation({ initialMode = "kfold", className }: KFoldAnimationProps) {
  const { t } = useTranslation("learn");
  const method = initialMode;
  const clock = useAnimationClock({ stepCount: STEP_COUNT, stepDurationMs: 1600 });
  const { step, stepProgress } = clock;
  const title = t(`animations.${method}.title`, { defaultValue: TITLES[method] });
  const caption = t(`animations.${method}.step${step + 1}`, {
    defaultValue: CAPTIONS[method][step] ?? "",
  });
  const label = (key: string, defaultValue: string) =>
    String(t(`animations.${method}.${key}`, { defaultValue }));
  const Scene = scenes[method];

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
        data-cv-method={method}
        viewBox="0 0 600 220"
        className="block h-auto w-full"
        style={{ fontFamily: "var(--font-ui)" }}
      >
        {Scene({ step, p: stepProgress, label })}
      </svg>
    </AnimationStage>
  );
}
