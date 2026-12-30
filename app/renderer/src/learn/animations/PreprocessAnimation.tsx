// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/PreprocessAnimation.tsx — calm pure SVG spectral-curve
// animations: one dedicated 5-step visual for every Preprocess block.
import { useTranslation } from "react-i18next";

import { AnimationStage } from "./AnimationStage";
import {
  type AnimationScene,
  type PreprocessMode,
  curvePath,
  easeInOutCubic,
  easeOutCubic,
  gaussian,
  lerp,
  stepT,
} from "./types";
import { useAnimationClock } from "./useAnimationClock";

const STEP_COUNT = 5;
const N = 64;
const PLOT_LEFT = 54;
const PLOT_RIGHT = 566;
const PLOT_TOP = 32;
const PLOT_BOTTOM = 168;
const PLOT_W = PLOT_RIGHT - PLOT_LEFT;
const PLOT_H = PLOT_BOTTOM - PLOT_TOP;

const TITLES: Record<PreprocessMode, string> = {
  snv: "Standard normal variate (SNV)",
  msc: "Multiplicative scatter correction (MSC)",
  emsc: "Extended multiplicative signal correction (EMSC)",
  savgol: "Savitzky–Golay smoothing",
  smooth: "Moving-average / Gaussian smoothing",
  baseline: "AsLS baseline correction",
  detrend: "Detrending",
  despike: "Spike removal",
  cut: "Spectral range trimming",
  convert: "Reflectance to absorbance conversion",
  normalise: "Vector normalisation",
  normalise_reference: "Reference-band normalisation",
  scale: "Column scaling",
  mean_centre: "Mean centring",
  autoscale: "Autoscaling",
  pareto: "Pareto scaling",
  range_scale: "Range scaling to [0, 1]",
  shift_scale: "Shift and gain scaling",
  pca_denoise: "PCA denoising",
};

const CAPTIONS: Record<PreprocessMode, readonly string[]> = {
  snv: [
    "Five spectra of the same sample type spread apart due to path-length scatter.",
    "Subtract each spectrum’s own mean so every baseline centers around zero.",
    "Divide by each spectrum’s standard deviation to remove multiplicative scale.",
    "Scatter collapses away and the five spectra align tightly on one band.",
    "True chemical peak differences remain crisp for modelling.",
  ],
  msc: [
    "Path-length scatter tilts and offsets each spectrum relative to the mean.",
    "Compute the mean spectrum as the common reference.",
    "Regress each spectrum against the reference: slope captures gain, intercept offset.",
    "Subtract the intercept and divide by the slope for every spectrum.",
    "All spectra align to the mean reference with chemical differences intact.",
  ],
  emsc: [
    "A raw spectrum mixes chemical peaks with additive polynomial scatter.",
    "Start from the mean spectrum that carries the chemical shape.",
    "Model the broad baseline as a low-order polynomial underneath the peaks.",
    "Subtract the polynomial baseline and rescale each spectrum.",
    "Only the corrected chemical signal remains above a flat zero line.",
  ],
  savgol: [
    "Raw absorbance contains high-frequency detector noise over real peaks.",
    "Place a local polynomial window around the current wavenumber.",
    "Slide the window across the spectrum, fitting one smooth point per step.",
    "Noise averages out while peak heights and widths stay preserved.",
    "The smoothed spectrum and its derivative are ready for calibration.",
  ],
  smooth: [
    "A noisy spectrum blurs weak shoulders beside strong absorption bands.",
    "A Gaussian kernel gives the centre point the largest weight.",
    "Slide the weighted kernel across every wavenumber.",
    "Neighbouring noise cancels to a gentle smooth curve.",
    "Broad chemical peaks stay intact while detector jitter disappears.",
  ],
  baseline: [
    "Broad fluorescence or scatter drift lifts the spectrum off zero.",
    "Estimate a smooth baseline curve running gently beneath the valleys.",
    "Subtract the baseline value at every wavenumber.",
    "The whole spectrum settles flat onto the y = 0 reference line.",
    "Peak heights now reflect true analyte absorption rather than drift.",
  ],
  detrend: [
    "A linear tilt plus slight curvature lifts one end of the spectrum.",
    "Fit a straight trend line through the broad spectral drift.",
    "Removing only the linear term still leaves gentle curvature.",
    "Remove the full quadratic trend to level the whole band.",
    "The detrended spectrum lies flat about zero with peaks preserved.",
  ],
  despike: [
    "Two sharp spike glitches stand out from the smooth absorption curve.",
    "Flag isolated points with an extreme local slope.",
    "Interpolate across the short gap using the neighbouring good points.",
    "Replace the spikes with the smooth interpolated segment.",
    "The repaired spectrum is clean and ready for smoothing.",
  ],
  cut: [
    "The spectrum includes noisy detector edges at both ends.",
    "Mark the unreliable edge regions for removal.",
    "Move the trim boundaries inward to the clean spectral window.",
    "Crop the spectrum to the kept interval.",
    "The retained window expands back to the full plot cleanly.",
  ],
  convert: [
    "Reflectance or transmittance shows absorption bands as downward dips.",
    "Apply the logarithmic relation A = −log10(R).",
    "The dips flip upward into absorbance peaks.",
    "Rescale absorbance onto the standard zero baseline.",
    "The converted spectrum now follows the Beer–Lambert convention.",
  ],
  normalise: [
    "Identical chemistry appears at three different overall amplitudes.",
    "Divide each spectrum by its maximum peak height.",
    "Compare area normalisation: scale by the integrated signal.",
    "Try L2 vector normalisation: divide by the Euclidean length.",
    "Every normalisation brings the three spectra to one scale.",
  ],
  normalise_reference: [
    "Three spectra differ in overall gain and baseline offset.",
    "Highlight the stable reference band used as an internal ruler.",
    "Read each spectrum’s own intensity at the reference band.",
    "Divide the spectrum by that reference peak height.",
    "All spectra meet at 1.0 on the reference band.",
  ],
  scale: [
    "Across wavelengths, columns have very different means and spreads.",
    "Compute the column mean at every wavenumber.",
    "Subtract the column mean so each channel centres at zero.",
    "Measure the column standard deviation as the channel spread.",
    "Divide each column by its standard deviation for equal weight.",
  ],
  mean_centre: [
    "Each spectrum carries a different constant baseline offset.",
    "Compute the average spectrum across the sample set.",
    "Shift every spectrum by its own offset toward the mean.",
    "All spectra now oscillate around the same zero mean.",
    "Peak shapes and differences are preserved with offsets gone.",
  ],
  autoscale: [
    "Spectra differ in both mean offset and amplitude.",
    "Centre every spectrum on zero mean.",
    "Measure the per-wavelength standard deviation envelope.",
    "Divide each channel by its standard deviation.",
    "Every channel has mean zero and unit standard deviation.",
  ],
  pareto: [
    "Spectra differ in offset and amplitude across channels.",
    "Centre every spectrum on zero mean first.",
    "Measure the per-wavelength standard deviation.",
    "Divide by the square root of the standard deviation.",
    "Noisy channels are tempered without crushing strong peaks.",
  ],
  range_scale: [
    "One spectrum spans an arbitrary interval of absorbance values.",
    "Mark the minimum and maximum values of the band.",
    "Subtract the minimum so the lowest point sits at zero.",
    "Divide by the range so the highest point reaches one.",
    "The spectrum now fills the [0, 1] interval smoothly.",
  ],
  shift_scale: [
    "An offset and gain mismatch separates the spectrum from its target.",
    "Apply an additive shift b to move the baseline.",
    "Apply a multiplicative gain a to match the amplitude.",
    "Combine both terms: y = a·x + b.",
    "The transformed spectrum now overlaps the target band.",
  ],
  pca_denoise: [
    "High-frequency noise rides on top of a smooth chemical spectrum.",
    "Extract the top principal components that carry the smooth shape.",
    "Push the unstructured high-frequency residual into discarded PCs.",
    "Reconstruct the spectrum from the top few score vectors.",
    "The denoised spectrum keeps peaks while the noise drops away.",
  ],
};

function baseSpectrum(u: number): number {
  return (
    0.18 +
    gaussian(u, 0.22, 0.055, 0.42) +
    gaussian(u, 0.48, 0.04, 0.72) +
    gaussian(u, 0.56, 0.032, 0.36) +
    gaussian(u, 0.78, 0.06, 0.52)
  );
}

