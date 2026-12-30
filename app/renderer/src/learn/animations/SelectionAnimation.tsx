// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/SelectionAnimation.tsx — calm pure SVG wavelength-selection
// diagrams: one dedicated 5-step visual for every Select block.
import { useTranslation } from "react-i18next";

import { AnimationStage } from "./AnimationStage";
import {
  type AnimationScene,
  type SelectionMode,
  curvePath,
  easeInOutCubic,
  easeOutCubic,
  gaussian,
  lerp,
  stepT,
} from "./types";
import { useAnimationClock } from "./useAnimationClock";

const STEP_COUNT = 5;
const PLOT_LEFT = 54;
const PLOT_RIGHT = 566;
const PLOT_TOP = 30;
const PLOT_BOTTOM = 150;
const PLOT_W = PLOT_RIGHT - PLOT_LEFT;
const PLOT_H = PLOT_BOTTOM - PLOT_TOP;

const NUM_CHANNELS = 40;
const NUM_INTERVALS = 8;

const TITLES: Record<SelectionMode, string> = {
  ipls: "Interval PLS (iPLS)",
  cars: "CARS variable elimination",
  vip: "Variable importance in projection (VIP)",
  selectivity_ratio: "Selectivity ratio",
  spa: "Successive projections algorithm (SPA)",
  jackknife: "Jackknife coefficient intervals",
};

const CAPTIONS: Record<SelectionMode, readonly string[]> = {
  ipls: [
    "Divide the spectrum into 8 equal wavelength intervals.",
    "Fit a local PLS model on Interval 1 and record its validation error.",
    "Slide across the first half; informative peaks drop RMSECV sharply.",
    "Finish scanning the remaining intervals across the full axis.",
    "Keep the lowest-error intervals and discard noisy uninformative bands.",
  ],
  cars: [
    "Begin with all 40 wavelengths carrying regression weights.",
    "Exponential decay trims weak wavelengths; 26 channels remain.",
    "Adaptive reweighting concentrates selection around strong peaks (15 left).",
    "Further elimination sharpens down to 9 competing variables.",
    "The surviving 8 wavelengths capture the key chemical bands.",
  ],
  vip: [
    "Fit the PLS model and collect each wavelength’s weighted loading.",
    "Accumulate the squared contributions into a VIP score per channel.",
    "Draw the conventional VIP = 1 significance threshold.",
    "Bars above the threshold carry above-average projection importance.",
    "Keep the VIP > 1 channels for a compact, interpretable model.",
  ],
  selectivity_ratio: [
    "Start from the measured spectrum and the reference response.",
    "Project the response onto each wavelength: explained variance rises at real peaks.",
    "Measure the variance left unexplained by the target component.",
    "Take the ratio of explained to residual variance at every channel.",
    "Select the sharp selectivity peaks that stand above the rest.",
  ],
  spa: [
    "List every candidate wavelength along the measured spectrum.",
    "Choose the first wavelength with the strongest response.",
    "Project all remaining candidates orthogonal to the chosen vector.",
    "Pick the wavelength with the largest residual projection length.",
    "Repeat until the selected set spans distinct, non-redundant bands.",
  ],
  jackknife: [
    "Fit the full calibration model and read each regression coefficient.",
    "Refit the model once per validation fold to sample coefficient variability.",
    "Draw the jackknife confidence interval around every coefficient.",
    "Intervals that cross zero are not statistically distinguishable from noise.",
    "Eliminate those channels and keep only stable non-zero coefficients.",
  ],
};

const CHANNEL_SIGNAL = Array.from({ length: NUM_CHANNELS }, (_, i) => {
  const u = i / (NUM_CHANNELS - 1);
  return (
    0.16 + gaussian(u, 0.28, 0.055, 0.72) + gaussian(u, 0.72, 0.06, 0.6) + 0.03 * Math.sin(i * 2.1)
  );
});

const CHANNEL_IMPORTANCE = Array.from({ length: NUM_CHANNELS }, (_, i) => {
  const u = i / (NUM_CHANNELS - 1);
  const inform = gaussian(u, 0.28, 0.05, 0.95) + gaussian(u, 0.72, 0.055, 0.85);
  const ripple = 0.08 * Math.abs(Math.sin(i * 1.7 + 0.4));
  return Math.min(1, inform + ripple);
});

