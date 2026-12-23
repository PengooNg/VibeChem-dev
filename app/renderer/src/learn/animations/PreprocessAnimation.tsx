// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/PreprocessAnimation.tsx — calm pure SVG spectral curves
// demonstrating SNV normalization, Savitzky-Golay sliding window smoothing, and baseline removal.
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { AnimationStage } from "./AnimationStage";
import { type ModeOption, type PreprocessMode, easeInOutCubic, easeOutCubic, lerp } from "./types";
import { useAnimationClock } from "./useAnimationClock";

const STEP_COUNT = 5;
const NUM_POINTS = 72;
const PLOT_LEFT = 54;
const PLOT_RIGHT = 566;
const PLOT_TOP = 32;
const PLOT_BOTTOM = 178;
const PLOT_W = PLOT_RIGHT - PLOT_LEFT;
const PLOT_H = PLOT_BOTTOM - PLOT_TOP;

const MODE_OPTIONS: readonly ModeOption<PreprocessMode>[] = [
  { id: "snv", labelKey: "animations.preprocess.modes.snv", defaultLabel: "SNV" },
  {
    id: "savgol",
    labelKey: "animations.preprocess.modes.savgol",
    defaultLabel: "Savitzky–Golay",
  },
  { id: "baseline", labelKey: "animations.preprocess.modes.baseline", defaultLabel: "Baseline" },
];

function gaussian(x: number, mu: number, sigma: number, amp: number): number {
  const z = (x - mu) / sigma;
  return amp * Math.exp(-0.5 * z * z);
}

/** Deterministic illustrative pure chemical spectrum shape in [0, 1]. */
function baseSpectrum(u: number): number {
  return (
    0.18 +
    gaussian(u, 0.22, 0.055, 0.42) +
    gaussian(u, 0.48, 0.04, 0.72) +
    gaussian(u, 0.56, 0.032, 0.36) +
    gaussian(u, 0.78, 0.06, 0.52)
  );
}

function toSnv(vals: readonly number[]): number[] {
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const variance = vals.reduce((a, b) => a + (b - mean) * (b - mean), 0) / vals.length;
  const sd = Math.sqrt(variance) || 1;
  return vals.map((v) => (v - mean) / sd);
}