const US = Array.from({ length: N }, (_, i) => i / (N - 1));
const BASE = US.map(baseSpectrum);
const NOISE = Array.from(
  { length: N },
  (_, i) => 0.055 * Math.sin(i * 1.93) + 0.04 * Math.cos(i * 3.17) + 0.025 * Math.sin(i * 5.11),
);
const NOISY = BASE.map((v, i) => v + (NOISE[i] ?? 0));
const SMOOTHED = US.map((_, i) => {
  let sum = 0;
  let weight = 0;
  for (let k = -6; k <= 6; k += 1) {
    const idx = Math.max(0, Math.min(N - 1, i + k));
    const w = Math.exp(-0.5 * (k / 2.2) * (k / 2.2));
    sum += (NOISY[idx] ?? 0) * w;
    weight += w;
  }
  return sum / weight;
});
const DERIV = SMOOTHED.map((_, i) => {
  const prev = SMOOTHED[Math.max(0, i - 1)] ?? 0;
  const next = SMOOTHED[Math.min(N - 1, i + 1)] ?? 0;
  return (next - prev) * 14;
});

const DRIFT = US.map((u) => 0.14 + 0.34 * u * u + 0.18 * Math.sin(u * Math.PI * 0.85));
const BASELINE_CORRECTED = BASE.map((v) => v - 0.18);
const BASELINE_RAW = BASELINE_CORRECTED.map((v, i) => v + (DRIFT[i] ?? 0));

const DETREND_TREND = US.map((u) => 0.15 + 0.55 * u + 0.18 * u * u);
const DETREND_RAW = BASE.map((v, i) => v + (DETREND_TREND[i] ?? 0));
const DETREND_LINEAR = US.map((u) => 0.15 + 0.73 * u);

const DESPIKE_SPIKY = BASE.map((v, i) => {
  if (i === 18) return v + 0.62;
  if (i === 43) return v - 0.5;
  return v;
});

const CUT_NOISY_EDGE = BASE.map((v, i) => {
  const edge = i < 8 || i > 55;
  return edge ? v + 0.12 * Math.sin(i * 2.7) + 0.06 * Math.cos(i * 4.1) : v;
});
const CUT_START = 9;
const CUT_END = 55;
const CUT_KEPT = BASE.slice(CUT_START, CUT_END);

const REFLECTANCE = US.map((u) => {
  const absorb =
    0.45 * Math.exp(-Math.pow((u - 0.24) / 0.05, 2)) +
    0.72 * Math.exp(-Math.pow((u - 0.5) / 0.045, 2)) +
    0.38 * Math.exp(-Math.pow((u - 0.76) / 0.06, 2));
  return Math.max(0.12, 0.92 - absorb);
});
const ABSORBANCE = REFLECTANCE.map((r) => -Math.log10(r));

const SNV_DATA = [
  { offset: -0.22, slope: -0.1, scale: 0.68, chem: 0.0 },
  { offset: 0.06, slope: 0.14, scale: 0.92, chem: 0.08 },
  { offset: 0.28, slope: 0.22, scale: 1.24, chem: -0.05 },
  { offset: -0.08, slope: 0.04, scale: 1.1, chem: 0.04 },
  { offset: 0.4, slope: -0.06, scale: 0.84, chem: -0.07 },
].map((sc) => {
  const raw = US.map((u) => {
    const pure = baseSpectrum(u) + gaussian(u, 0.48, 0.04, sc.chem);
    return pure * sc.scale + sc.offset + sc.slope * u;
  });
  const mean = raw.reduce((a, b) => a + b, 0) / N;
  const centered = raw.map((v) => v - mean);
  const sd = Math.sqrt(centered.reduce((a, b) => a + b * b, 0) / N) || 1;
  const snv = centered.map((v) => v / sd);
  return { raw, centered, snv };
});

const MSC_RAW = [
  { slope: 0.72, offset: 0.24 },
  { slope: 1.18, offset: -0.1 },
  { slope: 0.94, offset: 0.12 },
  { slope: 1.3, offset: -0.2 },
].map((sc) => BASE.map((v) => v * sc.slope + sc.offset));
const MSC_MEAN = BASE.map((_, i) => {
  const sum = MSC_RAW.reduce((acc, arr) => acc + (arr[i] ?? 0), 0);
  return sum / MSC_RAW.length;
});
const MSC_CORRECTED = MSC_RAW.map((arr) => {
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < N; i += 1) {
    const x = MSC_MEAN[i] ?? 0;
    const y = arr[i] ?? 0;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const slope = (N * sxy - sx * sy) / Math.max(1e-6, N * sxx - sx * sx);
  const intercept = (sy - slope * sx) / N;
  return arr.map((y) => (y - intercept) / (slope || 1));
});

const EMSC_BASELINE = US.map(
  (u) => 0.36 + 0.22 * u + 0.1 * Math.sin(u * Math.PI * 0.8) + 0.06 * u * u,
);
const EMSC_CORRECTED = BASE.map((v) => v - 0.16);
const EMSC_RAW = EMSC_CORRECTED.map((v, i) => v + (EMSC_BASELINE[i] ?? 0));

const NORM_SCALES = [0.62, 1.0, 1.48];
const NORM_RAW = NORM_SCALES.map((scale, sIdx) =>
  BASE.map((v) => (v - 0.16) * scale + 0.08 * sIdx),
);
const NORM_MAX = NORM_RAW.map((arr) => {
  const mx = Math.max(...arr);
  return arr.map((v) => v / Math.max(mx, 1e-6));
});
const NORM_AREA = NORM_RAW.map((arr) => {
  const area = arr.reduce((a, b) => a + Math.max(0, b), 0) / N;
  return arr.map((v) => v / Math.max(area, 1e-6) / 2.1);
});
const NORM_L2 = NORM_RAW.map((arr) => {
  const norm = Math.sqrt(arr.reduce((a, b) => a + b * b, 0));
  return arr.map((v) => v / Math.max(norm, 1e-6));
});

const REF_NORM_RAW = NORM_SCALES.map((scale, sIdx) =>
  BASE.map((v) => (v + 0.08) * scale + 0.05 * sIdx),
);
const REF_BAND_INDEX = Math.round(0.22 * (N - 1));
const REF_NORM_NORMALISED = REF_NORM_RAW.map((arr) => {
  const ref = arr[REF_BAND_INDEX] ?? 1;
  return arr.map((v) => v / Math.max(ref, 1e-6));
});

const COL_CHANNEL_SCALE = US.map(
  (u) => 0.55 + 0.7 * Math.abs(Math.sin(u * Math.PI * 2.1 + 0.4)) + 0.45 * u,
);
const COL_RAW = [0, 1, 2, 3].map((sIdx) =>
  BASE.map((v, i) => (v + 0.05 * sIdx) * (COL_CHANNEL_SCALE[i] ?? 1) + 0.18 * sIdx),
);
const COL_MEAN = BASE.map((_, i) => {
  const sum = COL_RAW.reduce((acc, arr) => acc + (arr[i] ?? 0), 0);
  return sum / COL_RAW.length;
});
const COL_CENTERED = COL_RAW.map((arr) => arr.map((v, i) => v - (COL_MEAN[i] ?? 0)));
const COL_SD = BASE.map((_, i) => {
  const mean = COL_MEAN[i] ?? 0;
  const variance =
    COL_RAW.reduce((acc, arr) => acc + Math.pow((arr[i] ?? 0) - mean, 2), 0) / COL_RAW.length;
  return Math.sqrt(variance) || 1;
});
const COL_SCALED = COL_CENTERED.map((arr) => arr.map((v, i) => v / (COL_SD[i] ?? 1)));

const MC_OFFSETS = [0.32, -0.18, 0.08, -0.3];
const MC_RAW = MC_OFFSETS.map((offset) => BASE.map((v) => v + offset));
const MC_MEAN = BASE.map((_, i) => {
  const sum = MC_RAW.reduce((acc, arr) => acc + (arr[i] ?? 0), 0);
  return sum / MC_RAW.length;
});
const MC_CENTERED = MC_RAW.map((arr) => arr.map((v, i) => v - (MC_MEAN[i] ?? 0)));