const INTERVAL_RMSECV = [0.68, 0.56, 0.31, 0.64, 0.66, 0.34, 0.61, 0.7] as const;
const BEST_INTERVALS = new Set([2, 5]);
const CARS_RANK = CHANNEL_IMPORTANCE.map((score, idx) => ({ score, idx }))
  .sort((a, b) => b.score - a.score)
  .map((item) => item.idx);
const CARS_KEEP_COUNTS = [40, 26, 15, 9, 8] as const;

const VIP_SCORES = [
  0.42, 0.55, 0.61, 0.88, 1.32, 1.86, 2.14, 1.75, 1.18, 0.92, 0.64, 0.58, 0.79, 1.44, 1.92, 1.63,
  1.12, 0.71, 0.51, 0.45,
] as const;

const SPA_CANDIDATES = [
  { u: 0.1, y: 0.24 },
  { u: 0.15, y: 0.34 },
  { u: 0.22, y: 0.62 },
  { u: 0.27, y: 0.84 },
  { u: 0.33, y: 0.66 },
  { u: 0.4, y: 0.3 },
  { u: 0.46, y: 0.28 },
  { u: 0.53, y: 0.44 },
  { u: 0.61, y: 0.56 },
  { u: 0.68, y: 0.42 },
  { u: 0.74, y: 0.72 },
  { u: 0.81, y: 0.88 },
  { u: 0.88, y: 0.48 },
  { u: 0.93, y: 0.36 },
] as const;
const SPA_SELECTED = [3, 11, 6] as const;

const JACK_COEFS = [0.86, 0.72, 0.38, 0.64, 0.55, 0.22, 0.78, 0.18] as const;
const JACK_CI = [0.2, 0.16, 0.44, 0.18, 0.22, 0.34, 0.15, 0.3] as const;

function curve(values: readonly number[], yMin: number, yMax: number): string {
  return curvePath(values, PLOT_LEFT, PLOT_RIGHT, PLOT_TOP, PLOT_BOTTOM, yMin, yMax);
}