function polylinePath(ys: readonly number[], yMin: number, yMax: number): string {
  const span = yMax - yMin || 1;
  return ys
    .map((v, i) => {
      const x = PLOT_LEFT + (i / (ys.length - 1)) * PLOT_W;
      const y = PLOT_BOTTOM - ((v - yMin) / span) * PLOT_H;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

function yToSvg(v: number, yMin: number, yMax: number): number {
  const span = yMax - yMin || 1;
  return PLOT_BOTTOM - ((v - yMin) / span) * PLOT_H;
}

const SNV_SCATTER_PARAMS = [
  { offset: -0.22, slope: -0.1, scale: 0.68, chemDelta: 0.0 },
  { offset: 0.06, slope: 0.14, scale: 0.92, chemDelta: 0.08 },
  { offset: 0.28, slope: 0.22, scale: 1.24, chemDelta: -0.05 },
  { offset: -0.08, slope: 0.04, scale: 1.1, chemDelta: 0.04 },
  { offset: 0.4, slope: -0.06, scale: 0.84, chemDelta: -0.07 },
] as const;

const SNV_DATA = SNV_SCATTER_PARAMS.map((p) => {
  const raw = Array.from({ length: NUM_POINTS }, (_, i) => {
    const u = i / (NUM_POINTS - 1);
    const pure = baseSpectrum(u) + gaussian(u, 0.48, 0.04, p.chemDelta);
    return pure * p.scale + p.offset + p.slope * u;
  });
  const mean = raw.reduce((a, b) => a + b, 0) / raw.length;
  const centered = raw.map((v) => v - mean);
  const snv = toSnv(raw);
  return { raw, centered, snv };
});

const SAVGOL_CLEAN = Array.from({ length: NUM_POINTS }, (_, i) => {
  const u = i / (NUM_POINTS - 1);
  return baseSpectrum(u);
});

const SAVGOL_NOISY = SAVGOL_CLEAN.map((v, i) => {
  // Deterministic pseudo-noise combining incommensurate sines (no global RNG).
  const noise = 0.055 * Math.sin(i * 1.93) + 0.04 * Math.cos(i * 3.17) + 0.025 * Math.sin(i * 5.11);
  return v + noise;
});

const BASELINE_DRIFT = Array.from({ length: NUM_POINTS }, (_, i) => {
  const u = i / (NUM_POINTS - 1);
  return 0.14 + 0.34 * u * u + 0.18 * Math.sin(u * Math.PI * 0.85);
});

const BASELINE_CORRECTED = SAVGOL_CLEAN.map((v) => v - 0.18);
const BASELINE_RAW = BASELINE_CORRECTED.map((v, i) => v + (BASELINE_DRIFT[i] ?? 0));

export interface PreprocessAnimationProps {
  initialMode?: PreprocessMode;
  className?: string;
}

export function PreprocessAnimation({ initialMode = "snv", className }: PreprocessAnimationProps) {
  const { t } = useTranslation("learn");
  const [mode, setMode] = useState<PreprocessMode>(initialMode);
  const clock = useAnimationClock({ stepCount: STEP_COUNT, stepDurationMs: 1600 });
  const { step, stepProgress } = clock;

  const handleModeChange = (next: PreprocessMode) => {
    setMode(next);
    clock.restartForModeChange();
  };

  const caption = useMemo(() => {
    const captions: Record<PreprocessMode, readonly string[]> = {
      snv: [
        t("animations.preprocess.snv.step1", {
          defaultValue:
            "Five spectra of the same sample type spread apart due to path-length scatter.",
        }),
        t("animations.preprocess.snv.step2", {
          defaultValue: "Subtract each spectrum’s own mean so every baseline centers around zero.",
        }),
        t("animations.preprocess.snv.step3", {
          defaultValue:
            "Divide by each spectrum’s standard deviation to remove multiplicative scale.",
        }),
        t("animations.preprocess.snv.step4", {
          defaultValue: "Scatter collapses away and the five spectra align tightly on one band.",
        }),
        t("animations.preprocess.snv.step5", {
          defaultValue: "True chemical peak differences remain crisp for modelling.",
        }),
      ],
      savgol: [
        t("animations.preprocess.savgol.step1", {
          defaultValue: "Raw absorbance contains high-frequency detector noise over real peaks.",
        }),
        t("animations.preprocess.savgol.step2", {
          defaultValue: "Place a local polynomial window around the current wavenumber.",
        }),
        t("animations.preprocess.savgol.step3", {
          defaultValue: "Slide the window across the spectrum, fitting one smooth point per step.",
        }),
        t("animations.preprocess.savgol.step4", {
          defaultValue: "Noise averages out while peak heights and widths stay preserved.",
        }),
        t("animations.preprocess.savgol.step5", {
          defaultValue: "The smoothed spectrum is ready for calibration or derivatives.",
        }),
      ],
      baseline: [
        t("animations.preprocess.baseline.step1", {
          defaultValue: "Broad fluorescence or scatter drift lifts the spectrum off zero.",
        }),
        t("animations.preprocess.baseline.step2", {
          defaultValue: "Estimate a smooth baseline curve running gently beneath the valleys.",
        }),
        t("animations.preprocess.baseline.step3", {
          defaultValue: "Subtract the baseline value at every wavenumber.",
        }),
        t("animations.preprocess.baseline.step4", {
          defaultValue: "The whole spectrum settles flat onto the y = 0 reference line.",
        }),
        t("animations.preprocess.baseline.step5", {
          defaultValue: "Peak heights now reflect true analyte absorption rather than drift.",
        }),
      ],
    };
    return captions[mode][step] ?? "";
  }, [mode, step, t]);

  // SNV interpolation between raw -> centered -> standardized.
  const snvStage = useMemo(() => {
    const centerT = step === 0 ? 0 : step === 1 ? easeInOutCubic(stepProgress) : 1;
    const scaleT = step < 2 ? 0 : step === 2 ? easeInOutCubic(stepProgress) : 1;
    return { centerT, scaleT };
  }, [step, stepProgress]);

  // Savitzky-Golay sliding window progress across x-axis.
  const savgolWindowU = useMemo(() => {
    if (step === 0) return 0;
    if (step === 1) return lerp(0.08, 0.24, easeOutCubic(stepProgress));
    if (step === 2) return lerp(0.24, 0.72, easeInOutCubic(stepProgress));
    if (step === 3) return lerp(0.72, 0.94, easeInOutCubic(stepProgress));
    return 1;
  }, [step, stepProgress]);

  const savgolRevealCount = Math.max(2, Math.round(savgolWindowU * NUM_POINTS));

  // Baseline removal progress.
  const baselineShowFloor = step === 0 ? 0 : step === 1 ? easeOutCubic(stepProgress) : 1;
  const baselineSubT = step < 2 ? 0 : step === 2 ? easeInOutCubic(stepProgress) : 1;

  const yMin = mode === "snv" ? -1.8 : -0.08;
  const yMax = mode === "snv" ? 2.4 : mode === "baseline" ? 1.25 : 1.1;

  const zeroY = yToSvg(0, yMin, yMax);
  const windowHalfPx = 38;
  const windowCenterX = PLOT_LEFT + savgolWindowU * PLOT_W;

  return (
    <AnimationStage
      clock={clock}
      title={t("animations.preprocess.title", { defaultValue: "Spectral preprocessing" })}
      caption={caption}
      stepCount={STEP_COUNT}
      modes={MODE_OPTIONS}
      activeMode={mode}
      onModeChange={handleModeChange}
      className={className}
    >
      <svg
        role="img"
        aria-label={t("animations.preprocess.aria_label", {
          defaultValue: "Spectral preprocessing animation for {{mode}}",
          mode,
        })}
        data-preprocess-mode={mode}
        viewBox="0 0 600 220"
        className="block h-auto w-full"
        style={{ fontFamily: "var(--font-ui)" }}
      >
        {/* Plot frame & subtle horizontal grid */}
        <line x1={PLOT_LEFT} y1={PLOT_TOP} x2={PLOT_LEFT} y2={PLOT_BOTTOM} stroke="var(--border)" />
        <line
          x1={PLOT_LEFT}
          y1={PLOT_BOTTOM}
          x2={PLOT_RIGHT}
          y2={PLOT_BOTTOM}
          stroke="var(--border)"
        />
        <line
          x1={PLOT_LEFT}
          y1={zeroY}
          x2={PLOT_RIGHT}
          y2={zeroY}
          stroke="var(--node-border)"
          strokeWidth={1}
          strokeDasharray="4 4"
        />
        <text
          x={PLOT_LEFT - 6}
          y={zeroY + 3}
          textAnchor="end"
          fontSize="9"
          fill="var(--text-muted)"
          style={{ fontFamily: "var(--font-numbers)", fontVariantNumeric: "tabular-nums" }}
        >
          0
        </text>

        {/* Axis labels (C15) */}
        <text
          x={(PLOT_LEFT + PLOT_RIGHT) / 2}
          y={204}
          textAnchor="middle"
          fontSize="10.5"
          fill="var(--text-muted)"
        >
          {t("animations.preprocess.x_axis", { defaultValue: "Wavenumber (cm⁻¹, reversed)" })}
        </text>
        <text
          x={18}
          y={(PLOT_TOP + PLOT_BOTTOM) / 2}
          textAnchor="middle"
          fontSize="10.5"
          fill="var(--text-muted)"
          transform={`rotate(-90 18 ${(PLOT_TOP + PLOT_BOTTOM) / 2})`}
        >
          {mode === "snv"
            ? t("animations.preprocess.y_axis_snv", { defaultValue: "Signal (a.u. → z)" })
            : t("animations.preprocess.y_axis", { defaultValue: "Absorbance (a.u.)" })}
        </text>

        {/* SNV mode: 5 morphing spectral curves */}
        {mode === "snv" && (
          <g>
            {SNV_DATA.map((spec, idx) => {
              const pts = spec.raw.map((rawVal, p) => {
                const cVal = spec.centered[p] ?? 0;
                const sVal = spec.snv[p] ?? 0;
                const afterCenter = lerp(rawVal, cVal, snvStage.centerT);
                return lerp(afterCenter, sVal, snvStage.scaleT);
              });
              const d = polylinePath(pts, yMin, yMax);
              const isHighlight = idx === 2;
              return (
                <path
                  key={idx}
                  data-spectrum-curve={String(idx)}
                  d={d}
                  fill="none"
                  stroke={isHighlight ? "var(--primary)" : "var(--block-preprocess)"}
                  strokeWidth={isHighlight ? 2.25 : 1.5}
                  strokeOpacity={isHighlight ? 1 : 0.62 - idx * 0.05}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              );
            })}
            <g transform="translate(432, 34)">
              <rect
                x={0}
                y={0}
                width={126}
                height={22}
                rx={4}
                fill="var(--surface)"
                stroke="var(--border)"
              />
              <text
                x={63}
                y={14.5}
                textAnchor="middle"
                fontSize="10.5"
                fill="var(--text)"
                style={{ fontFamily: "var(--font-numbers)" }}
              >
                {step === 0
                  ? t("animations.preprocess.snv.badge_raw", { defaultValue: "Raw scatter" })
                  : step === 1
                    ? t("animations.preprocess.snv.badge_center", { defaultValue: "x − mean(x)" })
                    : t("animations.preprocess.snv.badge_scale", {
                        defaultValue: "(x − mean(x)) / SD",
                      })}
              </text>
            </g>
          </g>
        )}

        {/* Savitzky-Golay mode: noisy curve + sliding polynomial window + revealed smooth curve */}
        {mode === "savgol" && (
          <g>
            <path
              data-spectrum-curve="noisy"
              d={polylinePath(SAVGOL_NOISY, yMin, yMax)}
              fill="none"
              stroke="var(--text-muted)"
              strokeWidth={1.25}
              strokeOpacity={step === 4 ? 0.32 : 0.65}
              strokeLinejoin="round"
            />
            <g data-savgol-window="true" opacity={step === 0 ? 0.25 : step === 4 ? 0 : 1}>
              <rect
                x={Math.max(PLOT_LEFT, windowCenterX - windowHalfPx)}
                y={PLOT_TOP}
                width={
                  Math.min(PLOT_RIGHT, windowCenterX + windowHalfPx) -
                  Math.max(PLOT_LEFT, windowCenterX - windowHalfPx)
                }
                height={PLOT_H}
                fill="var(--primary)"
                fillOpacity={0.1}
                stroke="var(--primary)"
                strokeWidth={1.25}
                strokeDasharray="3 3"
              />
              <line
                x1={Math.min(PLOT_RIGHT, Math.max(PLOT_LEFT, windowCenterX))}
                y1={PLOT_TOP}
                x2={Math.min(PLOT_RIGHT, Math.max(PLOT_LEFT, windowCenterX))}
                y2={PLOT_BOTTOM}
                stroke="var(--primary)"
                strokeWidth={1.5}
              />
            </g>
            {step >= 1 && (
              <path
                data-spectrum-curve="smoothed"
                d={polylinePath(SAVGOL_CLEAN.slice(0, savgolRevealCount), yMin, yMax)}
                fill="none"
                stroke="var(--block-preprocess)"
                strokeWidth={2.4}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}
          </g>
        )}

        {/* Baseline subtraction mode: drift curve + subtraction arrows + corrected curve */}
        {mode === "baseline" && (
          <g>
            {/* Ghost of raw spectrum while pulling down */}
            {baselineSubT > 0 && (
              <path
                data-spectrum-curve="raw-ghost"
                d={polylinePath(BASELINE_RAW, yMin, yMax)}
                fill="none"
                stroke="var(--text-muted)"
                strokeWidth={1.25}
                strokeDasharray="3 3"
                strokeOpacity={0.45}
              />
            )}

            {/* Estimated smooth baseline floor */}
            <path
              data-baseline-curve="true"
              d={polylinePath(
                BASELINE_DRIFT.map((v) => lerp(v, 0, baselineSubT)),
                yMin,
                yMax,
              )}
              fill="none"
              stroke="var(--state-warning)"
              strokeWidth={1.75}
              strokeDasharray="5 3"
              opacity={baselineShowFloor * (1 - baselineSubT * 0.55)}
            />

            {/* Vertical subtraction guides during Step 2-3 */}
            {step === 2 &&
              [12, 26, 42, 58].map((idx) => {
                const x = PLOT_LEFT + (idx / (NUM_POINTS - 1)) * PLOT_W;
                const yRaw = yToSvg(BASELINE_RAW[idx] ?? 0, yMin, yMax);
                const yCur = yToSvg(
                  lerp(BASELINE_RAW[idx] ?? 0, BASELINE_CORRECTED[idx] ?? 0, baselineSubT),
                  yMin,
                  yMax,
                );
                return (
                  <line
                    key={idx}
                    x1={x}
                    y1={yRaw}
                    x2={x}
                    y2={yCur}
                    stroke="var(--state-warning)"
                    strokeWidth={1.25}
                    strokeDasharray="2 2"
                    opacity={0.75}
                  />
                );
              })}

            {/* Active morphing spectrum */}
            <path
              data-spectrum-curve="active"
              d={polylinePath(
                BASELINE_RAW.map((v, i) => lerp(v, BASELINE_CORRECTED[i] ?? 0, baselineSubT)),
                yMin,
                yMax,
              )}
              fill="none"
              stroke="var(--block-preprocess)"
              strokeWidth={2.3}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </g>
        )}

        {/* Peak anchor hints on final summary step */}
        {step === 4 && (
          <g opacity={easeOutCubic(stepProgress)}>
            {[0.22, 0.48, 0.78].map((u) => {
              const cx = PLOT_LEFT + u * PLOT_W;
              return <circle key={u} cx={cx} cy={PLOT_TOP + 10} r={3} fill="var(--state-done)" />;
            })}
            <text
              x={PLOT_RIGHT - 6}
              y={PLOT_TOP + 13}
              textAnchor="end"
              fontSize="10"
              fill="var(--state-done)"
              fontWeight={600}
            >
              {t("animations.preprocess.peaks_preserved", { defaultValue: "Peaks preserved" })}
            </text>
          </g>
        )}
      </svg>
    </AnimationStage>
  );
}