const AUTO_MEAN = BASE.map((_, i) => {
  const sum = NORM_RAW.reduce((acc, arr) => acc + (arr[i] ?? 0), 0);
  return sum / NORM_RAW.length;
});
const AUTO_CENTERED = NORM_RAW.map((arr) => arr.map((v, i) => v - (AUTO_MEAN[i] ?? 0)));
const AUTO_SD = BASE.map((_, i) => {
  const mean = AUTO_MEAN[i] ?? 0;
  const variance =
    NORM_RAW.reduce((acc, arr) => acc + Math.pow((arr[i] ?? 0) - mean, 2), 0) / NORM_RAW.length;
  return Math.sqrt(variance) || 1;
});
const AUTO_Z = AUTO_CENTERED.map((arr) => arr.map((v, i) => v / (AUTO_SD[i] ?? 1)));
const PARETO_Z = AUTO_CENTERED.map((arr) => arr.map((v, i) => v / Math.sqrt(AUTO_SD[i] ?? 1)));

const RANGE_MIN = Math.min(...BASE);
const RANGE_MAX = Math.max(...BASE);
const RANGE_SHIFTED = BASE.map((v) => v - RANGE_MIN);
const RANGE_SCALED = RANGE_SHIFTED.map((v) => v / Math.max(RANGE_MAX - RANGE_MIN, 1e-6));

const SHIFT_OFFSET = -0.26;
const SHIFT_GAIN = 1.34;
const SHIFTED = BASE.map((v) => v + SHIFT_OFFSET);
const GAINED = BASE.map((v) => v * SHIFT_GAIN);
const COMBINED = BASE.map((v) => v * SHIFT_GAIN + SHIFT_OFFSET + 0.28);
const TARGET = COMBINED;

function pathFor(
  values: readonly number[],
  yMin: number,
  yMax: number,
  top = PLOT_TOP,
  bottom = PLOT_BOTTOM,
): string {
  return curvePath(values, PLOT_LEFT, PLOT_RIGHT, top, bottom, yMin, yMax);
}

function yFor(
  value: number,
  yMin: number,
  yMax: number,
  top = PLOT_TOP,
  bottom = PLOT_BOTTOM,
): number {
  const span = yMax - yMin || 1;
  return bottom - ((value - yMin) / span) * (bottom - top);
}

function morph(a: readonly number[], b: readonly number[], t: number): number[] {
  return a.map((v, i) => lerp(v, b[i] ?? v, t));
}

function Frame({ zeroY, xLabel, yLabel }: { zeroY?: number; xLabel: string; yLabel?: string }) {
  return (
    <g>
      <line x1={PLOT_LEFT} y1={PLOT_TOP} x2={PLOT_LEFT} y2={PLOT_BOTTOM} stroke="var(--border)" />
      <line
        x1={PLOT_LEFT}
        y1={PLOT_BOTTOM}
        x2={PLOT_RIGHT}
        y2={PLOT_BOTTOM}
        stroke="var(--border)"
      />
      {zeroY !== undefined && (
        <line
          x1={PLOT_LEFT}
          y1={zeroY}
          x2={PLOT_RIGHT}
          y2={zeroY}
          stroke="var(--node-border)"
          strokeWidth={1}
          strokeDasharray="4 4"
        />
      )}
      <text
        x={(PLOT_LEFT + PLOT_RIGHT) / 2}
        y={196}
        textAnchor="middle"
        fontSize="12"
        fill="var(--text-muted)"
      >
        {xLabel}
      </text>
      {yLabel !== undefined && (
        <text
          x={16}
          y={(PLOT_TOP + PLOT_BOTTOM) / 2}
          textAnchor="middle"
          fontSize="12"
          fill="var(--text-muted)"
          transform={`rotate(-90 16 ${(PLOT_TOP + PLOT_BOTTOM) / 2})`}
        >
          {yLabel}
        </text>
      )}
    </g>
  );
}

function Badge({
  text,
  tone = "primary",
}: {
  text: string;
  tone?: "primary" | "done" | "warning";
}) {
  const fill =
    tone === "done"
      ? "var(--state-done)"
      : tone === "warning"
        ? "var(--state-warning)"
        : "var(--primary)";
  return (
    <g transform="translate(382, 8)">
      <rect
        x={0}
        y={0}
        width={196}
        height={20}
        rx={4}
        fill="var(--surface)"
        stroke="var(--border)"
      />
      <text x={98} y={14} textAnchor="middle" fontSize="12" fill={fill} fontWeight={600}>
        {text}
      </text>
    </g>
  );
}

const X_LABEL_KEY = "x_axis";
const X_LABEL_DEFAULT = "Wavenumber (cm⁻¹, reversed)";
const Y_LABEL_DEFAULT = "Absorbance (a.u.)";