const scenes: Record<SelectionMode, AnimationScene> = {
  ipls: ({ step, p, label }) => {
    const activeInterval =
      step === 0
        ? -1
        : step === 1
          ? 0
          : step === 2
            ? Math.min(3, 1 + Math.floor(p * 3))
            : step === 3
              ? Math.min(NUM_INTERVALS - 1, 4 + Math.floor(p * 4))
              : -1;
    const revealed = step === 0 ? 0 : step === 4 ? NUM_INTERVALS : activeInterval + 1;
    const intervalWidth = PLOT_W / NUM_INTERVALS;
    const spectrum = curve(CHANNEL_SIGNAL, 0, 1.05);
    const barTop = 166;
    const barBottom = 198;
    const barH = barBottom - barTop;
    return (
      <g data-selection-scene="ipls">
        {Array.from({ length: NUM_INTERVALS }, (_, idx) => {
          const x = PLOT_LEFT + idx * intervalWidth;
          const isActive = idx === activeInterval;
          const isWinner = step === 4 && BEST_INTERVALS.has(idx);
          const dimmed = step === 4 && !BEST_INTERVALS.has(idx);
          return (
            <g key={idx} data-ipls-interval={String(idx + 1)}>
              <rect
                x={x + 1}
                y={PLOT_TOP}
                width={intervalWidth - 2}
                height={PLOT_H}
                fill={isActive || isWinner ? "var(--block-select)" : "var(--surface-2)"}
                fillOpacity={isActive ? 0.22 : isWinner ? 0.2 : dimmed ? 0.12 : 0.35}
                stroke={isActive || isWinner ? "var(--block-select)" : "var(--border)"}
                strokeWidth={isActive || isWinner ? 1.75 : 1}
              />
              {isWinner && (
                <circle
                  cx={x + intervalWidth / 2}
                  cy={PLOT_TOP + 10}
                  r={3.5}
                  fill="var(--block-select)"
                  opacity={easeOutCubic(p)}
                />
              )}
            </g>
          );
        })}
        <path
          d={spectrum}
          fill="none"
          stroke="var(--text)"
          strokeWidth={1.85}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <line
          x1={PLOT_LEFT}
          y1={PLOT_BOTTOM}
          x2={PLOT_RIGHT}
          y2={PLOT_BOTTOM}
          stroke="var(--border)"
        />
        <text
          x={PLOT_LEFT - 8}
          y={barTop + barH / 2 + 3}
          textAnchor="end"
          fontSize="12"
          fill="var(--text-muted)"
        >
          RMSECV
        </text>
        <line x1={PLOT_LEFT} y1={barBottom} x2={PLOT_RIGHT} y2={barBottom} stroke="var(--border)" />
        {INTERVAL_RMSECV.map((val, idx) => {
          const cx = PLOT_LEFT + idx * intervalWidth + intervalWidth / 2;
          const shown = idx < revealed;
          const h = shown ? (val / 0.8) * barH : 2;
          const isBest = step === 4 && BEST_INTERVALS.has(idx);
          return (
            <g key={idx} opacity={shown ? 1 : 0.25}>
              <rect
                x={cx - 14}
                y={barBottom - h}
                width={28}
                height={h}
                rx={2}
                fill={isBest ? "var(--block-select)" : "var(--primary)"}
                fillOpacity={isBest ? 0.9 : 0.55}
              />
              {shown && (
                <text
                  x={cx}
                  y={barBottom - h - 4}
                  textAnchor="middle"
                  fontSize="12"
                  fill="var(--text)"
                >
                  {val.toFixed(2)}
                </text>
              )}
            </g>
          );
        })}
        <text
          x={PLOT_RIGHT}
          y={20}
          textAnchor="end"
          fontSize="12"
          fontWeight={600}
          fill="var(--block-select)"
        >
          {step === 4
            ? label("selected", "2 / 8 intervals selected")
            : label("count", "8 equal intervals")}
        </text>
      </g>
    );
  },

  cars: ({ step, p, label }) => {
    const keepCount = CARS_KEEP_COUNTS[step] ?? 8;
    const kept = new Set(CARS_RANK.slice(0, keepCount));
    const bandW = PLOT_W / NUM_CHANNELS;
    const barTop = 166;
    const barBottom = 198;
    const barH = barBottom - barTop;
    return (
      <g data-selection-scene="cars">
        {CHANNEL_IMPORTANCE.map((score, idx) => {
          const x = PLOT_LEFT + idx * bandW;
          const isKept = kept.has(idx);
          const barHpx = Math.max(8, score * (PLOT_H - 18));
          return (
            <rect
              key={idx}
              data-cars-band={String(idx + 1)}
              data-kept={isKept ? "true" : "false"}
              x={x + 1}
              y={isKept ? PLOT_BOTTOM - barHpx : PLOT_BOTTOM - 8}
              width={Math.max(2, bandW - 2.5)}
              height={isKept ? barHpx : 8}
              rx={1.5}
              fill={isKept ? "var(--block-select)" : "var(--text-muted)"}
              fillOpacity={isKept ? (step === 4 ? 0.72 : 0.45) : 0.14}
            />
          );
        })}
        <path
          d={curve(CHANNEL_SIGNAL, 0, 1.05)}
          fill="none"
          stroke="var(--text)"
          strokeWidth={1.85}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <line
          x1={PLOT_LEFT}
          y1={PLOT_BOTTOM}
          x2={PLOT_RIGHT}
          y2={PLOT_BOTTOM}
          stroke="var(--border)"
        />
        <text
          x={PLOT_LEFT - 8}
          y={barTop + barH / 2 + 3}
          textAnchor="end"
          fontSize="12"
          fill="var(--text-muted)"
        >
          EDF
        </text>
        <line x1={PLOT_LEFT} y1={barBottom} x2={PLOT_RIGHT} y2={barBottom} stroke="var(--border)" />
        {CARS_KEEP_COUNTS.map((count, idx) => {
          const x = PLOT_LEFT + (idx / (CARS_KEEP_COUNTS.length - 1)) * (PLOT_W - 24) + 12;
          const active = idx <= step;
          const h = (count / NUM_CHANNELS) * barH;
          return (
            <g key={idx} opacity={active ? 1 : 0.25}>
              <rect
                x={x - 16}
                y={barBottom - h}
                width={32}
                height={h}
                rx={2}
                fill={idx === step ? "var(--block-select)" : "var(--primary)"}
                fillOpacity={idx === step ? 0.9 : 0.55}
              />
              <text
                x={x}
                y={barBottom - h - 4}
                textAnchor="middle"
                fontSize="12"
                fill="var(--text)"
              >
                {count}
              </text>
            </g>
          );
        })}
        <text
          x={PLOT_RIGHT}
          y={20}
          textAnchor="end"
          fontSize="12"
          fontWeight={600}
          fill="var(--block-select)"
        >
          {label("retained", "{{count}} / 40 retained").replace("{{count}}", String(keepCount))}
        </text>
        <text
          x={(PLOT_LEFT + PLOT_RIGHT) / 2}
          y={212}
          textAnchor="middle"
          fontSize="12"
          fill="var(--text-muted)"
        >
          {label("x_axis", "Wavenumber (cm⁻¹, reversed)")}
        </text>
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <circle
              cx={PLOT_LEFT + PLOT_W * 0.28}
              cy={PLOT_TOP + 10}
              r={3}
              fill="var(--state-done)"
            />
            <circle
              cx={PLOT_LEFT + PLOT_W * 0.72}
              cy={PLOT_TOP + 10}
              r={3}
              fill="var(--state-done)"
            />
          </g>
        )}
      </g>
    );
  },

  vip: ({ step, p, label }) => {
    const yMax = 2.3;
    const yOf = (v: number) => PLOT_BOTTOM - (v / yMax) * PLOT_H;
    const thresholdY = yOf(1);
    const reveal =
      step === 0
        ? lerp(0, 0.35, easeOutCubic(p))
        : step === 1
          ? lerp(0.35, 0.82, easeInOutCubic(p))
          : 1;
    const barW = PLOT_W / VIP_SCORES.length;
    const showThreshold = step >= 2;
    const highlight = step >= 3;
    return (
      <g data-selection-scene="vip">
        <line
          x1={PLOT_LEFT}
          y1={PLOT_BOTTOM}
          x2={PLOT_RIGHT}
          y2={PLOT_BOTTOM}
          stroke="var(--border)"
        />
        <line x1={PLOT_LEFT} y1={PLOT_TOP} x2={PLOT_LEFT} y2={PLOT_BOTTOM} stroke="var(--border)" />
        {showThreshold && (
          <g opacity={step === 2 ? easeOutCubic(p) : 1}>
            <line
              x1={PLOT_LEFT}
              y1={thresholdY}
              x2={PLOT_RIGHT}
              y2={thresholdY}
              stroke="var(--state-warning)"
              strokeWidth={1.75}
              strokeDasharray="6 4"
            />
            <text
              x={PLOT_RIGHT}
              y={thresholdY - 5}
              textAnchor="end"
              fontSize="12"
              fill="var(--state-warning)"
              fontWeight={600}
            >
              {label("threshold", "VIP = 1")}
            </text>
          </g>
        )}
        {VIP_SCORES.map((score, idx) => {
          const h = Math.max(2, (score / yMax) * PLOT_H * reveal);
          const x = PLOT_LEFT + idx * barW + 3;
          const strong = score >= 1;
          const highlighted = highlight && strong;
          const dimmed = highlight && !strong;
          return (
            <g key={idx} opacity={dimmed ? 0.35 : 1}>
              <rect
                x={x}
                y={PLOT_BOTTOM - h}
                width={Math.max(4, barW - 6)}
                height={h}
                rx={2}
                fill={
                  highlighted
                    ? "var(--block-select)"
                    : strong
                      ? "var(--primary)"
                      : "var(--surface-2)"
                }
                fillOpacity={highlighted ? 0.9 : strong ? 0.55 : 0.9}
                stroke={highlighted ? "var(--block-select)" : "var(--border)"}
                strokeWidth={highlighted ? 1.5 : 1}
              />
            </g>
          );
        })}
        <text
          x={PLOT_LEFT - 8}
          y={PLOT_TOP + 10}
          textAnchor="end"
          fontSize="12"
          fill="var(--text-muted)"
        >
          {/* i18n-ignore */}
          VIP
        </text>
        <text
          x={PLOT_RIGHT}
          y={20}
          textAnchor="end"
          fontSize="12"
          fontWeight={600}
          fill="var(--block-select)"
        >
          {step === 4
            ? label("selected_count", "8 channels above threshold")
            : label("accumulating", "Accumulating weighted loadings")}
        </text>
      </g>
    );
  },

  selectivity_ratio: ({ step, p, label }) => {
    const count = 56;
    const us = Array.from({ length: count }, (_, i) => i / (count - 1));
    const signal = us.map(
      (u) => 0.22 + gaussian(u, 0.28, 0.055, 0.66) + gaussian(u, 0.72, 0.06, 0.55),
    );
    const explained = us.map(
      (u) => gaussian(u, 0.28, 0.07, 0.95) + gaussian(u, 0.72, 0.075, 0.86) + 0.05,
    );
    const residual = us.map(
      (u) =>
        0.35 -
        0.24 * Math.exp(-Math.pow((u - 0.28) / 0.07, 2)) -
        0.2 * Math.exp(-Math.pow((u - 0.72) / 0.08, 2)) +
        0.04 * Math.sin(u * 23),
    );
    const ratio = us.map((_, i) => (explained[i] ?? 0.05) / Math.max(0.08, residual[i] ?? 0.35));
    const explainedT = stepT(step, p, 1);
    const residualT = stepT(step, p, 2);
    const ratioT = stepT(step, p, 3);
    const peaks = [
      { u: 0.28, y: ratio[Math.round(0.28 * (count - 1))] ?? 0 },
      { u: 0.72, y: ratio[Math.round(0.72 * (count - 1))] ?? 0 },
    ];
    return (
      <g data-selection-scene="selectivity_ratio">
        <line
          x1={PLOT_LEFT}
          y1={PLOT_BOTTOM}
          x2={PLOT_RIGHT}
          y2={PLOT_BOTTOM}
          stroke="var(--border)"
        />
        <line x1={PLOT_LEFT} y1={PLOT_TOP} x2={PLOT_LEFT} y2={PLOT_BOTTOM} stroke="var(--border)" />
        <path
          d={curve(signal, 0, 1.1)}
          fill="none"
          stroke="var(--text)"
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
        {step >= 1 && (
          <path
            d={curve(explained.slice(0, Math.max(2, Math.round(explainedT * count))), 0, 1.1)}
            fill="none"
            stroke="var(--state-done)"
            strokeWidth={2}
            strokeLinejoin="round"
          />
        )}
        {step >= 2 && (
          <path
            d={curve(residual.slice(0, Math.max(2, Math.round(residualT * count))), 0, 1.1)}
            fill="none"
            stroke="var(--state-warning)"
            strokeWidth={1.8}
            strokeDasharray="5 3"
            strokeLinejoin="round"
          />
        )}
        {step >= 3 && (
          <path
            d={curve(ratio.slice(0, Math.max(2, Math.round(ratioT * count))), 0, 4.2)}
            fill="none"
            stroke="var(--block-select)"
            strokeWidth={2.3}
            strokeLinejoin="round"
          />
        )}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            {peaks.map((peak) => {
              const cx = PLOT_LEFT + peak.u * PLOT_W;
              const cy = PLOT_BOTTOM - (peak.y / 4.2) * PLOT_H;
              return (
                <g key={peak.u}>
                  <circle
                    cx={cx}
                    cy={cy}
                    r={5.5}
                    fill="none"
                    stroke="var(--block-select)"
                    strokeWidth={1.75}
                  />
                  <line
                    x1={cx}
                    y1={cy}
                    x2={cx}
                    y2={PLOT_BOTTOM}
                    stroke="var(--block-select)"
                    strokeDasharray="2 2"
                  />
                </g>
              );
            })}
            <text
              x={PLOT_RIGHT}
              y={20}
              textAnchor="end"
              fontSize="12"
              fontWeight={600}
              fill="var(--block-select)"
            >
              {label("peaks", "High selectivity peaks kept")}
            </text>
          </g>
        )}
        {step >= 1 && step < 4 && (
          <text x={PLOT_RIGHT} y={20} textAnchor="end" fontSize="12" fill="var(--text-muted)">
            {step === 1
              ? label("explained", "Explained variance")
              : step === 2
                ? label("residual", "Residual variance")
                : label("ratio", "Explained / residual ratio")}
          </text>
        )}
      </g>
    );
  },

  spa: ({ step, p, label }) => {
    const xOf = (u: number) => PLOT_LEFT + u * PLOT_W;
    const yOf = (v: number) => PLOT_BOTTOM - v * PLOT_H;
    const selectedCount = step === 0 ? 0 : step === 1 ? 1 : step === 2 ? 1 : step === 3 ? 2 : 3;
    const selected: readonly number[] = SPA_SELECTED.slice(0, selectedCount);
    const first = SPA_CANDIDATES[SPA_SELECTED[0]];
    const second = SPA_CANDIDATES[SPA_SELECTED[1]];
    return (
      <g data-selection-scene="spa">
        <line
          x1={PLOT_LEFT}
          y1={PLOT_BOTTOM}
          x2={PLOT_RIGHT}
          y2={PLOT_BOTTOM}
          stroke="var(--border)"
        />
        <line x1={PLOT_LEFT} y1={PLOT_TOP} x2={PLOT_LEFT} y2={PLOT_BOTTOM} stroke="var(--border)" />
        <path
          d={curve(CHANNEL_SIGNAL, 0, 1.05)}
          fill="none"
          stroke="var(--text-muted)"
          strokeWidth={1.25}
          opacity={0.45}
        />
        <line
          x1={PLOT_LEFT}
          y1={PLOT_TOP}
          x2={PLOT_RIGHT}
          y2={PLOT_TOP}
          stroke="var(--border)"
          strokeDasharray="3 4"
        />
        {SPA_CANDIDATES.map((pt, idx) => {
          const cx = xOf(pt.u);
          const cy = yOf(pt.y);
          const selIdx = selected.indexOf(idx);
          const isSelected = selIdx >= 0;
          const dimOnProjection = step === 2 && idx !== SPA_SELECTED[0];
          return (
            <g key={idx}>
              <circle
                cx={cx}
                cy={cy}
                r={isSelected ? 5.5 : 3.2}
                fill={isSelected ? "var(--block-select)" : "var(--surface-2)"}
                fillOpacity={isSelected ? 0.95 : dimOnProjection ? 0.3 : 0.9}
                stroke={isSelected ? "var(--block-select)" : "var(--node-border)"}
                strokeWidth={isSelected ? 2 : 1}
              />
              {isSelected && (
                <text
                  x={cx}
                  y={cy - 10}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight={600}
                  fill="var(--block-select)"
                >
                  {selIdx + 1}
                </text>
              )}
            </g>
          );
        })}
        {step === 2 && first !== undefined && (
          <g opacity={easeOutCubic(p)}>
            {SPA_CANDIDATES.map((pt, idx) => {
              if (idx === SPA_SELECTED[0]) return null;
              const dx = pt.u - first.u;
              const dy = pt.y - first.y;
              const dot = dx * 0.9 + dy * 0.4;
              const px = first.u + dot * 0.9;
              const py = first.y + dot * 0.4;
              // Orthogonal residual vector from the candidate to its projection on the chosen direction.
              return (
                <g key={`proj-${idx}`}>
                  <line
                    x1={xOf(pt.u)}
                    y1={yOf(pt.y)}
                    x2={xOf(px)}
                    y2={yOf(py)}
                    stroke="var(--block-select)"
                    strokeWidth={1}
                    strokeDasharray="3 2"
                    opacity={0.55}
                  />
                  <circle
                    cx={xOf(px)}
                    cy={yOf(py)}
                    r={2}
                    fill="var(--block-select)"
                    opacity={0.5}
                  />
                </g>
              );
            })}
            <line
              x1={xOf(first.u)}
              y1={yOf(first.y)}
              x2={xOf(first.u) + 110}
              y2={yOf(first.y) - 50}
              stroke="var(--block-select)"
              strokeWidth={1.5}
              opacity={0.7}
            />
            <text
              x={xOf(first.u) + 114}
              y={yOf(first.y) - 50}
              fontSize="12"
              fill="var(--block-select)"
            >
              {label("vector", "chosen vector")}
            </text>
          </g>
        )}
        {step >= 3 && second !== undefined && (
          <line
            x1={xOf(first?.u ?? 0)}
            y1={yOf(first?.y ?? 0)}
            x2={xOf(second.u)}
            y2={yOf(second.y)}
            stroke="var(--block-select)"
            strokeWidth={1.25}
            strokeDasharray="4 3"
            opacity={0.7}
          />
        )}
        <text
          x={PLOT_RIGHT}
          y={20}
          textAnchor="end"
          fontSize="12"
          fontWeight={600}
          fill="var(--block-select)"
        >
          {selectedCount === 0
            ? label("candidates", "14 candidate wavelengths")
            : label("picked", "{{n}} distinct wavelengths picked").replace(
                "{{n}}",
                String(selectedCount),
              )}
        </text>
      </g>
    );
  },

  jackknife: ({ step, p, label }) => {
    const zeroY = PLOT_BOTTOM - 0.24 * PLOT_H;
    const baseY = PLOT_BOTTOM;
    const scale = PLOT_H / 1.25;
    const ciReveal = stepT(step, p, 2);
    const eliminated = step >= 3;
    const removedT = step === 4 ? easeInOutCubic(p) : 0;
    const barW = 38;
    const gap = (PLOT_W - JACK_COEFS.length * barW) / (JACK_COEFS.length + 1);
    return (
      <g data-selection-scene="jackknife">
        <line x1={PLOT_LEFT} y1={baseY} x2={PLOT_RIGHT} y2={baseY} stroke="var(--border)" />
        <line
          x1={PLOT_LEFT}
          y1={zeroY}
          x2={PLOT_RIGHT}
          y2={zeroY}
          stroke="var(--state-error)"
          strokeWidth={1.25}
          strokeDasharray="5 4"
        />
        <text
          x={PLOT_LEFT - 8}
          y={zeroY - 4}
          textAnchor="end"
          fontSize="12"
          fill="var(--state-error)"
        >
          0
        </text>
        {JACK_COEFS.map((coef, idx) => {
          const x = PLOT_LEFT + gap + idx * (barW + gap);
          const zeroCenter = zeroY;
          const coefY = zeroCenter - coef * scale * 0.62;
          const ci = JACK_CI[idx] ?? 0.2;
          const yHigh = coefY - ci * scale * 0.5;
          const yLow = coefY + ci * scale * 0.5;
          const crossesZero = yHigh <= zeroY && yLow >= zeroY;
          const isRemoved = eliminated && crossesZero;
          const opacity = isRemoved ? 1 - removedT * 0.82 : 1;
          return (
            <g key={idx} opacity={opacity}>
              <rect
                x={x}
                y={coefY}
                width={barW}
                height={Math.max(2, zeroCenter - coefY)}
                rx={2}
                fill={
                  isRemoved
                    ? "var(--state-warning)"
                    : crossesZero && eliminated
                      ? "var(--state-warning)"
                      : "var(--block-select)"
                }
                fillOpacity={crossesZero && eliminated ? 0.35 : 0.75}
              />
              {step >= 1 &&
                [0.08, 0.2, -0.12, 0.15, -0.18].map((jitter, jIdx) => (
                  <circle
                    key={jIdx}
                    cx={x + barW / 2 + jitter * 60}
                    cy={coefY + jitter * scale * (jIdx % 2 === 0 ? 0.8 : -0.6)}
                    r={1.6}
                    fill="var(--text-muted)"
                    opacity={0.5}
                  />
                ))}
              {step >= 2 && (
                <g opacity={ciReveal}>
                  <line
                    x1={x + barW / 2}
                    y1={yHigh}
                    x2={x + barW / 2}
                    y2={yLow}
                    stroke="var(--text)"
                    strokeWidth={1.5}
                  />
                  <line
                    x1={x + barW / 2 - 7}
                    y1={yHigh}
                    x2={x + barW / 2 + 7}
                    y2={yHigh}
                    stroke="var(--text)"
                    strokeWidth={1.5}
                  />
                  <line
                    x1={x + barW / 2 - 7}
                    y1={yLow}
                    x2={x + barW / 2 + 7}
                    y2={yLow}
                    stroke="var(--text)"
                    strokeWidth={1.5}
                  />
                </g>
              )}
              {crossesZero && step >= 3 && (
                <text
                  x={x + barW / 2}
                  y={PLOT_BOTTOM + 14}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight={600}
                  fill="var(--state-warning)"
                >
                  ×
                </text>
              )}
            </g>
          );
        })}
        <text
          x={PLOT_RIGHT}
          y={20}
          textAnchor="end"
          fontSize="12"
          fontWeight={600}
          fill="var(--block-select)"
        >
          {step === 0
            ? label("fit", "Full-model coefficients")
            : step === 1
              ? label("fold", "Jackknife refits")
              : step === 2
                ? label("ci", "Fold confidence intervals")
                : step === 3
                  ? label("cross", "Intervals crossing zero")
                  : label("survive", "Stable coefficients kept")}
        </text>
      </g>
    );
  },
};

export interface SelectionAnimationProps {
  initialMode?: SelectionMode;
  className?: string;
}

export function SelectionAnimation({ initialMode = "ipls", className }: SelectionAnimationProps) {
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
        data-selection-mode={mode}
        viewBox="0 0 600 220"
        className="block h-auto w-full"
        style={{ fontFamily: "var(--font-ui)" }}
      >
        {Scene({ step, p: stepProgress, label })}
      </svg>
    </AnimationStage>
  );
}
