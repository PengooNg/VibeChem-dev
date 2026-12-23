// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/SelectionAnimation.tsx — calm pure SVG variable-selection
// diagram contrasting iPLS sliding interval evaluation against CARS iterative elimination.
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { AnimationStage } from "./AnimationStage";
import { type ModeOption, type SelectionMode, easeOutCubic } from "./types";
import { useAnimationClock } from "./useAnimationClock";

const STEP_COUNT = 5;
const NUM_CHANNELS = 40;
const NUM_INTERVALS = 8;
const PLOT_LEFT = 54;
const PLOT_RIGHT = 566;
const PLOT_TOP = 30;
const PLOT_BOTTOM = 132;
const PLOT_W = PLOT_RIGHT - PLOT_LEFT;
const PLOT_H = PLOT_BOTTOM - PLOT_TOP;

const MODE_OPTIONS: readonly ModeOption<SelectionMode>[] = [
  { id: "ipls", labelKey: "animations.selection.modes.ipls", defaultLabel: "iPLS" },
  { id: "cars", labelKey: "animations.selection.modes.cars", defaultLabel: "CARS" },
];

function gaussian(x: number, mu: number, sigma: number, amp: number): number {
  const z = (x - mu) / sigma;
  return amp * Math.exp(-0.5 * z * z);
}

const CHANNEL_SIGNAL = Array.from({ length: NUM_CHANNELS }, (_, i) => {
  const u = i / (NUM_CHANNELS - 1);
  return (
    0.16 + gaussian(u, 0.28, 0.055, 0.72) + gaussian(u, 0.72, 0.06, 0.6) + 0.03 * Math.sin(i * 2.1)
  );
});

// Illustrative regression importance scores per wavelength channel (peaks around 0.28 and 0.72).
const CHANNEL_IMPORTANCE = Array.from({ length: NUM_CHANNELS }, (_, i) => {
  const u = i / (NUM_CHANNELS - 1);
  const inform = gaussian(u, 0.28, 0.05, 0.95) + gaussian(u, 0.72, 0.055, 0.85);
  const ripple = 0.08 * Math.abs(Math.sin(i * 1.7 + 0.4));
  return Math.min(1, inform + ripple);
});

// Illustrative interval RMSECV scores (lower is better; intervals 2 and 5 align with the peaks).
const INTERVAL_RMSECV = [0.68, 0.56, 0.31, 0.64, 0.66, 0.34, 0.61, 0.7] as const;
const BEST_INTERVALS = new Set([2, 5]);

// Sorted channel indices descending by importance for deterministic CARS pruning thresholds.
const CARS_RANK = CHANNEL_IMPORTANCE.map((score, idx) => ({ score, idx }))
  .sort((a, b) => b.score - a.score)
  .map((item) => item.idx);

const CARS_KEEP_COUNTS = [40, 26, 15, 9, 8] as const;

export interface SelectionAnimationProps {
  initialMode?: SelectionMode;
  className?: string;
}