const scenes: Record<PreprocessMode, AnimationScene> = {
  snv: ({ step, p, label }) => {
    const centerT = stepT(step, p, 1);
    const scaleT = stepT(step, p, 2);
    const yMin = -1.8;
    const yMax = 2.4;
    return (
      <g data-preprocess-scene="snv">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y_snv", "Signal (a.u. → z)")}
        />
        {SNV_DATA.map((spec, idx) => {
          const pts = spec.raw.map((rawVal, pointIdx) => {
            const cVal = spec.centered[pointIdx] ?? 0;
            const sVal = spec.snv[pointIdx] ?? 0;
            return lerp(lerp(rawVal, cVal, centerT), sVal, scaleT);
          });
          const isHighlight = idx === 2;
          return (
            <path
              key={idx}
              data-spectrum-curve={String(idx)}
              d={pathFor(pts, yMin, yMax)}
              fill="none"
              stroke={isHighlight ? "var(--primary)" : "var(--block-preprocess)"}
              strokeWidth={isHighlight ? 2.3 : 1.5}
              strokeOpacity={isHighlight ? 1 : 0.62 - idx * 0.05}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          );
        })}
        <Badge
          text={
            step === 0
              ? label("badge_raw", "Raw scatter")
              : step === 1
                ? label("badge_center", "x − mean(x)")
                : label("badge_scale", "(x − mean(x)) / SD")
          }
        />
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            {[0.22, 0.48, 0.78].map((u) => (
              <circle
                key={u}
                cx={PLOT_LEFT + u * PLOT_W}
                cy={PLOT_TOP + 10}
                r={3}
                fill="var(--state-done)"
              />
            ))}
            <text
              x={PLOT_RIGHT}
              y={PLOT_TOP + 14}
              textAnchor="end"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("peaks", "Peaks preserved")}
            </text>
          </g>
        )}
      </g>
    );
  },

  msc: ({ step, p, label }) => {
    const yMin = -0.1;
    const yMax = 1.55;
    const refT = stepT(step, p, 1);
    const fitT = stepT(step, p, 2);
    const corrT = stepT(step, p, 3);
    return (
      <g data-preprocess-scene="msc">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", Y_LABEL_DEFAULT)}
        />
        {MSC_RAW.map((arr, idx) => {
          const pts = morph(arr, MSC_CORRECTED[idx] ?? arr, corrT);
          return (
            <path
              key={idx}
              data-spectrum-curve={String(idx)}
              d={pathFor(pts, yMin, yMax)}
              fill="none"
              stroke="var(--block-preprocess)"
              strokeWidth={1.5}
              strokeOpacity={0.65}
              strokeLinejoin="round"
            />
          );
        })}
        <path
          d={pathFor(MSC_MEAN, yMin, yMax)}
          fill="none"
          stroke="var(--primary)"
          strokeWidth={2.4}
          strokeDasharray="6 4"
          opacity={refT}
          strokeLinejoin="round"
        />
        {step >= 2 && (
          <g opacity={fitT} data-msc-regression="true">
            <rect
              x={402}
              y={36}
              width={158}
              height={98}
              rx={5}
              fill="var(--surface)"
              fillOpacity={0.94}
              stroke="var(--border)"
            />
            <text x={481} y={50} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
              {label("regress", "slope + offset fit")}
            </text>
            {US.slice(0, 18).map((_, i) => {
              const xv = MSC_MEAN[i * 3] ?? 0;
              const yv = MSC_RAW[2]?.[i * 3] ?? 0;
              const cx = 424 + (xv / 1.2) * 112;
              const cy = 124 - (yv / 1.8) * 58;
              return (
                <circle
                  key={i}
                  cx={cx}
                  cy={cy}
                  r={1.8}
                  fill="var(--block-preprocess)"
                  opacity={0.75}
                />
              );
            })}
            <line x1={424} y1={144} x2={536} y2={144} stroke="var(--border)" />
            <line x1={424} y1={68} x2={424} y2={144} stroke="var(--border)" />
            <line x1={430} y1={136} x2={532} y2={66} stroke="var(--primary)" strokeWidth={1.75} />
          </g>
        )}
        <Badge
          text={
            step >= 3
              ? label("corrected", "Scatter corrected")
              : label("scatter", "Multiplicative scatter")
          }
          tone={step >= 3 ? "done" : "primary"}
        />
      </g>
    );
  },

  emsc: ({ step, p, label }) => {
    const yMin = -0.1;
    const yMax = 1.55;
    const meanT = stepT(step, p, 1);
    const polyT = stepT(step, p, 2);
    const subT = stepT(step, p, 3);
    return (
      <g data-preprocess-scene="emsc">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", Y_LABEL_DEFAULT)}
        />
        <path
          d={pathFor(EMSC_RAW, yMin, yMax)}
          fill="none"
          stroke="var(--block-preprocess)"
          strokeWidth={2}
          strokeLinejoin="round"
        />
        <path
          d={pathFor(EMSC_BASELINE, yMin, yMax)}
          fill="none"
          stroke="var(--state-warning)"
          strokeWidth={2}
          strokeDasharray="5 3"
          opacity={polyT}
          strokeLinejoin="round"
        />
        <path
          d={pathFor(EMSC_CORRECTED, yMin, yMax)}
          fill="none"
          stroke="var(--primary)"
          strokeWidth={2.2}
          strokeDasharray="5 4"
          opacity={meanT * (1 - subT)}
          strokeLinejoin="round"
        />
        {step >= 2 &&
          [0.14, 0.34, 0.56, 0.78].map((u) => {
            const idx = Math.round(u * (N - 1));
            const x = PLOT_LEFT + u * PLOT_W;
            const yRaw = yFor(EMSC_RAW[idx] ?? 0, yMin, yMax);
            const yBase = yFor(EMSC_BASELINE[idx] ?? 0, yMin, yMax);
            return (
              <line
                key={u}
                x1={x}
                y1={yRaw}
                x2={x}
                y2={yBase}
                stroke="var(--state-warning)"
                strokeWidth={1.25}
                strokeDasharray="2 2"
                opacity={0.8 * (1 - subT * 0.7)}
              />
            );
          })}
        <path
          d={pathFor(morph(EMSC_RAW, EMSC_CORRECTED, subT), yMin, yMax)}
          fill="none"
          stroke="var(--block-preprocess)"
          strokeWidth={2.4}
          strokeLinejoin="round"
        />
        <Badge
          text={
            step === 0
              ? label("raw", "Raw + polynomial drift")
              : step === 1
                ? label("mean", "Mean chemical spectrum")
                : step === 2
                  ? label("poly", "Mean + polynomial baseline")
                  : label("corrected", "Baseline removed")
          }
          tone={step >= 3 ? "done" : "primary"}
        />
      </g>
    );
  },

  savgol: ({ step, p, label }) => {
    const yMin = -0.08;
    const yMax = 1.08;
    const mainTop = 32;
    const mainBottom = 140;
    const derivTop = 158;
    const derivBottom = 190;
    const windowU =
      step === 0
        ? 0
        : step === 1
          ? lerp(0.08, 0.24, easeOutCubic(p))
          : step === 2
            ? lerp(0.24, 0.72, easeInOutCubic(p))
            : step === 3
              ? lerp(0.72, 0.94, easeInOutCubic(p))
              : 1;
    const revealCount = Math.max(2, Math.round(windowU * N));
    const windowHalfPx = 36;
    const centerX = PLOT_LEFT + windowU * PLOT_W;
    return (
      <g data-preprocess-scene="savgol">
        <Frame
          zeroY={yFor(0, yMin, yMax, mainTop, mainBottom)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", Y_LABEL_DEFAULT)}
        />
        <path
          data-spectrum-curve="noisy"
          d={pathFor(NOISY, yMin, yMax, mainTop, mainBottom)}
          fill="none"
          stroke="var(--text-muted)"
          strokeWidth={1.25}
          strokeOpacity={step === 4 ? 0.3 : 0.65}
          strokeLinejoin="round"
        />
        <g data-savgol-window="true" opacity={step === 0 ? 0.25 : step === 4 ? 0 : 1}>
          <rect
            x={Math.max(PLOT_LEFT, centerX - windowHalfPx)}
            y={mainTop}
            width={Math.max(
              0,
              Math.min(PLOT_RIGHT, centerX + windowHalfPx) -
                Math.max(PLOT_LEFT, centerX - windowHalfPx),
            )}
            height={mainBottom - mainTop}
            fill="var(--primary)"
            fillOpacity={0.1}
            stroke="var(--primary)"
            strokeWidth={1.25}
            strokeDasharray="3 3"
          />
          <line
            x1={Math.min(PLOT_RIGHT, Math.max(PLOT_LEFT, centerX))}
            y1={mainTop}
            x2={Math.min(PLOT_RIGHT, Math.max(PLOT_LEFT, centerX))}
            y2={mainBottom}
            stroke="var(--primary)"
            strokeWidth={1.5}
          />
        </g>
        {step >= 1 && (
          <path
            data-spectrum-curve="smoothed"
            d={pathFor(SMOOTHED.slice(0, revealCount), yMin, yMax, mainTop, mainBottom)}
            fill="none"
            stroke="var(--block-preprocess)"
            strokeWidth={2.4}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}
        <line
          x1={PLOT_LEFT}
          y1={derivTop + 16}
          x2={PLOT_RIGHT}
          y2={derivTop + 16}
          stroke="var(--border)"
          strokeDasharray="3 3"
        />
        <text
          x={PLOT_LEFT - 8}
          y={derivTop + 10}
          textAnchor="end"
          fontSize="12"
          fill="var(--text-muted)"
        >
          {label("deriv", "dA/dx")}
        </text>
        <path
          d={curvePath(
            DERIV.slice(0, Math.max(2, step === 0 ? 2 : revealCount)),
            PLOT_LEFT,
            PLOT_RIGHT,
            derivTop,
            derivBottom,
            -1.3,
            1.3,
          )}
          fill="none"
          stroke="var(--primary)"
          strokeWidth={1.8}
          opacity={step >= 3 ? 1 : 0.28}
          strokeLinejoin="round"
        />
        <Badge
          text={
            step >= 3
              ? label("derivative", "Smoothed + derivative")
              : label("window", "Local polynomial window")
          }
          tone={step >= 3 ? "done" : "primary"}
        />
      </g>
    );
  },

  smooth: ({ step, p, label }) => {
    const yMin = -0.08;
    const yMax = 1.08;
    const windowU =
      step === 0 ? 0.3 : step === 1 ? 0.3 : step === 2 ? lerp(0.3, 0.78, easeInOutCubic(p)) : 0.88;
    const revealCount = Math.max(
      2,
      Math.round(
        (step === 0
          ? 0.05
          : step === 1
            ? 0.3
            : lerp(0.3, 1, easeInOutCubic(Math.min(1, p + (step === 2 ? 0.5 : 0))))) * N,
      ),
    );
    const centerX = PLOT_LEFT + windowU * PLOT_W;
    const kernelY = PLOT_TOP + 18;
    return (
      <g data-preprocess-scene="smooth">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", Y_LABEL_DEFAULT)}
        />
        <path
          d={pathFor(NOISY, yMin, yMax)}
          fill="none"
          stroke="var(--text-muted)"
          strokeWidth={1.3}
          strokeOpacity={step === 4 ? 0.3 : 0.7}
          strokeLinejoin="round"
        />
        {step >= 1 && (
          <g opacity={step === 1 ? easeOutCubic(p) : 1}>
            <path
              d={pathFor(
                Array.from(
                  { length: 25 },
                  (_, i) => 0.62 + 0.34 * Math.exp(-0.5 * Math.pow((i - 12) / 4.2, 2)),
                ),
                yMin,
                yMax,
              )}
              transform={`translate(${centerX - PLOT_LEFT - 48}, 0) scale(1)`}
              fill="none"
              stroke="var(--primary)"
              strokeWidth={2}
              opacity={0.85}
            />
            <line
              x1={centerX}
              y1={kernelY}
              x2={centerX}
              y2={PLOT_BOTTOM}
              stroke="var(--primary)"
              strokeWidth={1.25}
              strokeDasharray="3 3"
            />
          </g>
        )}
        {step >= 1 && (
          <path
            d={pathFor(SMOOTHED.slice(0, revealCount), yMin, yMax)}
            fill="none"
            stroke="var(--block-preprocess)"
            strokeWidth={2.4}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <text
              x={PLOT_RIGHT}
              y={PLOT_TOP + 14}
              textAnchor="end"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("smooth_done", "Noise jitter removed")}
            </text>
          </g>
        )}
        <Badge
          text={
            step >= 3
              ? label("smooth_badge", "Gaussian kernel smooth")
              : label("kernel", "Weighted kernel")
          }
          tone={step >= 3 ? "done" : "primary"}
        />
      </g>
    );
  },

  baseline: ({ step, p, label }) => {
    const yMin = -0.08;
    const yMax = 1.25;
    const showFloor = step === 0 ? 0 : step === 1 ? easeOutCubic(p) : 1;
    const subT = stepT(step, p, 2);
    const yZero = yFor(0, yMin, yMax);
    return (
      <g data-preprocess-scene="baseline">
        <Frame
          zeroY={yZero}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", Y_LABEL_DEFAULT)}
        />
        {subT > 0 && (
          <path
            data-spectrum-curve="raw-ghost"
            d={pathFor(BASELINE_RAW, yMin, yMax)}
            fill="none"
            stroke="var(--text-muted)"
            strokeWidth={1.25}
            strokeDasharray="3 3"
            strokeOpacity={0.45}
          />
        )}
        <path
          data-baseline-curve="true"
          d={pathFor(
            morph(
              DRIFT,
              DRIFT.map(() => 0),
              subT,
            ),
            yMin,
            yMax,
          )}
          fill="none"
          stroke="var(--state-warning)"
          strokeWidth={1.75}
          strokeDasharray="5 3"
          opacity={showFloor * (1 - subT * 0.55)}
        />
        {step === 2 &&
          [10, 24, 40, 56].map((idx) => {
            const x = PLOT_LEFT + (idx / (N - 1)) * PLOT_W;
            const yRaw = yFor(BASELINE_RAW[idx] ?? 0, yMin, yMax);
            const yCur = yFor(
              lerp(BASELINE_RAW[idx] ?? 0, BASELINE_CORRECTED[idx] ?? 0, subT),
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
        <path
          data-spectrum-curve="active"
          d={pathFor(morph(BASELINE_RAW, BASELINE_CORRECTED, subT), yMin, yMax)}
          fill="none"
          stroke="var(--block-preprocess)"
          strokeWidth={2.3}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            {[0.22, 0.48, 0.78].map((u) => (
              <circle
                key={u}
                cx={PLOT_LEFT + u * PLOT_W}
                cy={PLOT_TOP + 10}
                r={3}
                fill="var(--state-done)"
              />
            ))}
          </g>
        )}
        <Badge
          text={
            step >= 3
              ? label("flat", "Flat y = 0 baseline")
              : label("estimate", "Smooth baseline estimate")
          }
          tone={step >= 3 ? "done" : "primary"}
        />
      </g>
    );
  },

  detrend: ({ step, p, label }) => {
    const yMin = -0.05;
    const yMax = 1.9;
    const linearT = stepT(step, p, 1);
    const linearSubT = stepT(step, p, 2);
    const quadSubT = stepT(step, p, 3);
    const afterLinear = DETREND_RAW.map((v, i) => v - (DETREND_LINEAR[i] ?? 0));
    const active = morph(morph(DETREND_RAW, afterLinear, linearSubT), BASE, quadSubT);
    return (
      <g data-preprocess-scene="detrend">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", Y_LABEL_DEFAULT)}
        />
        <path
          d={pathFor(active, yMin, yMax)}
          fill="none"
          stroke="var(--block-preprocess)"
          strokeWidth={2.3}
          strokeLinejoin="round"
        />
        <path
          d={pathFor(DETREND_LINEAR, yMin, yMax)}
          fill="none"
          stroke="var(--primary)"
          strokeWidth={1.8}
          strokeDasharray="6 4"
          opacity={linearT * (1 - quadSubT * 0.5)}
        />
        <path
          d={pathFor(DETREND_TREND, yMin, yMax)}
          fill="none"
          stroke="var(--state-warning)"
          strokeWidth={1.75}
          strokeDasharray="3 4"
          opacity={step === 3 ? 1 - quadSubT * 0.6 : step >= 2 ? 0.45 : 0}
        />
        <Badge
          text={
            step === 0
              ? label("tilted", "Tilted baseline")
              : step === 1
                ? label("linear", "Linear trend fit")
                : step === 2
                  ? label("quadratic", "Quadratic curvature left")
                  : label("flat", "Detrended to zero")
          }
          tone={step >= 3 ? "done" : "primary"}
        />
      </g>
    );
  },

  despike: ({ step, p, label }) => {
    const yMin = -0.35;
    const yMax = 1.15;
    const repairT = stepT(step, p, 3);
    const shown = morph(DESPIKE_SPIKY, BASE, repairT);
    const spikeIdx = [18, 43];
    return (
      <g data-preprocess-scene="despike">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", Y_LABEL_DEFAULT)}
        />
        <path
          d={pathFor(shown, yMin, yMax)}
          fill="none"
          stroke="var(--block-preprocess)"
          strokeWidth={2.3}
          strokeLinejoin="round"
        />
        {step >= 1 &&
          step <= 2 &&
          spikeIdx.map((idx) => {
            const cx = PLOT_LEFT + (idx / (N - 1)) * PLOT_W;
            const cy = yFor(DESPIKE_SPIKY[idx] ?? 0, yMin, yMax);
            return (
              <g
                key={idx}
                data-spike-marker={String(idx)}
                opacity={step === 1 ? easeOutCubic(p) : 1}
              >
                <circle
                  cx={cx}
                  cy={cy}
                  r={9}
                  fill="none"
                  stroke="var(--state-warning)"
                  strokeWidth={1.75}
                  strokeDasharray="3 2"
                />
                <line
                  x1={cx - 7}
                  y1={cy - 7}
                  x2={cx + 7}
                  y2={cy + 7}
                  stroke="var(--state-warning)"
                  strokeWidth={1.25}
                />
              </g>
            );
          })}
        {step === 2 && (
          <g opacity={easeOutCubic(p)}>
            {spikeIdx.map((idx) => (
              <path
                key={idx}
                d={`M${(PLOT_LEFT + ((idx - 1) / (N - 1)) * PLOT_W).toFixed(1)},${yFor(BASE[idx - 1] ?? 0, yMin, yMax).toFixed(1)} L${(PLOT_LEFT + ((idx + 1) / (N - 1)) * PLOT_W).toFixed(1)},${yFor(BASE[idx + 1] ?? 0, yMin, yMax).toFixed(1)}`}
                fill="none"
                stroke="var(--primary)"
                strokeWidth={2}
                strokeDasharray="4 3"
              />
            ))}
          </g>
        )}
        <Badge
          text={
            step >= 3
              ? label("repaired", "Spikes interpolated")
              : step >= 1
                ? label("flagged", "Spikes flagged")
                : label("glitches", "Spike glitches")
          }
          tone={step >= 3 ? "done" : "warning"}
        />
      </g>
    );
  },

  cut: ({ step, p, label }) => {
    const yMin = -0.1;
    const yMax = 1.12;
    const trimT =
      step === 0 ? 0 : step === 1 ? 0.35 : step === 2 ? lerp(0.35, 0.52, easeInOutCubic(p)) : 0.52;
    const cropT = stepT(step, p, 3);
    const leftPx = PLOT_LEFT + trimT * PLOT_W;
    const rightPx = PLOT_RIGHT - trimT * PLOT_W;
    return (
      <g data-preprocess-scene="cut">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", Y_LABEL_DEFAULT)}
        />
        <path
          d={pathFor(CUT_NOISY_EDGE, yMin, yMax)}
          fill="none"
          stroke="var(--text-muted)"
          strokeWidth={1.8}
          strokeLinejoin="round"
          opacity={cropT > 0 ? 1 - cropT * 0.55 : 1}
        />
        <path
          d={pathFor(CUT_KEPT, yMin, yMax)}
          fill="none"
          stroke="var(--block-preprocess)"
          strokeWidth={2.4}
          strokeLinejoin="round"
          opacity={cropT}
        />
        {step >= 1 && step < 4 && (
          <g opacity={step === 1 ? easeOutCubic(p) : 1}>
            <rect
              x={PLOT_LEFT}
              y={PLOT_TOP}
              width={Math.max(0, leftPx - PLOT_LEFT)}
              height={PLOT_H}
              fill="var(--state-warning)"
              fillOpacity={0.14}
              stroke="var(--state-warning)"
              strokeDasharray="3 3"
            />
            <rect
              x={rightPx}
              y={PLOT_TOP}
              width={Math.max(0, PLOT_RIGHT - rightPx)}
              height={PLOT_H}
              fill="var(--state-warning)"
              fillOpacity={0.14}
              stroke="var(--state-warning)"
              strokeDasharray="3 3"
            />
            <text
              x={(PLOT_LEFT + leftPx) / 2}
              y={PLOT_TOP + 16}
              textAnchor="middle"
              fontSize="12"
              fill="var(--state-warning)"
            >
              {label("noise", "noisy edge")}
            </text>
            <text
              x={(rightPx + PLOT_RIGHT) / 2}
              y={PLOT_TOP + 16}
              textAnchor="middle"
              fontSize="12"
              fill="var(--state-warning)"
            >
              {label("noise", "noisy edge")}
            </text>
          </g>
        )}
        {step === 4 && (
          <text
            x={PLOT_RIGHT}
            y={PLOT_TOP + 14}
            textAnchor="end"
            fontSize="12"
            fontWeight={600}
            fill="var(--state-done)"
          >
            {label("clean_window", "Clean window kept")}
          </text>
        )}
        <Badge
          text={
            step >= 3
              ? label("cropped", "Cropped to clean range")
              : label("edges", "Trim noisy edges")
          }
          tone={step >= 3 ? "done" : "primary"}
        />
      </g>
    );
  },

  convert: ({ step, p, label }) => {
    const yMin = 0;
    const yMax = 1.05;
    const convT = stepT(step, p, 2);
    const normMax = Math.max(...ABSORBANCE);
    const absNorm = ABSORBANCE.map((v) => v / normMax);
    const rawScaled = REFLECTANCE.map((v) => v * 0.86 + 0.08);
    const pts = morph(rawScaled, absNorm, convT);
    return (
      <g data-preprocess-scene="convert">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", step >= 2 ? "Absorbance" : "Reflectance")}
        />
        <path
          d={pathFor(pts, yMin, yMax)}
          fill="none"
          stroke="var(--block-preprocess)"
          strokeWidth={2.4}
          strokeLinejoin="round"
        />
        {step === 0 && (
          <text
            x={PLOT_RIGHT}
            y={PLOT_TOP + 14}
            textAnchor="end"
            fontSize="12"
            fill="var(--text-muted)"
          >
            {label("dips", "Bands as downward dips")}
          </text>
        )}
        {step === 1 && (
          <g opacity={easeOutCubic(p)}>
            <text
              x={(PLOT_LEFT + PLOT_RIGHT) / 2}
              y={PLOT_TOP + 16}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--primary)"
            >
              {label("formula", "A = −log10(R)")}
            </text>
          </g>
        )}
        {step >= 2 && (
          <g opacity={convT}>
            {[0.24, 0.5, 0.76].map((u) => (
              <circle
                key={u}
                cx={PLOT_LEFT + u * PLOT_W}
                cy={PLOT_TOP + 12}
                r={3}
                fill="var(--state-done)"
              />
            ))}
          </g>
        )}
        <Badge
          text={
            step >= 2
              ? label("absorbance", "Absorbance peaks upward")
              : label("reflectance", "Reflectance / transmittance")
          }
          tone={step >= 2 ? "done" : "primary"}
        />
      </g>
    );
  },

  normalise: ({ step, p, label }) => {
    const yMin = 0;
    const yMax = 1.7;
    const maxT = stepT(step, p, 1);
    const areaT = stepT(step, p, 2);
    const l2T = stepT(step, p, 3);
    const ptsFor = (idx: number) => {
      const raw = NORM_RAW[idx] ?? [];
      const afterMax = morph(raw, NORM_MAX[idx] ?? raw, maxT);
      const afterArea = morph(afterMax, NORM_AREA[idx] ?? afterMax, areaT);
      return morph(afterArea, NORM_L2[idx] ?? afterArea, l2T);
    };
    return (
      <g data-preprocess-scene="normalise">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", Y_LABEL_DEFAULT)}
        />
        {NORM_RAW.map((_, idx) => (
          <path
            key={idx}
            d={pathFor(ptsFor(idx), yMin, yMax)}
            fill="none"
            stroke={idx === 1 ? "var(--primary)" : "var(--block-preprocess)"}
            strokeWidth={idx === 1 ? 2.3 : 1.8}
            strokeOpacity={0.75}
            strokeLinejoin="round"
          />
        ))}
        <Badge
          text={
            step === 0
              ? label("raw", "Unequal amplitudes")
              : step === 1
                ? label("max", "÷ max peak")
                : step === 2
                  ? label("area", "÷ area")
                  : label("l2", "÷ L2 norm")
          }
          tone={step >= 3 ? "done" : "primary"}
        />
      </g>
    );
  },

  normalise_reference: ({ step, p, label }) => {
    const yMin = 0;
    const yMax = 1.7;
    const refT = stepT(step, p, 1);
    const readT = stepT(step, p, 2);
    const divT = stepT(step, p, 3);
    const refX = PLOT_LEFT + (REF_BAND_INDEX / (N - 1)) * PLOT_W;
    return (
      <g data-preprocess-scene="normalise_reference">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", Y_LABEL_DEFAULT)}
        />
        <rect
          x={refX - 9}
          y={PLOT_TOP}
          width={18}
          height={PLOT_H}
          fill="var(--primary)"
          fillOpacity={0.12}
          opacity={refT}
        />
        <line
          x1={refX}
          y1={PLOT_TOP}
          x2={refX}
          y2={PLOT_BOTTOM}
          stroke="var(--primary)"
          strokeDasharray="4 3"
          opacity={refT}
        />
        {REF_NORM_RAW.map((arr, idx) => {
          const pts = morph(arr, REF_NORM_NORMALISED[idx] ?? arr, divT);
          return (
            <path
              key={idx}
              d={pathFor(pts, yMin, yMax)}
              fill="none"
              stroke={idx === 0 ? "var(--primary)" : "var(--block-preprocess)"}
              strokeWidth={idx === 0 ? 2.2 : 1.8}
              strokeOpacity={0.75}
              strokeLinejoin="round"
            />
          );
        })}
        {step >= 2 && (
          <g opacity={readT}>
            {REF_NORM_RAW.map((arr, idx) => {
              const y = yFor(arr[REF_BAND_INDEX] ?? 0, yMin, yMax);
              return (
                <circle
                  key={idx}
                  cx={refX}
                  cy={y}
                  r={4}
                  fill="var(--block-preprocess)"
                  opacity={0.85}
                />
              );
            })}
          </g>
        )}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <line
              x1={PLOT_LEFT}
              y1={yFor(1, yMin, yMax)}
              x2={PLOT_RIGHT}
              y2={yFor(1, yMin, yMax)}
              stroke="var(--state-done)"
              strokeDasharray="5 3"
            />
            <text
              x={PLOT_RIGHT}
              y={yFor(1, yMin, yMax) - 6}
              textAnchor="end"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("unit", "Reference band = 1.0")}
            </text>
          </g>
        )}
        <Badge
          text={
            step >= 3
              ? label("divided", "Divided by reference")
              : label("reference", "Reference band marked")
          }
          tone={step >= 3 ? "done" : "primary"}
        />
      </g>
    );
  },

  scale: ({ step, p, label }) => {
    const yMin = -3.2;
    const yMax = 3.2;
    const meanT = stepT(step, p, 1);
    const centerT = stepT(step, p, 2);
    const sdT = stepT(step, p, 3);
    const scaleT = stepT(step, p, 4);
    const ptsFor = (idx: number) => {
      const raw = COL_RAW[idx] ?? [];
      const centered = COL_CENTERED[idx] ?? raw;
      const scaled = COL_SCALED[idx] ?? centered;
      const afterCenter = morph(raw, centered, centerT);
      return morph(afterCenter, scaled, scaleT);
    };
    return (
      <g data-preprocess-scene="scale">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", "Column-standardised")}
        />
        {COL_RAW.map((_, idx) => (
          <path
            key={idx}
            d={pathFor(ptsFor(idx), yMin, yMax)}
            fill="none"
            stroke={idx === 0 ? "var(--primary)" : "var(--block-preprocess)"}
            strokeWidth={idx === 0 ? 2.2 : 1.6}
            strokeOpacity={0.72}
            strokeLinejoin="round"
          />
        ))}
        {step >= 1 && step <= 2 && (
          <path
            d={pathFor(
              morph(
                COL_MEAN,
                COL_MEAN.map(() => 0),
                centerT,
              ),
              yMin,
              yMax,
            )}
            fill="none"
            stroke="var(--state-warning)"
            strokeWidth={2}
            strokeDasharray="5 3"
            opacity={meanT}
          />
        )}
        {step >= 3 && step <= 4 && (
          <g opacity={sdT * (0.55 + (1 - scaleT) * 0.45)}>
            {[0.12, 0.34, 0.58, 0.82].map((u) => {
              const idx = Math.round(u * (N - 1));
              const x = PLOT_LEFT + u * PLOT_W;
              const sd = COL_SD[idx] ?? 1;
              const half = (sd / 3.2) * (PLOT_H / 2);
              return (
                <g key={u}>
                  <line
                    x1={x}
                    y1={yFor(0, yMin, yMax) - half}
                    x2={x}
                    y2={yFor(0, yMin, yMax) + half}
                    stroke="var(--state-warning)"
                    strokeWidth={2}
                  />
                  <line
                    x1={x - 4}
                    y1={yFor(0, yMin, yMax) - half}
                    x2={x + 4}
                    y2={yFor(0, yMin, yMax) - half}
                    stroke="var(--state-warning)"
                    strokeWidth={1.5}
                  />
                  <line
                    x1={x - 4}
                    y1={yFor(0, yMin, yMax) + half}
                    x2={x + 4}
                    y2={yFor(0, yMin, yMax) + half}
                    stroke="var(--state-warning)"
                    strokeWidth={1.5}
                  />
                </g>
              );
            })}
          </g>
        )}
        <Badge
          text={
            step === 0
              ? label("raw", "Mixed column scales")
              : step === 1
                ? label("mean", "Column means computed")
                : step === 2
                  ? label("centred", "Columns centred")
                  : step === 3
                    ? label("sd", "Column SD measured")
                    : label("scaled", "Columns ÷ SD")
          }
          tone={step >= 4 ? "done" : "primary"}
        />
      </g>
    );
  },

  mean_centre: ({ step, p, label }) => {
    const yMin = -0.45;
    const yMax = 1.35;
    const meanT = stepT(step, p, 1);
    const shiftT = stepT(step, p, 2);
    return (
      <g data-preprocess-scene="mean_centre">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", Y_LABEL_DEFAULT)}
        />
        {MC_RAW.map((arr, idx) => {
          const pts = morph(arr, MC_CENTERED[idx] ?? arr, shiftT);
          return (
            <path
              key={idx}
              d={pathFor(pts, yMin, yMax)}
              fill="none"
              stroke={idx === 0 ? "var(--primary)" : "var(--block-preprocess)"}
              strokeWidth={idx === 0 ? 2.2 : 1.6}
              strokeOpacity={0.75}
              strokeLinejoin="round"
            />
          );
        })}
        {step >= 1 && (
          <path
            d={pathFor(
              morph(
                MC_MEAN,
                MC_MEAN.map(() => 0),
                shiftT,
              ),
              yMin,
              yMax,
            )}
            fill="none"
            stroke="var(--state-warning)"
            strokeWidth={2}
            strokeDasharray="5 3"
            opacity={meanT}
          />
        )}
        {step === 2 && (
          <g opacity={easeOutCubic(p)}>
            {MC_RAW.map((arr, idx) => {
              const idxMid = 32;
              const x = PLOT_LEFT + (idxMid / (N - 1)) * PLOT_W;
              const yRaw = yFor(arr[idxMid] ?? 0, yMin, yMax);
              const yCen = yFor(MC_CENTERED[idx]?.[idxMid] ?? 0, yMin, yMax);
              return (
                <line
                  key={idx}
                  x1={x}
                  y1={yRaw}
                  x2={x}
                  y2={yCen}
                  stroke="var(--state-warning)"
                  strokeWidth={1.5}
                  strokeDasharray="2 2"
                />
              );
            })}
          </g>
        )}
        {step === 4 && (
          <text
            x={PLOT_RIGHT}
            y={PLOT_TOP + 14}
            textAnchor="end"
            fontSize="12"
            fontWeight={600}
            fill="var(--state-done)"
          >
            {label("centred", "Shared zero mean")}
          </text>
        )}
        <Badge
          text={
            step >= 2 ? label("shifted", "Offsets removed") : label("offset", "Different offsets")
          }
          tone={step >= 2 ? "done" : "primary"}
        />
      </g>
    );
  },

  autoscale: ({ step, p, label }) => {
    const yMin = -3.4;
    const yMax = 3.4;
    const centerT = stepT(step, p, 1);
    const envT = stepT(step, p, 2);
    const scaleT = stepT(step, p, 3);
    const zeroY = yFor(0, yMin, yMax);
    const unitY = (PLOT_H / 2 / (yMax - yMin)) * 2;
    return (
      <g data-preprocess-scene="autoscale">
        <Frame
          zeroY={zeroY}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", "z-score")}
        />
        {NORM_RAW.map((arr, idx) => {
          const centered = AUTO_CENTERED[idx] ?? arr;
          const z = AUTO_Z[idx] ?? centered;
          const pts = morph(morph(arr, centered, centerT), z, scaleT);
          return (
            <path
              key={idx}
              d={pathFor(pts, yMin, yMax)}
              fill="none"
              stroke={idx === 0 ? "var(--primary)" : "var(--block-preprocess)"}
              strokeWidth={idx === 0 ? 2.2 : 1.6}
              strokeOpacity={0.75}
              strokeLinejoin="round"
            />
          );
        })}
        {step >= 2 && (
          <g opacity={envT}>
            <rect
              x={PLOT_LEFT}
              y={zeroY - (scaleT > 0 ? unitY : (AUTO_SD[32] ?? 1) * 18)}
              width={PLOT_W}
              height={(scaleT > 0 ? unitY : (AUTO_SD[32] ?? 1) * 18) * 2}
              fill="var(--state-done)"
              fillOpacity={0.08}
              stroke="var(--state-done)"
              strokeDasharray="5 3"
            />
            <text
              x={PLOT_RIGHT}
              y={zeroY - unitY - 5}
              textAnchor="end"
              fontSize="12"
              fill="var(--state-done)"
            >
              {scaleT > 0 ? label("unit_sd", "±1 SD envelope") : label("sd", "Raw SD envelope")}
            </text>
          </g>
        )}
        <Badge
          text={step >= 3 ? label("unit", "Mean 0, SD 1") : label("center", "Mean centred")}
          tone={step >= 3 ? "done" : "primary"}
        />
      </g>
    );
  },

  pareto: ({ step, p, label }) => {
    const yMin = -3.4;
    const yMax = 3.4;
    const centerT = stepT(step, p, 1);
    const envT = stepT(step, p, 2);
    const scaleT = stepT(step, p, 3);
    const zeroY = yFor(0, yMin, yMax);
    return (
      <g data-preprocess-scene="pareto">
        <Frame
          zeroY={zeroY}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", "√SD scaling")}
        />
        {NORM_RAW.map((arr, idx) => {
          const centered = AUTO_CENTERED[idx] ?? arr;
          const z = PARETO_Z[idx] ?? centered;
          const pts = morph(morph(arr, centered, centerT), z, scaleT);
          return (
            <path
              key={idx}
              d={pathFor(pts, yMin, yMax)}
              fill="none"
              stroke={idx === 0 ? "var(--primary)" : "var(--block-preprocess)"}
              strokeWidth={idx === 0 ? 2.2 : 1.6}
              strokeOpacity={0.75}
              strokeLinejoin="round"
            />
          );
        })}
        {step >= 3 && (
          <g opacity={envT * scaleT}>
            {[0.15, 0.4, 0.65, 0.88].map((u) => {
              const idx = Math.round(u * (N - 1));
              const x = PLOT_LEFT + u * PLOT_W;
              const h = (AUTO_SD[idx] ?? 1) ** 0.5 * 14;
              return (
                <line
                  key={u}
                  x1={x}
                  y1={zeroY - h}
                  x2={x}
                  y2={zeroY + h}
                  stroke="var(--state-warning)"
                  strokeWidth={1.75}
                  opacity={0.8}
                />
              );
            })}
          </g>
        )}
        <Badge
          text={step >= 3 ? label("pareto", "÷ √SD weighting") : label("center", "Mean centred")}
          tone={step >= 3 ? "done" : "primary"}
        />
        {step >= 1 && step < 3 && (
          <text
            x={PLOT_RIGHT}
            y={PLOT_TOP + 14}
            textAnchor="end"
            fontSize="12"
            fill="var(--text-muted)"
          >
            {label("sd_note", "Column SD measured")}
          </text>
        )}
      </g>
    );
  },

  range_scale: ({ step, p, label }) => {
    const yMin = -0.15;
    const yMax = 1.2;
    const minT = stepT(step, p, 1);
    const shiftT = stepT(step, p, 2);
    const scaleT = stepT(step, p, 3);
    const shiftedT = step === 0 ? 0 : shiftT;
    const rawToShifted = morph(BASE, RANGE_SHIFTED, shiftedT);
    const finalPts = morph(rawToShifted, RANGE_SCALED, scaleT);
    return (
      <g data-preprocess-scene="range_scale">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", "Scaled [0, 1]")}
        />
        {step >= 3 && (
          <g opacity={minT * scaleT}>
            <rect
              x={PLOT_LEFT}
              y={yFor(1, yMin, yMax)}
              width={PLOT_W}
              height={yFor(0, yMin, yMax) - yFor(1, yMin, yMax)}
              fill="var(--state-done)"
              fillOpacity={0.08}
            />
            <line
              x1={PLOT_LEFT}
              y1={yFor(1, yMin, yMax)}
              x2={PLOT_RIGHT}
              y2={yFor(1, yMin, yMax)}
              stroke="var(--state-done)"
              strokeDasharray="5 3"
            />
            <line
              x1={PLOT_LEFT}
              y1={yFor(0, yMin, yMax)}
              x2={PLOT_RIGHT}
              y2={yFor(0, yMin, yMax)}
              stroke="var(--state-done)"
              strokeDasharray="5 3"
            />
          </g>
        )}
        <path
          d={pathFor(finalPts, yMin, yMax)}
          fill="none"
          stroke="var(--block-preprocess)"
          strokeWidth={2.4}
          strokeLinejoin="round"
        />
        {step >= 1 && step <= 2 && (
          <g opacity={minT}>
            <circle
              cx={PLOT_LEFT + 4}
              cy={yFor(RANGE_MIN, yMin, yMax)}
              r={4}
              fill="var(--state-warning)"
            />
            <circle
              cx={PLOT_LEFT + PLOT_W * 0.5}
              cy={yFor(RANGE_MAX, yMin, yMax)}
              r={4}
              fill="var(--primary)"
            />
            <text
              x={PLOT_RIGHT}
              y={PLOT_TOP + 14}
              textAnchor="end"
              fontSize="12"
              fill="var(--text-muted)"
            >
              {step === 1
                ? label("minmax", "Mark min and max")
                : label("shift", "Min shifted to 0")}
            </text>
          </g>
        )}
        <Badge
          text={step >= 3 ? label("unit_range", "Fills [0, 1]") : label("range", "Arbitrary range")}
          tone={step >= 3 ? "done" : "primary"}
        />
      </g>
    );
  },

  shift_scale: ({ step, p, label }) => {
    const yMin = -0.35;
    const yMax = 1.25;
    const offsetT = stepT(step, p, 1);
    const gainT = stepT(step, p, 2);
    const combo = stepT(step, p, 3);
    const afterOffset = morph(BASE, SHIFTED, offsetT);
    const afterGain = step === 2 ? morph(SHIFTED, GAINED, gainT) : step < 2 ? afterOffset : SHIFTED;
    const finalPts = step < 3 ? afterGain : morph(SHIFTED, COMBINED, combo);
    const offsetPos = step >= 1 ? lerp(0.5, 0.32, step === 1 ? offsetT : 1) : 0.5;
    const gainPos = step >= 2 ? lerp(0.5, 0.72, step === 2 ? gainT : 1) : 0.5;
    return (
      <g data-preprocess-scene="shift_scale">
        <Frame
          zeroY={yFor(0, yMin, yMax)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", Y_LABEL_DEFAULT)}
        />
        <path
          d={pathFor(TARGET, yMin, yMax)}
          fill="none"
          stroke="var(--state-done)"
          strokeWidth={1.75}
          strokeDasharray="5 4"
          opacity={step >= 3 ? combo : 0.35}
        />
        <path
          d={pathFor(finalPts, yMin, yMax)}
          fill="none"
          stroke="var(--block-preprocess)"
          strokeWidth={2.4}
          strokeLinejoin="round"
        />
        <g transform="translate(64, 184)">
          <text x={0} y={12} fontSize="12" fill="var(--text-muted)">
            {/* i18n-ignore */}b
          </text>
          <line x1={18} y1={8} x2={150} y2={8} stroke="var(--border)" />
          <circle cx={18 + offsetPos * 132} cy={8} r={4} fill="var(--state-warning)" />
          <text x={176} y={12} fontSize="12" fill="var(--text-muted)">
            {/* i18n-ignore */}a
          </text>
          <line x1={194} y1={8} x2={326} y2={8} stroke="var(--border)" />
          <circle cx={194 + gainPos * 132} cy={8} r={4} fill="var(--primary)" />
          <text x={346} y={12} fontSize="12" fill="var(--text)">
            {label("formula", "y = a·x + b")}
          </text>
        </g>
        <Badge
          text={
            step >= 3
              ? label("matched", "Shifted and scaled")
              : step >= 1
                ? label("offset", "Offset / gain")
                : label("raw", "Raw spectrum")
          }
          tone={step >= 3 ? "done" : "primary"}
        />
      </g>
    );
  },

  pca_denoise: ({ step, p, label }) => {
    const yMin = -0.08;
    const yMax = 1.1;
    const mainBottom = 136;
    const residualTop = 156;
    const residualBottom = 190;
    const reconT = stepT(step, p, 3);
    const shown = morph(NOISY, BASE, reconT);
    return (
      <g data-preprocess-scene="pca_denoise">
        <Frame
          zeroY={yFor(0, yMin, yMax, PLOT_TOP, mainBottom)}
          xLabel={label(X_LABEL_KEY, X_LABEL_DEFAULT)}
          yLabel={label("y", Y_LABEL_DEFAULT)}
        />
        <path
          d={pathFor(NOISY, yMin, yMax, PLOT_TOP, mainBottom)}
          fill="none"
          stroke="var(--text-muted)"
          strokeWidth={1.3}
          strokeOpacity={step >= 1 ? 0.45 : 0.8}
          strokeLinejoin="round"
        />
        {step >= 1 && (
          <path
            d={pathFor(BASE, yMin, yMax, PLOT_TOP, mainBottom)}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={2}
            strokeDasharray="5 4"
            opacity={step === 1 || step === 2 ? 0.85 : 0.35}
            strokeLinejoin="round"
          />
        )}
        <path
          d={pathFor(shown, yMin, yMax, PLOT_TOP, mainBottom)}
          fill="none"
          stroke="var(--block-preprocess)"
          strokeWidth={2.4}
          strokeLinejoin="round"
        />
        <text
          x={PLOT_LEFT - 8}
          y={residualTop + 10}
          textAnchor="end"
          fontSize="12"
          fill="var(--text-muted)"
        >
          {label("residual", "Noise PC")}
        </text>
        <line
          x1={PLOT_LEFT}
          y1={residualTop + 16}
          x2={PLOT_RIGHT}
          y2={residualTop + 16}
          stroke="var(--border)"
          strokeDasharray="3 3"
        />
        <path
          d={curvePath(NOISE, PLOT_LEFT, PLOT_RIGHT, residualTop, residualBottom, -0.1, 0.1)}
          fill="none"
          stroke="var(--state-warning)"
          strokeWidth={1.6}
          opacity={step >= 2 ? 1 - reconT * 0.65 : 0.3}
        />
        <Badge
          text={
            step >= 3
              ? label("reconstructed", "Top PCs reconstructed")
              : label("decompose", "PC decomposition")
          }
          tone={step >= 3 ? "done" : "primary"}
        />
      </g>
    );
  },
};

export interface PreprocessAnimationProps {
  initialMode?: PreprocessMode;
  className?: string;
}

export function PreprocessAnimation({ initialMode = "snv", className }: PreprocessAnimationProps) {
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
        data-preprocess-mode={mode}
        viewBox="0 0 600 220"
        className="block h-auto w-full"
        style={{ fontFamily: "var(--font-ui)" }}
      >
        {Scene({ step, p: stepProgress, label })}
      </svg>
    </AnimationStage>
  );
}