export function SelectionAnimation({ initialMode = "ipls", className }: SelectionAnimationProps) {
  const { t } = useTranslation("learn");
  const [mode, setMode] = useState<SelectionMode>(initialMode);
  const clock = useAnimationClock({ stepCount: STEP_COUNT, stepDurationMs: 1600 });
  const { step, stepProgress } = clock;

  const handleModeChange = (next: SelectionMode) => {
    setMode(next);
    clock.restartForModeChange();
  };

  const spectrumPath = useMemo(() => {
    return CHANNEL_SIGNAL.map((val, i) => {
      const x = PLOT_LEFT + (i / (NUM_CHANNELS - 1)) * PLOT_W;
      const y = PLOT_BOTTOM - val * (PLOT_H - 12);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
  }, []);

  // iPLS active scanning interval
  const activeInterval = useMemo(() => {
    if (step === 0) return -1;
    if (step === 1) return 0;
    if (step === 2) return Math.min(3, 1 + Math.floor(stepProgress * 3));
    if (step === 3) return Math.min(NUM_INTERVALS - 1, 4 + Math.floor(stepProgress * 4));
    return -1;
  }, [step, stepProgress]);

  const revealedIntervals = useMemo(() => {
    if (step === 0) return 0;
    if (step === 4) return NUM_INTERVALS;
    return activeInterval + 1;
  }, [activeInterval, step]);

  const carsKeepCount = CARS_KEEP_COUNTS[step] ?? 8;
  const carsKeptSet = useMemo(() => new Set(CARS_RANK.slice(0, carsKeepCount)), [carsKeepCount]);

  const caption = useMemo(() => {
    const captions: Record<SelectionMode, readonly string[]> = {
      ipls: [
        t("animations.selection.ipls.step1", {
          defaultValue: "Divide the spectrum into 8 equal wavelength intervals.",
        }),
        t("animations.selection.ipls.step2", {
          defaultValue: "Fit a local PLS model on Interval 1 and record its validation error.",
        }),
        t("animations.selection.ipls.step3", {
          defaultValue: "Slide across the first half; informative peaks drop RMSECV sharply.",
        }),
        t("animations.selection.ipls.step4", {
          defaultValue: "Finish scanning the remaining intervals across the full axis.",
        }),
        t("animations.selection.ipls.step5", {
          defaultValue: "Keep the lowest-error intervals and discard noisy uninformative bands.",
        }),
      ],
      cars: [
        t("animations.selection.cars.step1", {
          defaultValue: "Begin with all 40 wavelengths carrying regression weights.",
        }),
        t("animations.selection.cars.step2", {
          defaultValue: "Exponential decay trims weak wavelengths; 26 channels remain.",
        }),
        t("animations.selection.cars.step3", {
          defaultValue:
            "Adaptive reweighting concentrates selection around strong peaks (15 left).",
        }),
        t("animations.selection.cars.step4", {
          defaultValue: "Further elimination sharpens down to 9 competing variables.",
        }),
        t("animations.selection.cars.step5", {
          defaultValue: "The surviving 8 wavelengths capture the key chemical bands.",
        }),
      ],
    };
    return captions[mode][step] ?? "";
  }, [mode, step, t]);

  const intervalWidth = PLOT_W / NUM_INTERVALS;
  const barAreaTop = 148;
  const barAreaBottom = 192;
  const barAreaH = barAreaBottom - barAreaTop;

  return (
    <AnimationStage
      clock={clock}
      title={t("animations.selection.title", { defaultValue: "Wavelength selection" })}
      caption={caption}
      stepCount={STEP_COUNT}
      modes={MODE_OPTIONS}
      activeMode={mode}
      onModeChange={handleModeChange}
      className={className}
    >
      <svg
        role="img"
        aria-label={t("animations.selection.aria_label", {
          defaultValue: "Wavelength selection animation for {{mode}}",
          mode,
        })}
        data-selection-mode={mode}
        viewBox="0 0 600 220"
        className="block h-auto w-full"
        style={{ fontFamily: "var(--font-ui)" }}
      >
        {/* Top status badge for CARS surviving count */}
        <text
          x={PLOT_RIGHT}
          y={20}
          textAnchor="end"
          fontSize="10.5"
          fontWeight={600}
          fill={mode === "cars" ? "var(--block-select)" : "var(--text-muted)"}
          style={{ fontFamily: "var(--font-numbers)", fontVariantNumeric: "tabular-nums" }}
        >
          {mode === "cars"
            ? t("animations.selection.cars_count", {
                defaultValue: "{{count}} / 40 retained",
                count: carsKeepCount,
              })
            : step === 4
              ? t("animations.selection.ipls_selected", {
                  defaultValue: "2 / 8 intervals selected",
                })
              : t("animations.selection.ipls_count", {
                  defaultValue: "8 equal intervals",
                })}
        </text>

        {/* iPLS interval highlights */}
        {mode === "ipls" &&
          Array.from({ length: NUM_INTERVALS }, (_, idx) => {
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
                  fillOpacity={isActive ? 0.22 : isWinner ? 0.2 : dimmed ? 0.15 : 0.35}
                  stroke={isActive || isWinner ? "var(--block-select)" : "var(--border)"}
                  strokeWidth={isActive || isWinner ? 1.75 : 1}
                />
                {isWinner && (
                  <circle
                    cx={x + intervalWidth / 2}
                    cy={PLOT_TOP + 10}
                    r={3.5}
                    fill="var(--block-select)"
                    opacity={easeOutCubic(stepProgress)}
                  />
                )}
              </g>
            );
          })}

        {/* CARS 40 vertical wavelength bands */}
        {mode === "cars" &&
          CHANNEL_IMPORTANCE.map((score, idx) => {
            const bandW = PLOT_W / NUM_CHANNELS;
            const x = PLOT_LEFT + idx * bandW;
            const kept = carsKeptSet.has(idx);
            const barH = Math.max(8, score * (PLOT_H - 18));
            return (
              <rect
                key={idx}
                data-cars-band={String(idx + 1)}
                data-kept={kept ? "true" : "false"}
                x={x + 1}
                y={kept ? PLOT_BOTTOM - barH : PLOT_BOTTOM - 8}
                width={Math.max(2, bandW - 2.5)}
                height={kept ? barH : 8}
                rx={1.5}
                fill={kept ? "var(--block-select)" : "var(--text-muted)"}
                fillOpacity={kept ? (step === 4 ? 0.72 : 0.45) : 0.14}
              />
            );
          })}

        {/* Shared spectrum curve overlaid on top */}
        <path
          d={spectrumPath}
          fill="none"
          stroke="var(--text)"
          strokeWidth={1.85}
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Plot baseline */}
        <line
          x1={PLOT_LEFT}
          y1={PLOT_BOTTOM}
          x2={PLOT_RIGHT}
          y2={PLOT_BOTTOM}
          stroke="var(--border)"
        />

        {/* Bottom mini-chart */}
        {mode === "ipls" ? (
          <g>
            <text
              x={PLOT_LEFT - 8}
              y={barAreaTop + barAreaH / 2 + 3}
              textAnchor="end"
              fontSize="9"
              fill="var(--text-muted)"
            >
              RMSECV
            </text>
            <line
              x1={PLOT_LEFT}
              y1={barAreaBottom}
              x2={PLOT_RIGHT}
              y2={barAreaBottom}
              stroke="var(--border)"
            />
            {INTERVAL_RMSECV.map((val, idx) => {
              const cx = PLOT_LEFT + idx * intervalWidth + intervalWidth / 2;
              const shown = idx < revealedIntervals;
              const h = shown ? (val / 0.8) * barAreaH : 2;
              const isBest = step === 4 && BEST_INTERVALS.has(idx);
              return (
                <g key={idx} opacity={shown ? 1 : 0.25}>
                  <rect
                    x={cx - 14}
                    y={barAreaBottom - h}
                    width={28}
                    height={h}
                    rx={2}
                    fill={isBest ? "var(--block-select)" : "var(--primary)"}
                    fillOpacity={isBest ? 0.9 : 0.55}
                  />
                  {shown && (
                    <text
                      x={cx}
                      y={barAreaBottom - h - 3}
                      textAnchor="middle"
                      fontSize="9"
                      fill="var(--text)"
                      style={{
                        fontFamily: "var(--font-numbers)",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {val.toFixed(2)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        ) : (
          <g>
            <text
              x={PLOT_LEFT - 8}
              y={barAreaTop + barAreaH / 2 + 3}
              textAnchor="end"
              fontSize="9"
              fill="var(--text-muted)"
            >
              EDF
            </text>
            <line
              x1={PLOT_LEFT}
              y1={barAreaBottom}
              x2={PLOT_RIGHT}
              y2={barAreaBottom}
              stroke="var(--border)"
            />
            {CARS_KEEP_COUNTS.map((count, idx) => {
              const x = PLOT_LEFT + (idx / (CARS_KEEP_COUNTS.length - 1)) * (PLOT_W - 24) + 12;
              const active = idx <= step;
              const h = (count / NUM_CHANNELS) * barAreaH;
              return (
                <g key={idx} opacity={active ? 1 : 0.25}>
                  <rect
                    x={x - 16}
                    y={barAreaBottom - h}
                    width={32}
                    height={h}
                    rx={2}
                    fill={idx === step ? "var(--block-select)" : "var(--primary)"}
                    fillOpacity={idx === step ? 0.9 : 0.55}
                  />
                  <text
                    x={x}
                    y={barAreaBottom - h - 3}
                    textAnchor="middle"
                    fontSize="9"
                    fill="var(--text)"
                    style={{
                      fontFamily: "var(--font-numbers)",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {count}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        <text
          x={(PLOT_LEFT + PLOT_RIGHT) / 2}
          y={209}
          textAnchor="middle"
          fontSize="10.5"
          fill="var(--text-muted)"
        >
          {t("animations.selection.x_axis", { defaultValue: "Wavenumber (cm⁻¹, reversed)" })}
        </text>
      </svg>
    </AnimationStage>
  );
}
