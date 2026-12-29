// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/ExploreStatsPlotAnimation.tsx — calm pure SVG diagrams for
// every Explore, Stats, and Plot block: one dedicated 5-step visual per method.
import { useTranslation } from "react-i18next";

import { AnimationStage } from "./AnimationStage";
import {
  type AnimationScene,
  type ExploreMethod,
  type PlotMethod,
  type StatsMethod,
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
const US = Array.from({ length: N }, (_, i) => i / (N - 1));

export type ExploreStatsPlotMode = ExploreMethod | StatsMethod | PlotMethod | "stats.correlation";

const TITLES: Record<ExploreStatsPlotMode, string> = {
  pca: "Principal component analysis (PCA)",
  kmeans: "k-means clustering",
  hierarchical: "Hierarchical clustering",
  correlation: "Correlation matrix",
  integrate: "Peak integration",
  snr: "Signal-to-noise ratio",
  describe: "Descriptive statistics",
  normality: "Normality check",
  group_tests: "Group tests",
  rank_tests: "Rank tests",
  "stats.correlation": "Correlation coefficient",
  spectra: "Overlaid spectra",
  scatter: "Scatter plot",
  line: "Line plot",
  bar: "Bar chart",
  box: "Box plot",
  violin: "Violin plot",
  distribution: "Distribution plot",
  heatmap: "Heatmap",
  linear_projection: "Linear projection",
  spectral_map: "Spectral map",
  combine: "Combined figure",
};

const CAPTIONS: Record<ExploreStatsPlotMode, readonly string[]> = {
  pca: [
    "Samples form a tilted cloud in the original variable plane.",
    "Centre the cloud on its mean.",
    "Rotate candidate axes toward the direction of largest variance.",
    "PC1 captures maximum variance; PC2 is orthogonal to PC1.",
    "Project samples onto the new principal component scores.",
  ],
  kmeans: [
    "Place k = 3 initial centroids among unlabeled samples.",
    "Assign each sample to its nearest centroid.",
    "Move every centroid to the mean of its assigned points.",
    "Reassign points and refine centroid positions.",
    "Centroids settle and clusters stop changing.",
  ],
  hierarchical: [
    "Start with every sample as its own singleton cluster.",
    "Merge the closest pair of samples into one cluster.",
    "Merge the next closest clusters at a higher distance.",
    "Continue building the merge tree upward.",
    "Cut the dendrogram to read the final clusters.",
  ],
  correlation: [
    "Lay out pairwise correlations between variables as a grid.",
    "Diagonal cells are perfectly correlated with themselves.",
    "Fill every off-diagonal correlation value.",
    "Strong off-diagonal bands reveal correlated variable groups.",
    "Outline the strongest correlation blocks.",
  ],
  integrate: [
    "A chromatographic or spectral peak sits on a baseline.",
    "Define the local baseline under the peak.",
    "Integrate the signal area between peak and baseline.",
    "Approximate the area with narrow vertical strips.",
    "The total integrated area quantifies the peak.",
  ],
  snr: [
    "A real analyte peak rises above a noisy baseline.",
    "Estimate the baseline noise band from signal-free channels.",
    "Measure the peak height from baseline to apex.",
    "Compare peak height against the noise band thickness.",
    "Report signal-to-noise ratio for detection quality.",
  ],
  describe: [
    "Plot the measured distribution as a histogram.",
    "Mark the arithmetic mean of the values.",
    "Mark the median and the quartile boundaries.",
    "Show the interquartile range and whiskers.",
    "Summarise spread and centre in one view.",
  ],
  normality: [
    "A histogram shows the shape of the distribution.",
    "Overlay the matching normal bell curve.",
    "Build a Q–Q plot against normal quantiles.",
    "Compare sample quantiles with the reference line.",
    "Points hugging the line support normality.",
  ],
  group_tests: [
    "Compare distributions from three independent groups.",
    "Summarise each group mean and spread.",
    "Measure the difference between group centres.",
    "Compute a test statistic from between and within variation.",
    "A small p-value flags a significant group difference.",
  ],
  rank_tests: [
    "Raw values from two groups arrive unsorted.",
    "Sort all values from smallest to largest.",
    "Replace each value with its pooled rank.",
    "Sum the ranks belonging to each group.",
    "Compare rank sums without assuming normality.",
  ],
  "stats.correlation": [
    "Paired measurements form a scatter cloud.",
    "Mark the mean of each variable.",
    "Fit the linear trend through the cloud.",
    "Positive slope shows variables rise together.",
    "The correlation coefficient r summarises strength and direction.",
  ],
  spectra: [
    "Draw axes for wavenumber and absorbance.",
    "Overlay the first sample spectra.",
    "Add the remaining sample spectra.",
    "Highlight one representative sample spectrum.",
    "A complete spectral overview is ready.",
  ],
  scatter: [
    "Draw axes for two measured variables.",
    "Plot points from the first sample group.",
    "Add points from the second group.",
    "Colour and key the two groups.",
    "A fitted trend summarises the relationship.",
  ],
  line: [
    "Draw axes for a line chart.",
    "Add quiet reference grid lines.",
    "Draw the primary series across x.",
    "Add a second comparison series.",
    "Mark data points on the completed chart.",
  ],
  bar: [
    "Draw bar-chart axes.",
    "Bars grow to their measured values.",
    "Print value labels above each bar.",
    "Highlight the tallest bar.",
    "A calm category comparison is complete.",
  ],
  box: [
    "Draw axes for three groups.",
    "Draw each box from Q1 to Q3.",
    "Add the median line inside each box.",
    "Extend whiskers to the data range.",
    "Mark outlying points beyond the whiskers.",
  ],
  violin: [
    "Draw axes for three groups.",
    "Estimate a smooth density curve per group.",
    "Mirror the density into a violin shape.",
    "Add median markers inside each violin.",
    "Compare distribution shapes side by side.",
  ],
  distribution: [
    "Draw axes for the distribution plot.",
    "Build histogram bars across value bins.",
    "Overlay a smooth density curve.",
    "Mark the distribution mean.",
    "Read shape, centre, and spread at once.",
  ],
  heatmap: [
    "Lay out a row-by-column matrix grid.",
    "Colour each cell by its measured intensity.",
    "Add row and column context labels.",
    "Highlight a coherent high-intensity block.",
    "Add a colour scale for the heatmap.",
  ],
  linear_projection: [
    "A sample cloud varies in three dimensions.",
    "Define a flat two-dimensional projection plane.",
    "Drop each sample onto the plane.",
    "Collect the projected score coordinates.",
    "The compressed 2D scores preserve key structure.",
  ],
  spectral_map: [
    "Lay out the spatial pixel grid of a spectral image.",
    "Colour each pixel by its spectral intensity.",
    "Select one spatial pixel of interest.",
    "Extract that pixel’s full spectrum.",
    "Link spatial structure to spectral features.",
  ],
  combine: [
    "Start with one figure panel.",
    "Split the canvas into two panels.",
    "Add a third complementary panel.",
    "Arrange four panels into a calm grid.",
    "Populate each panel with a different chart.",
  ],
};

type Mode = ExploreStatsPlotMode;

interface Pt {
  readonly x: number;
  readonly y: number;
}

function baseSpectrum(u: number): number {
  return (
    0.18 +
    gaussian(u, 0.22, 0.055, 0.42) +
    gaussian(u, 0.48, 0.04, 0.72) +
    gaussian(u, 0.56, 0.032, 0.36) +
    gaussian(u, 0.78, 0.06, 0.52)
  );
}

const AX0 = 54;
const AX1 = 546;
const AY0 = 42;
const AY1 = 176;

function Axes({
  x0 = AX0,
  y0 = AY0,
  x1 = AX1,
  y1 = AY1,
}: {
  x0?: number;
  y0?: number;
  x1?: number;
  y1?: number;
}) {
  return (
    <g>
      <line x1={x0} y1={y1} x2={x1} y2={y1} stroke="var(--border)" />
      <line x1={x0} y1={y0} x2={x0} y2={y1} stroke="var(--border)" />
    </g>
  );
}

function mapPoint(pt: Pt, cx: number, cy: number, sx: number, sy: number): Pt {
  return { x: cx + pt.x * sx, y: cy - pt.y * sy };
}

const PCA_POINTS: readonly Pt[] = [
  { x: -0.82, y: -0.4 },
  { x: -0.68, y: -0.18 },
  { x: -0.54, y: -0.48 },
  { x: -0.38, y: -0.1 },
  { x: -0.22, y: -0.34 },
  { x: -0.06, y: 0.02 },
  { x: 0.12, y: -0.12 },
  { x: 0.28, y: 0.18 },
  { x: 0.44, y: -0.02 },
  { x: 0.6, y: 0.28 },
  { x: 0.76, y: 0.12 },
  { x: 0.88, y: 0.4 },
];

const KMEANS_CLUSTERS = [
  [
    { x: 140, y: 78 },
    { x: 168, y: 94 },
    { x: 190, y: 70 },
    { x: 156, y: 112 },
    { x: 202, y: 104 },
  ],
  [
    { x: 406, y: 88 },
    { x: 438, y: 74 },
    { x: 462, y: 98 },
    { x: 424, y: 112 },
    { x: 448, y: 122 },
  ],
  [
    { x: 272, y: 126 },
    { x: 300, y: 140 },
    { x: 326, y: 118 },
    { x: 286, y: 154 },
    { x: 320, y: 158 },
  ],
] as const;
const KMEANS_START = [
  { x: 126, y: 146 },
  { x: 330, y: 72 },
  { x: 478, y: 150 },
] as const;
const KMEANS_TARGET = [
  { x: 171, y: 92 },
  { x: 436, y: 99 },
  { x: 301, y: 139 },
] as const;

const CORR_SIZE = 8;
const CORR_MATRIX = Array.from({ length: CORR_SIZE }, (_, i) =>
  Array.from({ length: CORR_SIZE }, (_, j) => {
    if (i === j) return 1;
    const dist = Math.abs(i - j);
    const strong = (i <= 2 && j <= 2) || (i >= 5 && j >= 5) ? 0.62 : 0.22;
    return strong * Math.exp(-Math.pow(dist / 2.4, 2)) - 0.08 * Math.abs(Math.sin(i * 1.3 + j));
  }),
);

const SNR_NOISE = 0.055;
const SNR_PEAK = 0.72;
const SNR_CURVE = US.map(
  (u) =>
    0.2 +
    SNR_PEAK * Math.exp(-Math.pow((u - 0.54) / 0.045, 2)) +
    SNR_NOISE * (0.6 * Math.sin(u * 51) + 0.4 * Math.cos(u * 77)),
);
const SNR_PEAK_INDEX = 35;
const SNR_PEAK_VALUE = SNR_CURVE[SNR_PEAK_INDEX] ?? 0.9;
const SNR_BASE_VALUE = 0.2;

const DESCRIBE_BARS = [0.07, 0.16, 0.3, 0.46, 0.58, 0.44, 0.3, 0.17, 0.08];
const DESCRIBE_MEAN = 4.52;
const DESCRIBE_MEDIAN = 4.5;
const DESCRIBE_Q1 = 2.85;
const DESCRIBE_Q3 = 6.15;

const GROUP_DATA = [
  { center: 170, points: [0.2, 0.44, 0.36, 0.62, 0.52, 0.3, 0.48], color: "var(--block-stats)" },
  { center: 300, points: [0.42, 0.6, 0.52, 0.76, 0.66, 0.5, 0.7], color: "var(--primary)" },
  { center: 430, points: [0.58, 0.82, 0.7, 0.9, 0.78, 0.66, 0.84], color: "var(--block-select)" },
] as const;

const RANK_VALUES = [
  { group: "A", value: 0.18 },
  { group: "B", value: 0.62 },
  { group: "A", value: 0.44 },
  { group: "B", value: 0.82 },
  { group: "A", value: 0.3 },
  { group: "B", value: 0.5 },
  { group: "A", value: 0.72 },
  { group: "B", value: 0.26 },
] as const;
const RANK_ORDER = RANK_VALUES.map((item, idx) => ({ ...item, idx }))
  .sort((a, b) => a.value - b.value)
  .map((item) => item.idx);
const RANK_SUMS = {
  A: RANK_VALUES.reduce(
    (sum, item, idx) => sum + (item.group === "A" ? RANK_ORDER.indexOf(idx) + 1 : 0),
    0,
  ),
  B: RANK_VALUES.reduce(
    (sum, item, idx) => sum + (item.group === "B" ? RANK_ORDER.indexOf(idx) + 1 : 0),
    0,
  ),
};

const STATS_CORR_POINTS: readonly Pt[] = [
  { x: -0.82, y: -0.68 },
  { x: -0.68, y: -0.42 },
  { x: -0.56, y: -0.6 },
  { x: -0.42, y: -0.22 },
  { x: -0.3, y: -0.38 },
  { x: -0.16, y: -0.02 },
  { x: -0.02, y: -0.18 },
  { x: 0.12, y: 0.16 },
  { x: 0.26, y: 0.04 },
  { x: 0.38, y: 0.36 },
  { x: 0.52, y: 0.22 },
  { x: 0.64, y: 0.52 },
  { x: 0.8, y: 0.38 },
  { x: 0.88, y: 0.62 },
];

const SPECTRA_SHAPES = Array.from({ length: 5 }, (_, idx) => {
  const scale = 0.75 + idx * 0.13;
  const offset = idx * 0.06;
  return US.map((u) => baseSpectrum(u) * scale + offset);
});

const LINE_SERIES_A = US.map((u) => 0.3 + 0.36 * Math.sin(u * Math.PI * 2.1) * Math.exp(-u * 1.2));
const LINE_SERIES_B = US.map(
  (u) => 0.32 + 0.28 * Math.cos(u * Math.PI * 1.6 + 0.4) * Math.exp(-u * 0.9),
);
const DISTRIBUTION_BARS = [0.08, 0.18, 0.32, 0.5, 0.66, 0.78, 0.66, 0.48, 0.3, 0.14];
const HEATMAP_ROWS = 5;
const HEATMAP_COLS = 6;
const HEATMAP_VALUES = Array.from({ length: HEATMAP_ROWS }, (_, r) =>
  Array.from(
    { length: HEATMAP_COLS },
    (_, c) =>
      0.16 +
      0.7 * Math.abs(Math.sin(r * 0.9 + c * 0.7)) * (0.6 + 0.4 * Math.cos(c * 0.8 - r * 0.5)),
  ),
);
const MAP_ROWS = 5;
const MAP_COLS = 6;
const MAP_VALUES = Array.from({ length: MAP_ROWS }, (_, r) =>
  Array.from(
    { length: MAP_COLS },
    (_, c) => 0.15 + 0.75 * Math.abs(Math.sin(c * 0.9 + 0.4) * Math.cos(r * 0.8 - 0.3)),
  ),
);

const scenes: Record<Mode, AnimationScene> = {
  pca: ({ step, p, label }) => {
    const centerT = stepT(step, p, 1);
    const rotT = stepT(step, p, 2);
    const projT = stepT(step, p, 3);
    const showProj = step >= 4;
    const cx = 300;
    const cy = 110;
    const sx = 215;
    const sy = 62;
    const angle = lerp(0, -0.56, rotT);
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    return (
      <g data-explore-scene="pca">
        <Axes x0={44} y0={36} x1={556} y1={192} />
        <line
          x1={cx}
          y1={AY0}
          x2={cx}
          y2={AY1}
          stroke="var(--border)"
          strokeDasharray="3 3"
          opacity={0.5}
        />
        <line
          x1={AX0}
          y1={cy}
          x2={AX1}
          y2={cy}
          stroke="var(--border)"
          strokeDasharray="3 3"
          opacity={0.5}
        />
        {step >= 1 && (
          <g opacity={centerT}>
            <circle
              cx={cx}
              cy={cy}
              r={4}
              fill="none"
              stroke="var(--state-warning)"
              strokeWidth={1.75}
            />
            <line
              x1={cx - 8}
              y1={cy}
              x2={cx + 8}
              y2={cy}
              stroke="var(--state-warning)"
              strokeWidth={1.25}
            />
          </g>
        )}
        {step >= 2 && (
          <g opacity={rotT}>
            <line
              x1={cx - dx * 190}
              y1={cy + dy * 52}
              x2={cx + dx * 190}
              y2={cy - dy * 52}
              stroke="var(--primary)"
              strokeWidth={2.5}
            />
            <line
              x1={cx + dy * 62}
              y1={cy + dx * 178}
              x2={cx - dy * 62}
              y2={cy - dx * 178}
              stroke="var(--state-warning)"
              strokeWidth={1.5}
              strokeDasharray="5 3"
            />
            <text
              x={cx + dx * 190 + 4}
              y={cy - dy * 52 + 4}
              fontSize="12"
              fontWeight={600}
              fill="var(--primary)"
            >
              {/* i18n-ignore */}
              PC1
            </text>
            <text x={cx - dy * 62} y={cy + dx * 178 + 4} fontSize="12" fill="var(--state-warning)">
              {/* i18n-ignore */}
              PC2
            </text>
          </g>
        )}
        {PCA_POINTS.map((pt, idx) => {
          const scaled = { x: pt.x * centerT, y: pt.y * centerT };
          const raw = mapPoint(scaled, cx, cy, sx, sy);
          const dot = (raw.x - cx) * dx + (raw.y - cy) * dy;
          const px = cx + dot * dx;
          const py = cy + dot * dy;
          return (
            <g key={idx}>
              {showProj && (
                <line
                  x1={raw.x}
                  y1={raw.y}
                  x2={lerp(raw.x, px, projT)}
                  y2={lerp(raw.y, py, projT)}
                  stroke="var(--block-explore)"
                  strokeWidth={1}
                  strokeDasharray="2 2"
                  opacity={0.5}
                />
              )}
              <circle
                cx={showProj ? lerp(raw.x, px, projT) : raw.x}
                cy={showProj ? lerp(raw.y, py, projT) : raw.y}
                r={5}
                fill="var(--block-explore)"
                fillOpacity={0.78}
              />
            </g>
          );
        })}
        <text x={552} y={204} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {step === 0
            ? label("raw", "Original variable plane")
            : step === 1
              ? label("mean", "Cloud centred on mean")
              : step === 2
                ? label("rotate", "Axes rotate to maximum variance")
                : step === 3
                  ? label("pc", "PC1 and orthogonal PC2")
                  : label("scores", "PC1 score projection")}
        </text>
      </g>
    );
  },

  kmeans: ({ step, p, label }) => {
    const assignT = stepT(step, p, 1);
    const moveT = stepT(step, p, 2);
    const colors = ["var(--block-explore)", "var(--primary)", "var(--block-select)"];
    return (
      <g data-explore-scene="kmeans">
        <Axes x0={44} y0={36} x1={556} y1={192} />
        {KMEANS_CLUSTERS.flatMap((cluster, cIdx) =>
          cluster.map((pt, idx) => {
            const color = step >= 1 ? (colors[cIdx] ?? "var(--block-explore)") : "var(--surface-2)";
            return (
              <circle
                key={`${cIdx}-${idx}`}
                cx={pt.x}
                cy={pt.y}
                r={5}
                fill={color}
                fillOpacity={step >= 1 ? lerp(0.45, 0.82, assignT) : 0.9}
                stroke="var(--node-border)"
                strokeWidth={1}
              />
            );
          }),
        )}
        {KMEANS_TARGET.map((target, idx) => {
          const start = KMEANS_START[idx] ?? target;
          const cx = lerp(start.x, target.x, moveT);
          const cy = lerp(start.y, target.y, moveT);
          const color = colors[idx] ?? "var(--primary)";
          return (
            <g key={idx}>
              {step >= 4 && (
                <ellipse
                  cx={target.x}
                  cy={target.y}
                  rx={66}
                  ry={46}
                  fill={color}
                  fillOpacity={0.06}
                  stroke={color}
                  strokeDasharray="4 3"
                  opacity={easeOutCubic(p)}
                />
              )}
              <line x1={cx - 8} y1={cy} x2={cx + 8} y2={cy} stroke={color} strokeWidth={2.5} />
              <line x1={cx} y1={cy - 8} x2={cx} y2={cy + 8} stroke={color} strokeWidth={2.5} />
              <circle cx={cx} cy={cy} r={3} fill={color} />
            </g>
          );
        })}
        <text
          x={552}
          y={204}
          textAnchor="end"
          fontSize="12"
          fill={step >= 4 ? "var(--state-done)" : "var(--text-muted)"}
        >
          {step === 0
            ? label("init", "k = 3 starting centroids")
            : step === 1
              ? label("assign", "Assign to nearest centroid")
              : step === 2
                ? label("update", "Centroids move to cluster means")
                : step === 3
                  ? label("refine", "Reassign and refine")
                  : label("converged", "Clusters converged")}
        </text>
      </g>
    );
  },

  hierarchical: ({ step, p, label }) => {
    const leafXs = [130, 175, 220, 265, 335, 380, 425, 470] as const;
    const merges = [
      { x1: 130, y1: 150, x2: 175, y2: 150, y: 132, at: 1 },
      { x1: 220, y1: 150, x2: 265, y2: 150, y: 126, at: 2 },
      { x1: 152.5, y1: 132, x2: 242.5, y2: 126, y: 108, at: 2 },
      { x1: 335, y1: 150, x2: 380, y2: 150, y: 130, at: 3 },
      { x1: 425, y1: 150, x2: 470, y2: 150, y: 122, at: 3 },
      { x1: 357.5, y1: 130, x2: 447.5, y2: 122, y: 100, at: 3 },
      { x1: 197.5, y1: 108, x2: 402.5, y2: 100, y: 64, at: 4 },
    ];
    return (
      <g data-explore-scene="hierarchical">
        <Axes x0={44} y0={42} x1={556} y1={192} />
        <text x={592} y={156} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {label("distance", "distance")}
        </text>
        {leafXs.map((x, idx) => (
          <g key={idx}>
            <line x1={x} y1={150} x2={x} y2={158} stroke="var(--border)" />
            <circle
              cx={x}
              cy={162}
              r={5}
              fill="var(--block-explore)"
              fillOpacity={step >= 4 ? 0.85 : 0.6}
            />
            <text x={x} y={182} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
              {idx + 1}
            </text>
          </g>
        ))}
        {merges.map((merge, idx) => {
          const active = step >= merge.at;
          const partial = step === merge.at ? easeInOutCubic(p) : active ? 1 : 0;
          if (!active) return null;
          const mx = (merge.x1 + merge.x2) / 2;
          return (
            <g key={idx} opacity={partial}>
              <line
                x1={merge.x1}
                y1={merge.y1}
                x2={merge.x1}
                y2={merge.y}
                stroke="var(--block-explore)"
                strokeWidth={2}
              />
              <line
                x1={merge.x2}
                y1={merge.y2}
                x2={merge.x2}
                y2={merge.y}
                stroke="var(--block-explore)"
                strokeWidth={2}
              />
              <line
                x1={merge.x1}
                y1={merge.y}
                x2={merge.x2}
                y2={merge.y}
                stroke="var(--block-explore)"
                strokeWidth={2}
              />
              <line
                x1={mx}
                y1={merge.y}
                x2={mx}
                y2={merge.y}
                stroke="var(--block-explore)"
                strokeWidth={2}
              />
            </g>
          );
        })}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <line
              x1={100}
              y1={94}
              x2={510}
              y2={94}
              stroke="var(--state-done)"
              strokeWidth={1.75}
              strokeDasharray="6 4"
            />
            <text
              x={508}
              y={86}
              textAnchor="end"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("cut", "cut → 2 clusters")}
            </text>
          </g>
        )}
        <text x={92} y={204} fontSize="12" fill="var(--text-muted)">
          {step === 0
            ? label("singletons", "Singleton clusters")
            : step === 1
              ? label("first", "Closest pair merged")
              : step === 2
                ? label("next", "Nearest clusters merge")
                : step === 3
                  ? label("tree", "Agglomerative tree grows")
                  : label("cut_done", "Dendrogram cut into clusters")}
        </text>
      </g>
    );
  },

  correlation: ({ step, p, label }) => {
    const filled = step >= 2;
    const x0 = 156;
    const y0 = 40;
    const cell = 36;
    const height = 15;
    const revealCount = step === 1 ? 8 : 64;
    const strongT = stepT(step, p, 3);
    return (
      <g data-explore-scene="correlation">
        <text
          x={x0 + (CORR_SIZE * cell) / 2}
          y={28}
          textAnchor="middle"
          fontSize="12"
          fill="var(--text-muted)"
        >
          {label("axis_x", "Wavenumber band")}
        </text>
        <text
          x={124}
          y={y0 + (CORR_SIZE * height) / 2}
          textAnchor="end"
          fontSize="12"
          fill="var(--text-muted)"
        >
          {label("axis_y", "Wavenumber band")}
        </text>
        {CORR_MATRIX.map((row, r) =>
          row.map((value, c) => {
            if (step === 0) return null;
            const idx = r * CORR_SIZE + c;
            if (idx >= revealCount) return null;
            if (step === 1 && r !== c) return null;
            const isStrong = r !== c && Math.abs(value) > 0.42;
            const isBlock = (r <= 2 && c <= 2 && r !== c) || (r >= 5 && c >= 5 && r !== c);
            const opacity = filled ? Math.max(0.12, Math.min(0.92, Math.abs(value))) : 0.85;
            return (
              <rect
                key={`${r}-${c}`}
                x={x0 + c * cell}
                y={y0 + r * height}
                width={cell - 2}
                height={height - 2}
                rx={2}
                fill={value < 0 ? "var(--state-warning)" : "var(--block-explore)"}
                fillOpacity={opacity}
                stroke={step >= 3 && isBlock ? "var(--state-done)" : "var(--border)"}
                strokeWidth={step >= 3 && isBlock ? 1.5 : 0.5}
                opacity={step >= 3 && !isStrong && !isBlock ? 0.7 : 1}
              />
            );
          }),
        )}
        {step >= 3 && (
          <g opacity={strongT}>
            <rect
              x={x0 - 2}
              y={y0 - 2}
              width={3 * cell + 2}
              height={3 * height + 2}
              rx={4}
              fill="none"
              stroke="var(--state-done)"
              strokeWidth={2}
            />
            <rect
              x={x0 + 5 * cell - 2}
              y={y0 + 5 * height - 2}
              width={3 * cell + 2}
              height={3 * height + 2}
              rx={4}
              fill="none"
              stroke="var(--state-done)"
              strokeWidth={2}
            />
            <text
              x={x0 + CORR_SIZE * cell}
              y={y0 + CORR_SIZE * height + 22}
              textAnchor="end"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("blocks", "Strong correlation blocks")}
            </text>
          </g>
        )}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <rect
              x={470}
              y={52}
              width={14}
              height={80}
              rx={3}
              fill="var(--block-explore)"
              fillOpacity={0.15}
              stroke="var(--border)"
            />
            <rect
              x={470}
              y={52}
              width={14}
              height={40}
              rx={3}
              fill="var(--block-explore)"
              fillOpacity={0.85}
            />
            <text x={492} y={58} fontSize="12" fill="var(--text-muted)">
              +1
            </text>
            <text x={492} y={134} fontSize="12" fill="var(--text-muted)">
              −1
            </text>
          </g>
        )}
      </g>
    );
  },

  integrate: ({ step, p, label }) => {
    const peakStart = 0.2;
    const peakEnd = 0.8;
    const baseline = US.map((u) => 0.16 + 0.06 * u);
    const signal = US.map(
      (u, i) =>
        (baseline[i] ?? 0.16) + gaussian(u, 0.52, 0.065, 0.62) + gaussian(u, 0.36, 0.03, 0.14),
    );
    const baselineT = stepT(step, p, 1);
    const areaT = stepT(step, p, 2);
    const stripT = stepT(step, p, 3);
    const areaVals = US.map((_, i) => Math.max(baseline[i] ?? 0, signal[i] ?? 0));
    const pStart = Math.round(peakStart * (N - 1));
    const pEnd = Math.round(peakEnd * (N - 1));
    const curvePart = areaVals.slice(pStart, pEnd + 1);
    const baselinePart = baseline.slice(pStart, pEnd + 1).reverse();
    const fillD = `${curvePath(curvePart, AX0, AX1, AY0, AY1, 0, 1.15).replace(/^M/, "M")} ${baselinePart
      .map((_, i) => {
        const originalIdx = pEnd - i;
        const x = AX0 + (originalIdx / (N - 1)) * (AX1 - AX0);
        const y = AY1 - ((baseline[originalIdx] ?? 0.16) / 1.15) * (AY1 - AY0);
        return `L${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ")} Z`;
    return (
      <g data-explore-scene="integrate">
        <Axes x0={AX0} y0={AY0} x1={AX1} y1={AY1} />
        <text x={552} y={204} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {label("axis_x", "Wavenumber (cm⁻¹)")}
        </text>
        <path
          d={curvePath(signal, AX0, AX1, AY0, AY1, 0, 1.15)}
          fill="none"
          stroke="var(--block-explore)"
          strokeWidth={2.3}
          strokeLinejoin="round"
        />
        <path
          d={curvePath(baseline, AX0, AX1, AY0, AY1, 0, 1.15)}
          fill="none"
          stroke="var(--state-warning)"
          strokeWidth={step >= 1 ? 2 : 1}
          strokeDasharray={step >= 1 ? undefined : "4 3"}
          opacity={step >= 1 ? 1 : 0.4}
        />
        {step >= 2 && (
          <g opacity={areaT}>
            <path d={fillD} fill="var(--block-explore)" fillOpacity={0.24} stroke="none" />
            <line
              x1={AX0 + peakStart * (AX1 - AX0)}
              y1={AY0}
              x2={AX0 + peakStart * (AX1 - AX0)}
              y2={AY1}
              stroke="var(--state-warning)"
              strokeDasharray="3 3"
              opacity={baselineT}
            />
            <line
              x1={AX0 + peakEnd * (AX1 - AX0)}
              y1={AY0}
              x2={AX0 + peakEnd * (AX1 - AX0)}
              y2={AY1}
              stroke="var(--state-warning)"
              strokeDasharray="3 3"
              opacity={baselineT}
            />
          </g>
        )}
        {step >= 3 &&
          Array.from({ length: 14 }, (_, i) => {
            const u = lerp(peakStart, peakEnd, i / 13);
            const idx = Math.round(u * (N - 1));
            const x = AX0 + u * (AX1 - AX0);
            const yTop = AY1 - ((signal[idx] ?? 0) / 1.15) * (AY1 - AY0);
            const yBot = AY1 - ((baseline[idx] ?? 0.16) / 1.15) * (AY1 - AY0);
            return (
              <line
                key={i}
                x1={x}
                y1={yTop}
                x2={x}
                y2={yBot}
                stroke="var(--block-explore)"
                strokeWidth={1}
                opacity={0.35 * stripT}
              />
            );
          })}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <rect
              x={360}
              y={54}
              width={170}
              height={40}
              rx={5}
              fill="var(--surface)"
              stroke="var(--state-done)"
            />
            <text
              x={445}
              y={72}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("area", "Integrated area")}
            </text>
            <text x={445} y={88} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
              {label("strips", "Σ height × width")}
            </text>
          </g>
        )}
      </g>
    );
  },

  snr: ({ step, p, label }) => {
    const noiseTop = SNR_BASE_VALUE + SNR_NOISE;
    const noiseBottom = SNR_BASE_VALUE - SNR_NOISE;
    const baseT = stepT(step, p, 1);
    const heightT = stepT(step, p, 2);
    const ratioT = stepT(step, p, 3);
    const yBase = AY1 - (SNR_BASE_VALUE / 1.15) * (AY1 - AY0);
    const yPeak = AY1 - (SNR_PEAK_VALUE / 1.15) * (AY1 - AY0);
    const yNoiseTop = AY1 - (noiseTop / 1.15) * (AY1 - AY0);
    const yNoiseBottom = AY1 - (noiseBottom / 1.15) * (AY1 - AY0);
    const peakX = AX0 + (SNR_PEAK_INDEX / (N - 1)) * (AX1 - AX0);
    return (
      <g data-explore-scene="snr">
        <Axes x0={AX0} y0={AY0} x1={AX1} y1={AY1} />
        <path
          d={curvePath(SNR_CURVE, AX0, AX1, AY0, AY1, 0, 1.15)}
          fill="none"
          stroke="var(--state-warning)"
          strokeWidth={2}
          strokeLinejoin="round"
        />
        {step >= 1 && (
          <g opacity={baseT}>
            <rect
              x={AX0}
              y={yNoiseTop}
              width={AX1 - AX0}
              height={Math.max(2, yNoiseBottom - yNoiseTop)}
              fill="var(--state-warning)"
              fillOpacity={0.18}
              stroke="var(--state-warning)"
              strokeDasharray="3 3"
            />
            <text
              x={AX1 - 6}
              y={yNoiseTop - 6}
              textAnchor="end"
              fontSize="12"
              fill="var(--state-warning)"
            >
              {label("noise_band", "Baseline noise band ±σ")}
            </text>
          </g>
        )}
        {step >= 2 && (
          <g opacity={heightT}>
            <line
              x1={peakX}
              y1={yBase}
              x2={peakX}
              y2={lerp(yBase, yPeak, heightT)}
              stroke="var(--primary)"
              strokeWidth={2.5}
            />
            <circle cx={peakX} cy={yPeak} r={4.5} fill="var(--primary)" />
            <text x={peakX + 10} y={yPeak + 4} fontSize="12" fontWeight={600} fill="var(--primary)">
              {label("peak_height", "Peak height")}
            </text>
          </g>
        )}
        {step >= 3 && (
          <g opacity={ratioT}>
            <line
              x1={AX0 + 22}
              y1={yNoiseTop}
              x2={AX0 + 22}
              y2={yNoiseBottom}
              stroke="var(--state-warning)"
              strokeWidth={2}
            />
            <line
              x1={AX0 + 16}
              y1={yNoiseTop}
              x2={AX0 + 28}
              y2={yNoiseTop}
              stroke="var(--state-warning)"
            />
            <line
              x1={AX0 + 16}
              y1={yNoiseBottom}
              x2={AX0 + 28}
              y2={yNoiseBottom}
              stroke="var(--state-warning)"
            />
            <text
              x={AX0 + 34}
              y={(yNoiseTop + yNoiseBottom) / 2 + 4}
              fontSize="12"
              fill="var(--state-warning)"
            >
              {label("noise_label", "noise σ")}
            </text>
          </g>
        )}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <rect
              x={404}
              y={54}
              width={132}
              height={36}
              rx={5}
              fill="var(--surface)"
              stroke="var(--state-done)"
            />
            <text
              x={470}
              y={77}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("snr_value", "SNR ≈ 18")}
            </text>
          </g>
        )}
      </g>
    );
  },

  describe: ({ step, p, label }) => {
    const meanX = AX0 + (DESCRIBE_MEAN / (DESCRIBE_BARS.length + 0.5)) * (AX1 - AX0);
    const medianX = AX0 + (DESCRIBE_MEDIAN / (DESCRIBE_BARS.length + 0.5)) * (AX1 - AX0);
    const q1X = AX0 + (DESCRIBE_Q1 / (DESCRIBE_BARS.length + 0.5)) * (AX1 - AX0);
    const q3X = AX0 + (DESCRIBE_Q3 / (DESCRIBE_BARS.length + 0.5)) * (AX1 - AX0);
    const barT = stepT(step, p, 0);
    return (
      <g data-explore-scene="describe">
        <Axes x0={AX0} y0={AY0} x1={AX1} y1={AY1} />
        {DESCRIBE_BARS.map((height, idx) => {
          const barW = (AX1 - AX0) / DESCRIBE_BARS.length;
          const x = AX0 + idx * barW;
          const h = height * (AY1 - AY0) * lerp(0.25, 1, barT);
          return (
            <rect
              key={idx}
              x={x + 4}
              y={AY1 - h}
              width={barW - 8}
              height={h}
              rx={2}
              fill="var(--block-stats)"
              fillOpacity={0.55}
              stroke="var(--border)"
            />
          );
        })}
        {step >= 1 && (
          <g opacity={easeOutCubic(p)}>
            <line
              x1={meanX}
              y1={AY0 + 8}
              x2={meanX}
              y2={AY1}
              stroke="var(--primary)"
              strokeWidth={2.25}
            />
            <text
              x={meanX}
              y={AY0 + 4}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--primary)"
            >
              {label("mean", "mean")}
            </text>
          </g>
        )}
        {step >= 2 && (
          <g opacity={easeOutCubic(p)}>
            <line
              x1={medianX}
              y1={AY0 + 8}
              x2={medianX}
              y2={AY1}
              stroke="var(--state-done)"
              strokeWidth={2.25}
              strokeDasharray="5 3"
            />
            <text
              x={medianX}
              y={AY0 + 20}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("median", "median")}
            </text>
            <line
              x1={q1X}
              y1={AY1 - 22}
              x2={q1X}
              y2={AY1}
              stroke="var(--state-warning)"
              strokeWidth={1.5}
            />
            <line
              x1={q3X}
              y1={AY1 - 22}
              x2={q3X}
              y2={AY1}
              stroke="var(--state-warning)"
              strokeWidth={1.5}
            />
          </g>
        )}
        {step >= 3 && (
          <g opacity={easeOutCubic(p)}>
            <rect
              x={q1X}
              y={AY1 - 12}
              width={Math.max(2, q3X - q1X)}
              height={10}
              rx={2}
              fill="var(--state-warning)"
              fillOpacity={0.22}
              stroke="var(--state-warning)"
            />
            <line
              x1={AX0}
              y1={AY1 - 7}
              x2={AX1}
              y2={AY1 - 7}
              stroke="var(--state-warning)"
              strokeWidth={1}
              strokeDasharray="2 2"
              opacity={0.4}
            />
          </g>
        )}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <rect
              x={376}
              y={52}
              width={160}
              height={40}
              rx={5}
              fill="var(--surface)"
              stroke="var(--border)"
            />
            <text x={456} y={68} textAnchor="middle" fontSize="12" fill="var(--text)">
              {label("summary", "mean • median • IQR")}
            </text>
            <text x={456} y={84} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
              {label("spread", "centre and spread")}
            </text>
          </g>
        )}
      </g>
    );
  },

  normality: ({ step, p, label }) => {
    const bars = [0.08, 0.18, 0.34, 0.58, 0.76, 0.9, 0.74, 0.52, 0.3, 0.14];
    const histX = 70;
    const histW = 230;
    const histBottom = 164;
    const histTop = 48;
    const qqX = 350;
    const qqY = 48;
    const qqW = 190;
    const qqH = 118;
    const qqT = stepT(step, p, 3);
    return (
      <g data-explore-scene="normality">
        <line
          x1={histX}
          y1={histBottom}
          x2={histX + histW}
          y2={histBottom}
          stroke="var(--border)"
        />
        <line x1={histX} y1={histTop} x2={histX} y2={histBottom} stroke="var(--border)" />
        <text
          x={histX + histW / 2}
          y={42}
          textAnchor="middle"
          fontSize="12"
          fill="var(--text-muted)"
        >
          {label("hist", "Histogram + normal curve")}
        </text>
        {bars.map((height, idx) => {
          const barW = histW / bars.length;
          const h = height * (histBottom - histTop) * (step === 0 ? 1 : 1);
          return (
            <rect
              key={idx}
              x={histX + idx * barW + 2}
              y={histBottom - h}
              width={barW - 4}
              height={h}
              rx={2}
              fill="var(--block-stats)"
              fillOpacity={0.55}
            />
          );
        })}
        {step >= 1 && (
          <path
            d={`M${(histX + 4).toFixed(1)},${histBottom - 6} C${histX + histW * 0.3},${histTop - 8} ${histX + histW * 0.7},${histTop - 8} ${histX + histW - 4},${histBottom - 6}`}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={2.2}
            opacity={easeOutCubic(p)}
          />
        )}
        {step >= 2 && (
          <g opacity={easeOutCubic(p)}>
            <line x1={qqX} y1={qqY + qqH} x2={qqX + qqW} y2={qqY + qqH} stroke="var(--border)" />
            <line x1={qqX} y1={qqY} x2={qqX} y2={qqY + qqH} stroke="var(--border)" />
            <line
              x1={qqX + 8}
              y1={qqY + qqH - 8}
              x2={qqX + qqW - 8}
              y2={qqY + 8}
              stroke="var(--state-warning)"
              strokeWidth={1.75}
              strokeDasharray="5 3"
            />
            <text
              x={qqX + qqW / 2}
              y={42}
              textAnchor="middle"
              fontSize="12"
              fill="var(--text-muted)"
            >
              {label("qq", "Q–Q check")}
            </text>
          </g>
        )}
        {step >= 3 &&
          Array.from({ length: 12 }, (_, i) => {
            const f = (i + 0.5) / 12;
            const x = qqX + 12 + f * (qqW - 24);
            const y = qqY + qqH - 12 - f * (qqH - 24) + Math.sin(i * 1.8) * 5;
            return (
              <circle
                key={i}
                cx={x}
                cy={lerp(qqY + qqH - 12, y, qqT)}
                r={3.5}
                fill="var(--block-stats)"
                fillOpacity={0.8}
              />
            );
          })}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <rect
              x={qqX + 8}
              y={172}
              width={qqW - 16}
              height={24}
              rx={4}
              fill="var(--state-done)"
              fillOpacity={0.14}
              stroke="var(--state-done)"
            />
            <text
              x={qqX + qqW / 2}
              y={188}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("near_normal", "Points follow the line → normal")}
            </text>
          </g>
        )}
      </g>
    );
  },

  group_tests: ({ step, p, label }) => {
    const groupT = stepT(step, p, 1);
    const statT = stepT(step, p, 2);
    const pT = stepT(step, p, 3);
    return (
      <g data-explore-scene="group_tests">
        <Axes x0={AX0} y0={AY0} x1={AX1} y1={AY1} />
        {GROUP_DATA.map((group, gIdx) => {
          const n = group.points.length;
          return (
            <g key={gIdx}>
              {step >= 1 && (
                <g opacity={groupT}>
                  <ellipse
                    cx={group.center}
                    cy={126}
                    rx={38}
                    ry={54}
                    fill={group.color}
                    fillOpacity={0.08}
                    stroke={group.color}
                    strokeDasharray="4 3"
                  />
                </g>
              )}
              {group.points.map((value, idx) => {
                const x = group.center + ((idx - (n - 1) / 2) / n) * 52 + Math.sin(idx * 2.3) * 5;
                const y = AY1 - value * 110;
                return (
                  <circle
                    key={idx}
                    cx={x}
                    cy={y}
                    r={5}
                    fill={group.color}
                    fillOpacity={0.75}
                    stroke="var(--surface)"
                    strokeWidth={1}
                  />
                );
              })}
              {step >= 1 && (
                <g opacity={groupT}>
                  <line
                    x1={group.center - 36}
                    y1={126}
                    x2={group.center + 36}
                    y2={126}
                    stroke={group.color}
                    strokeWidth={2.25}
                  />
                  <text
                    x={group.center}
                    y={190}
                    textAnchor="middle"
                    fontSize="12"
                    fill={group.color}
                  >
                    {label("group", "Group {{n}}").replace("{{n}}", String(gIdx + 1))}
                  </text>
                </g>
              )}
            </g>
          );
        })}
        {step >= 2 && (
          <g opacity={statT}>
            <line
              x1={170}
              y1={56}
              x2={300}
              y2={56}
              stroke="var(--state-warning)"
              strokeWidth={1.75}
            />
            <line
              x1={170}
              y1={50}
              x2={170}
              y2={62}
              stroke="var(--state-warning)"
              strokeWidth={1.75}
            />
            <line
              x1={300}
              y1={50}
              x2={300}
              y2={62}
              stroke="var(--state-warning)"
              strokeWidth={1.75}
            />
            <text
              x={235}
              y={48}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-warning)"
            >
              {label("difference", "Group difference")}
            </text>
          </g>
        )}
        {step >= 3 && (
          <g opacity={pT}>
            <rect
              x={376}
              y={52}
              width={158}
              height={68}
              rx={5}
              fill="var(--surface)"
              stroke="var(--border)"
            />
            <text x={455} y={72} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
              {label("statistic", "Test statistic")}
            </text>
            <rect x={398} y={84} width={114} height={12} rx={3} fill="var(--surface-2)" />
            <rect
              x={398}
              y={84}
              width={86}
              height={12}
              rx={3}
              fill="var(--block-stats)"
              fillOpacity={0.8}
            />
          </g>
        )}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <text
              x={455}
              y={144}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("pvalue", "p < 0.05 → significant")}
            </text>
          </g>
        )}
      </g>
    );
  },

  rank_tests: ({ step, p, label }) => {
    const sortT = stepT(step, p, 1);
    const rankT = stepT(step, p, 2);
    const sumT = stepT(step, p, 3);
    const y = 92;
    return (
      <g data-explore-scene="rank_tests">
        <Axes x0={AX0} y0={AY0} x1={AX1} y1={178} />
        <text x={AX1} y={36} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {label("values", "Raw values → sorted ranks")}
        </text>
        {RANK_VALUES.map((item, idx) => {
          const sortedRank = RANK_ORDER.indexOf(idx);
          const x = lerp(AX0 + 30 + idx * 58, AX0 + 30 + sortedRank * 58, sortT);
          const color = item.group === "A" ? "var(--block-stats)" : "var(--block-select)";
          return (
            <g key={idx}>
              <circle
                cx={x}
                cy={y - item.value * 60}
                r={6}
                fill={color}
                fillOpacity={0.82}
                stroke="var(--surface)"
                strokeWidth={1}
              />
              {step >= 2 && (
                <text
                  x={x}
                  y={y - item.value * 60 + 22}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight={600}
                  fill={color}
                  opacity={rankT}
                >
                  {sortedRank + 1}
                </text>
              )}
            </g>
          );
        })}
        <line x1={AX0 + 16} y1={y + 26} x2={AX1 - 12} y2={y + 26} stroke="var(--border)" />
        {step >= 3 && (
          <g opacity={sumT}>
            <rect
              x={180}
              y={142}
              width={(RANK_SUMS.A / 36) * 130}
              height={18}
              rx={3}
              fill="var(--block-stats)"
              fillOpacity={0.75}
            />
            <text x={168} y={156} textAnchor="end" fontSize="12" fill="var(--block-stats)">
              {label("sum_a", "Rank sum A")} = {RANK_SUMS.A}
            </text>
            <rect
              x={180}
              y={166}
              width={(RANK_SUMS.B / 36) * 130}
              height={18}
              rx={3}
              fill="var(--block-select)"
              fillOpacity={0.75}
            />
            <text x={168} y={180} textAnchor="end" fontSize="12" fill="var(--block-select)">
              {label("sum_b", "Rank sum B")} = {RANK_SUMS.B}
            </text>
          </g>
        )}
        {step === 4 && (
          <text
            x={530}
            y={156}
            textAnchor="end"
            fontSize="12"
            fontWeight={600}
            fill="var(--state-done)"
          >
            {label("compared", "Compare rank sums")}
          </text>
        )}
      </g>
    );
  },

  "stats.correlation": ({ step, p, label }) => {
    const cx = 300;
    const cy = 110;
    const sx = 210;
    const sy = 66;
    const meanT = stepT(step, p, 1);
    const lineT = stepT(step, p, 2);
    const rT = stepT(step, p, 3);
    return (
      <g data-explore-scene="stats.correlation">
        <Axes x0={AX0} y0={AY0} x1={AX1} y1={AY1} />
        <line
          x1={cx}
          y1={AY0}
          x2={cx}
          y2={AY1}
          stroke="var(--border)"
          strokeDasharray="3 3"
          opacity={step >= 1 ? meanT : 0.25}
        />
        <line
          x1={AX0}
          y1={cy}
          x2={AX1}
          y2={cy}
          stroke="var(--border)"
          strokeDasharray="3 3"
          opacity={step >= 1 ? meanT : 0.25}
        />
        {STATS_CORR_POINTS.map((pt, idx) => {
          const mapped = mapPoint(pt, cx, cy, sx, sy);
          return (
            <circle
              key={idx}
              cx={mapped.x}
              cy={mapped.y}
              r={5}
              fill="var(--block-stats)"
              fillOpacity={0.75}
            />
          );
        })}
        {step >= 2 && (
          <line
            x1={cx - 188}
            y1={cy + 58}
            x2={lerp(cx - 188, cx + 188, lineT)}
            y2={lerp(cy + 58, cy - 58, lineT)}
            stroke="var(--primary)"
            strokeWidth={2.4}
          />
        )}
        {step === 4 && (
          <g opacity={rT}>
            <rect
              x={408}
              y={52}
              width={126}
              height={34}
              rx={5}
              fill="var(--surface)"
              stroke="var(--state-done)"
            />
            <text
              x={471}
              y={74}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("r_value", "r = 0.92")}
            </text>
          </g>
        )}
        <text x={552} y={204} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {step === 0
            ? label("scatter", "Paired measurements")
            : step === 1
              ? label("means", "Mean of each variable")
              : step === 2
                ? label("trend", "Linear trend fit")
                : step === 3
                  ? label("slope", "Positive slope")
                  : label("strength", "Strength and direction")}
        </text>
      </g>
    );
  },

  spectra: ({ step, p, label }) => {
    const visible = step === 0 ? 0 : step === 1 ? 2 : 5;
    return (
      <g data-explore-scene="spectra">
        <Axes x0={AX0} y0={AY0} x1={AX1} y1={AY1} />
        <text x={AX1} y={204} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {label("axis_x", "Wavenumber (cm⁻¹)")}
        </text>
        <text x={30} y={AY0 + 12} fontSize="12" fill="var(--text-muted)">
          {label("axis_y", "Absorbance")}
        </text>
        {SPECTRA_SHAPES.slice(0, visible).map((shape, idx) => (
          <path
            key={idx}
            d={curvePath(shape, AX0, AX1, AY0, AY1, 0, 1.3)}
            fill="none"
            stroke={
              step >= 3 && idx === 2
                ? "var(--primary)"
                : idx === 4
                  ? "var(--block-select)"
                  : "var(--block-explore)"
            }
            strokeWidth={step >= 3 && idx === 2 ? 2.8 : 1.5}
            strokeOpacity={step >= 3 && idx !== 2 ? 0.45 : 0.78}
            strokeLinejoin="round"
            opacity={
              step >= 1 && idx >= (step === 1 ? 2 : 0) ? easeOutCubic(step === 1 ? p : 1) : 1
            }
          />
        ))}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <rect
              x={408}
              y={52}
              width={126}
              height={44}
              rx={4}
              fill="var(--surface)"
              stroke="var(--border)"
            />
            <line x1={418} y1={66} x2={444} y2={66} stroke="var(--primary)" strokeWidth={2} />
            <text x={452} y={70} fontSize="12" fill="var(--text-muted)">
              {label("sample", "sample 3")}
            </text>
            <line x1={418} y1={84} x2={444} y2={84} stroke="var(--block-select)" strokeWidth={2} />
            <text x={452} y={88} fontSize="12" fill="var(--text-muted)">
              {label("other", "other samples")}
            </text>
          </g>
        )}
      </g>
    );
  },

  scatter: ({ step, p, label }) => {
    const pts = [
      ...STATS_CORR_POINTS.slice(0, 7).map((pt) => ({ ...pt, group: "A" })),
      ...STATS_CORR_POINTS.slice(7).map((pt) => ({ ...pt, group: "B" })),
    ];
    const cx = 300;
    const cy = 110;
    const sx = 210;
    const sy = 65;
    return (
      <g data-explore-scene="scatter">
        <Axes x0={AX0} y0={AY0} x1={AX1} y1={AY1} />
        <text x={AX1} y={204} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {label("axis_x", "Feature 1")}
        </text>
        {pts.map((pt, idx) => {
          const shows = pt.group === "A" ? step >= 1 : step >= 2;
          if (!shows) return null;
          const mapped = mapPoint(pt, cx, cy, sx, sy);
          const isA = pt.group === "A";
          return (
            <circle
              key={idx}
              cx={mapped.x}
              cy={mapped.y}
              r={5.5}
              fill={
                step >= 3
                  ? isA
                    ? "var(--primary)"
                    : "var(--block-select)"
                  : "var(--block-explore)"
              }
              fillOpacity={0.8}
              stroke="var(--surface)"
              strokeWidth={1}
              opacity={pt.group === "A" ? easeOutCubic(p) : 1}
            />
          );
        })}
        {step >= 4 && (
          <g opacity={easeOutCubic(p)}>
            <line
              x1={cx - 176}
              y1={cy + 50}
              x2={cx + 176}
              y2={cy - 44}
              stroke="var(--state-done)"
              strokeWidth={2}
              strokeDasharray="6 4"
            />
            <rect
              x={408}
              y={52}
              width={126}
              height={40}
              rx={4}
              fill="var(--surface)"
              stroke="var(--border)"
            />
            <circle cx={422} cy={66} r={4} fill="var(--primary)" />
            <text x={432} y={70} fontSize="12" fill="var(--text-muted)">
              {label("group_a", "Group A")}
            </text>
            <rect x={416} y={76} width={8} height={8} rx={2} fill="var(--block-select)" />
            <text x={432} y={84} fontSize="12" fill="var(--text-muted)">
              {label("group_b", "Group B")}
            </text>
          </g>
        )}
      </g>
    );
  },

  line: ({ step, p, label }) => {
    const revealCount =
      step >= 2 ? Math.max(2, Math.round((step >= 3 ? 1 : easeInOutCubic(p)) * (N - 1))) : 0;
    const revealB =
      step >= 3 ? Math.max(2, Math.round((step >= 4 ? 1 : easeInOutCubic(p)) * (N - 1))) : 0;
    return (
      <g data-explore-scene="line">
        <Axes x0={AX0} y0={AY0} x1={AX1} y1={AY1} />
        {step >= 1 && (
          <g opacity={easeOutCubic(p)}>
            {[0, 1, 2, 3].map((row) => {
              const y = lerp(AY1, AY0, row / 4);
              return (
                <line
                  key={row}
                  x1={AX0}
                  y1={y}
                  x2={AX1}
                  y2={y}
                  stroke="var(--border)"
                  strokeWidth={0.75}
                  strokeDasharray="3 5"
                  opacity={0.6}
                />
              );
            })}
          </g>
        )}
        {step >= 2 && (
          <path
            d={curvePath(LINE_SERIES_A.slice(0, revealCount), AX0, AX1, AY0, AY1, 0, 1.1)}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={2.4}
            strokeLinejoin="round"
          />
        )}
        {step >= 3 && (
          <path
            d={curvePath(LINE_SERIES_B.slice(0, revealB), AX0, AX1, AY0, AY1, 0, 1.1)}
            fill="none"
            stroke="var(--block-select)"
            strokeWidth={2}
            strokeDasharray="6 3"
            strokeLinejoin="round"
          />
        )}
        {step === 4 &&
          Array.from({ length: 8 }, (_, i) => {
            const idx = Math.round((i / 7) * (N - 1));
            const x = AX0 + (i / 7) * (AX1 - AX0);
            const y = AY1 - ((LINE_SERIES_A[idx] ?? 0.3) / 1.1) * (AY1 - AY0);
            return (
              <circle
                key={i}
                cx={x}
                cy={y}
                r={4}
                fill="var(--surface)"
                stroke="var(--primary)"
                strokeWidth={2}
                opacity={easeOutCubic(p)}
              />
            );
          })}
        <text x={AX1} y={204} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {step === 0
            ? label("axes", "Chart axes")
            : step === 1
              ? label("grid", "Reference grid")
              : step === 2
                ? label("series_a", "Primary series")
                : step === 3
                  ? label("series_b", "Comparison series")
                  : label("complete", "Completed line chart")}
        </text>
      </g>
    );
  },

  bar: ({ step, p, label }) => {
    const values = [0.42, 0.66, 0.54, 0.88, 0.61, 0.36];
    const maxIdx = 3;
    const barT = stepT(step, p, 1);
    return (
      <g data-explore-scene="bar">
        <Axes x0={AX0} y0={AY0} x1={AX1} y1={AY1} />
        {values.map((value, idx) => {
          const barW = 56;
          const gap = (AX1 - AX0 - values.length * barW) / (values.length + 1);
          const x = AX0 + gap + idx * (barW + gap);
          const h = value * (AY1 - AY0) * barT;
          const isMax = step >= 3 && idx === maxIdx;
          return (
            <g key={idx}>
              <rect
                x={x}
                y={AY1 - h}
                width={barW}
                height={Math.max(2, h)}
                rx={3}
                fill={isMax ? "var(--state-done)" : "var(--block-explore)"}
                fillOpacity={isMax ? 0.88 : 0.6}
                stroke={isMax ? "var(--state-done)" : "var(--border)"}
              />
              {step >= 2 && (
                <text
                  x={x + barW / 2}
                  y={AY1 - h - 6}
                  textAnchor="middle"
                  fontSize="12"
                  fill={isMax ? "var(--state-done)" : "var(--text)"}
                >
                  {value.toFixed(2)}
                </text>
              )}
              <text
                x={x + barW / 2}
                y={AY1 + 18}
                textAnchor="middle"
                fontSize="12"
                fill="var(--text-muted)"
              >
                {label("category", "Cat {{n}}").replace("{{n}}", String(idx + 1))}
              </text>
            </g>
          );
        })}
        {step === 4 && (
          <text
            x={AX1}
            y={34}
            textAnchor="end"
            fontSize="12"
            fontWeight={600}
            fill="var(--state-done)"
          >
            {label("tallest", "Tallest bar highlighted")}
          </text>
        )}
      </g>
    );
  },

  box: ({ step, p, label }) => {
    const boxes = [
      { cx: 174, q1: 140, med: 108, q3: 82, low: 166, high: 56 },
      { cx: 300, q1: 132, med: 98, q3: 70, low: 154, high: 48 },
      { cx: 426, q1: 148, med: 120, q3: 88, low: 172, high: 62 },
    ];
    const boxT = stepT(step, p, 1);
    const medT = stepT(step, p, 2);
    const whiskerT = stepT(step, p, 3);
    return (
      <g data-explore-scene="box">
        <Axes x0={AX0} y0={AY0} x1={AX1} y1={AY1} />
        {boxes.map((box, idx) => {
          const h = Math.max(2, (box.q1 - box.q3) * boxT);
          return (
            <g key={idx}>
              <rect
                x={box.cx - 36}
                y={box.q3}
                width={72}
                height={h}
                rx={3}
                fill="var(--block-explore)"
                fillOpacity={0.28}
                stroke="var(--block-explore)"
                strokeWidth={1.75}
              />
              {step >= 2 && (
                <line
                  x1={box.cx - 36}
                  y1={box.med}
                  x2={box.cx + 36}
                  y2={box.med}
                  stroke="var(--primary)"
                  strokeWidth={2.5}
                  opacity={medT}
                />
              )}
              {step >= 3 && (
                <g opacity={whiskerT}>
                  <line
                    x1={box.cx}
                    y1={box.q3}
                    x2={box.cx}
                    y2={box.high}
                    stroke="var(--block-explore)"
                    strokeWidth={1.5}
                  />
                  <line
                    x1={box.cx}
                    y1={box.q1}
                    x2={box.cx}
                    y2={box.low}
                    stroke="var(--block-explore)"
                    strokeWidth={1.5}
                  />
                  <line
                    x1={box.cx - 14}
                    y1={box.high}
                    x2={box.cx + 14}
                    y2={box.high}
                    stroke="var(--block-explore)"
                    strokeWidth={1.5}
                  />
                  <line
                    x1={box.cx - 14}
                    y1={box.low}
                    x2={box.cx + 14}
                    y2={box.low}
                    stroke="var(--block-explore)"
                    strokeWidth={1.5}
                  />
                </g>
              )}
              {step === 4 && (
                <g opacity={easeOutCubic(p)}>
                  <circle cx={box.cx} cy={box.high - 16} r={4} fill="var(--state-warning)" />
                  <text
                    x={box.cx}
                    y={190}
                    textAnchor="middle"
                    fontSize="12"
                    fill="var(--text-muted)"
                  >
                    {label("group", "Group {{n}}").replace("{{n}}", String(idx + 1))}
                  </text>
                </g>
              )}
            </g>
          );
        })}
        <text x={AX1} y={34} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {step === 0
            ? label("axes", "Box-plot axes")
            : step === 1
              ? label("boxes", "Interquartile boxes")
              : step === 2
                ? label("median", "Median line")
                : step === 3
                  ? label("whiskers", "Whiskers to range")
                  : label("outliers", "Outliers marked")}
        </text>
      </g>
    );
  },

  violin: ({ step, p, label }) => {
    const centers = [174, 300, 426];
    const density = (offset: number, spread: number) =>
      Array.from({ length: 21 }, (_, i) => {
        const y = 64 + i * 4.8;
        const z = (y - 118 - offset) / spread;
        return Math.exp(-0.5 * z * z);
      });
    const shapes = [density(-8, 26), density(0, 22), density(10, 30)];
    const shapeT = stepT(step, p, 2);
    const medT = stepT(step, p, 3);
    return (
      <g data-explore-scene="violin">
        <Axes x0={AX0} y0={AY0} x1={AX1} y1={AY1} />
        {centers.map((cx, idx) => {
          const vals = shapes[idx] ?? [];
          const width = 58;
          const left = vals
            .map(
              (v, i) =>
                `${i === 0 ? "M" : "L"}${(cx - v * width).toFixed(1)},${(64 + i * 4.8).toFixed(1)}`,
            )
            .join(" ");
          const right = vals
            .map(
              (v, i) =>
                `${i === 0 ? "M" : "L"}${(cx + v * width).toFixed(1)},${(64 + (20 - i) * 4.8).toFixed(1)}`,
            )
            .join(" ");
          const linePath = vals
            .map(
              (v, i) =>
                `${i === 0 ? "M" : "L"}${(cx - v * width).toFixed(1)},${(64 + i * 4.8).toFixed(1)}`,
            )
            .join(" ");
          const mirrorPath = vals
            .map(
              (v, i) =>
                `${i === 0 ? "M" : "L"}${(cx + v * width).toFixed(1)},${(64 + (20 - i) * 4.8).toFixed(1)}`,
            )
            .join(" ");
          return (
            <g key={idx}>
              {step >= 1 && (
                <path
                  d={linePath}
                  fill="none"
                  stroke="var(--block-explore)"
                  strokeWidth={1.5}
                  opacity={easeOutCubic(p)}
                />
              )}
              {step >= 2 && (
                <path
                  d={`${left} ${mirrorPath.replace(/^M/, "L")} Z`}
                  fill="var(--block-explore)"
                  fillOpacity={0.22 * shapeT}
                  stroke="var(--block-explore)"
                  strokeWidth={1.75}
                  opacity={shapeT}
                />
              )}
              {step >= 2 && (
                <path
                  d={right}
                  fill="none"
                  stroke="var(--block-explore)"
                  strokeWidth={1.5}
                  opacity={shapeT}
                />
              )}
              {step >= 3 && (
                <line
                  x1={cx - 16}
                  y1={118 + (idx - 1) * 8}
                  x2={cx + 16}
                  y2={118 + (idx - 1) * 8}
                  stroke="var(--primary)"
                  strokeWidth={2.25}
                  opacity={medT}
                />
              )}
              <text x={cx} y={190} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
                {label("group", "Group {{n}}").replace("{{n}}", String(idx + 1))}
              </text>
            </g>
          );
        })}
        {step === 4 && (
          <text
            x={AX1}
            y={34}
            textAnchor="end"
            fontSize="12"
            fontWeight={600}
            fill="var(--state-done)"
          >
            {label("shapes", "Distribution shapes compared")}
          </text>
        )}
      </g>
    );
  },

  distribution: ({ step, p, label }) => {
    const barT = stepT(step, p, 1);
    const curveT = stepT(step, p, 2);
    const meanT = stepT(step, p, 3);
    const n = DISTRIBUTION_BARS.length;
    const barW = (AX1 - AX0) / n;
    const curveVals = US.map((u) => 0.78 * Math.exp(-Math.pow((u - 0.5) / 0.2, 2)));
    return (
      <g data-explore-scene="distribution">
        <Axes x0={AX0} y0={AY0} x1={AX1} y1={AY1} />
        {DISTRIBUTION_BARS.map((height, idx) => {
          const h = height * (AY1 - AY0) * barT;
          return (
            <rect
              key={idx}
              x={AX0 + idx * barW + 3}
              y={AY1 - h}
              width={barW - 6}
              height={h}
              rx={2}
              fill="var(--block-explore)"
              fillOpacity={0.5}
            />
          );
        })}
        {step >= 2 && (
          <path
            d={curvePath(curveVals, AX0, AX1, AY0, AY1, 0, 1)}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={2.5}
            strokeLinejoin="round"
            opacity={curveT}
          />
        )}
        {step >= 3 && (
          <g opacity={meanT}>
            <line
              x1={AX0 + (AX1 - AX0) * 0.5}
              y1={AY0 + 8}
              x2={AX0 + (AX1 - AX0) * 0.5}
              y2={AY1}
              stroke="var(--state-warning)"
              strokeWidth={2}
              strokeDasharray="5 3"
            />
            <text
              x={AX0 + (AX1 - AX0) * 0.5}
              y={AY0 + 4}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-warning)"
            >
              {label("mean", "mean")}
            </text>
          </g>
        )}
        {step === 4 && (
          <text
            x={AX1}
            y={204}
            textAnchor="end"
            fontSize="12"
            fontWeight={600}
            fill="var(--state-done)"
          >
            {label("complete", "Density and histogram aligned")}
          </text>
        )}
      </g>
    );
  },

  heatmap: ({ step, p, label }) => {
    const x0 = 120;
    const y0 = 46;
    const cellW = 56;
    const cellH = 20;
    const fillT = stepT(step, p, 1);
    return (
      <g data-explore-scene="heatmap">
        <text
          x={x0 + (HEATMAP_COLS * cellW) / 2}
          y={34}
          textAnchor="middle"
          fontSize="12"
          fill="var(--text-muted)"
        >
          {label("axis_x", "Samples")}
        </text>
        <text
          x={92}
          y={y0 + (HEATMAP_ROWS * cellH) / 2}
          textAnchor="end"
          fontSize="12"
          fill="var(--text-muted)"
        >
          {label("axis_y", "Channels")}
        </text>
        {HEATMAP_VALUES.map((row, r) =>
          row.map((value, c) => {
            const isBlock = r >= 1 && r <= 3 && c >= 2 && c <= 4;
            return (
              <rect
                key={`${r}-${c}`}
                x={x0 + c * cellW}
                y={y0 + r * cellH}
                width={cellW - 2}
                height={cellH - 2}
                rx={2}
                fill={isBlock ? "var(--block-explore)" : "var(--primary)"}
                fillOpacity={step === 0 ? 0.06 : lerp(0.08, 0.9, value * fillT)}
                stroke={step >= 3 && isBlock ? "var(--state-done)" : "var(--border)"}
                strokeWidth={step >= 3 && isBlock ? 1.5 : 0.6}
              />
            );
          }),
        )}
        {step >= 2 && (
          <g opacity={easeOutCubic(p)}>
            {Array.from({ length: HEATMAP_COLS }, (_, c) => (
              <text
                key={c}
                x={x0 + c * cellW + cellW / 2}
                y={y0 + HEATMAP_ROWS * cellH + 16}
                textAnchor="middle"
                fontSize="12"
                fill="var(--text-muted)"
              >
                {/* i18n-ignore */}S{c + 1}
              </text>
            ))}
            {Array.from({ length: HEATMAP_ROWS }, (_, r) => (
              <text
                key={r}
                x={x0 - 8}
                y={y0 + r * cellH + 14}
                textAnchor="end"
                fontSize="12"
                fill="var(--text-muted)"
              >
                {/* i18n-ignore */}λ{r + 1}
              </text>
            ))}
          </g>
        )}
        {step >= 3 && (
          <g opacity={easeOutCubic(p)}>
            <rect
              x={x0 + 2 * cellW - 2}
              y={y0 + 1 * cellH - 2}
              width={3 * cellW + 2}
              height={3 * cellH + 2}
              rx={4}
              fill="none"
              stroke="var(--state-done)"
              strokeWidth={2}
            />
          </g>
        )}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <rect
              x={500}
              y={52}
              width={14}
              height={88}
              rx={3}
              fill="var(--block-explore)"
              fillOpacity={0.12}
              stroke="var(--border)"
            />
            <rect
              x={500}
              y={52}
              width={14}
              height={64}
              rx={3}
              fill="var(--block-explore)"
              fillOpacity={0.85}
            />
            <text x={522} y={60} fontSize="12" fill="var(--text-muted)">
              {label("high", "high")}
            </text>
            <text x={522} y={140} fontSize="12" fill="var(--text-muted)">
              {label("low", "low")}
            </text>
          </g>
        )}
      </g>
    );
  },

  linear_projection: ({ step, p, label }) => {
    const cx = 300;
    const cy = 112;
    const cloud = [
      { x: -0.5, y: 0.2, z: 0.4 },
      { x: -0.2, y: -0.3, z: 0.25 },
      { x: 0.1, y: 0.35, z: -0.2 },
      { x: 0.3, y: -0.15, z: 0.35 },
      { x: 0.5, y: 0.28, z: 0.1 },
      { x: -0.36, y: -0.12, z: -0.3 },
      { x: 0.22, y: 0.42, z: 0.18 },
      { x: 0.46, y: -0.34, z: -0.25 },
    ] as const;
    const project = (pt: { x: number; y: number; z: number }) => ({
      x: cx + pt.x * 150 + pt.z * 45,
      y: cy - pt.y * 85 + pt.z * 28,
    });
    const planeT = stepT(step, p, 1);
    const dropT = stepT(step, p, 2);
    const scoreT = stepT(step, p, 3);
    return (
      <g data-explore-scene="linear_projection">
        <line x1={cx} y1={cy} x2={cx + 150} y2={cy + 26} stroke="var(--border)" />
        <line x1={cx} y1={cy} x2={cx - 150} y2={cy + 26} stroke="var(--border)" />
        <line x1={cx} y1={cy} x2={cx} y2={cy - 92} stroke="var(--border)" />
        <text x={cx + 154} y={cy + 30} fontSize="12" fill="var(--text-muted)">
          {/* i18n-ignore */}x
        </text>
        <text x={cx} y={cy - 98} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
          {/* i18n-ignore */}z
        </text>
        {step >= 1 && (
          <g opacity={planeT}>
            <polygon
              points={`${cx - 130},${cy + 68} ${cx + 80},${cy + 18} ${cx + 130},${cy + 60} ${cx - 80},${cy + 104}`}
              fill="var(--block-explore)"
              fillOpacity={0.08}
              stroke="var(--block-explore)"
              strokeDasharray="5 3"
            />
            <text x={cx + 132} y={cy + 66} fontSize="12" fill="var(--block-explore)">
              {label("plane", "projection plane")}
            </text>
          </g>
        )}
        {cloud.map((pt, idx) => {
          const raw = project(pt);
          const planePt = { x: cx + pt.x * 120, y: cy + 56 - pt.y * 48 };
          const shown = { x: lerp(raw.x, planePt.x, scoreT), y: lerp(raw.y, planePt.y, scoreT) };
          return (
            <g key={idx}>
              {step >= 2 && (
                <line
                  x1={raw.x}
                  y1={raw.y}
                  x2={lerp(raw.x, planePt.x, dropT)}
                  y2={lerp(raw.y, planePt.y, dropT)}
                  stroke="var(--block-explore)"
                  strokeWidth={1}
                  strokeDasharray="2 2"
                  opacity={0.5}
                />
              )}
              <circle
                cx={shown.x}
                cy={shown.y}
                r={step >= 3 ? 5 : 4}
                fill={step >= 3 ? "var(--primary)" : "var(--block-explore)"}
                fillOpacity={0.78}
              />
            </g>
          );
        })}
        <text
          x={552}
          y={204}
          textAnchor="end"
          fontSize="12"
          fill={step >= 3 ? "var(--state-done)" : "var(--text-muted)"}
        >
          {step === 0
            ? label("cloud", "3D sample cloud")
            : step === 1
              ? label("plane", "Flat projection plane")
              : step === 2
                ? label("drop", "Samples drop onto the plane")
                : step === 3
                  ? label("scores", "2D score coordinates")
                  : label("compressed", "Structure preserved in 2D")}
        </text>
      </g>
    );
  },

  spectral_map: ({ step, p, label }) => {
    const mapX = 78;
    const mapY = 48;
    const cellW = 36;
    const cellH = 24;
    const selectR = 2;
    const selectC = 3;
    const fillT = stepT(step, p, 1);
    const specT = stepT(step, p, 3);
    const pixelShape = US.map(
      (u) => 0.28 + gaussian(u, 0.3, 0.08, 0.4) + gaussian(u, 0.62, 0.09, 0.55),
    );
    return (
      <g data-explore-scene="spectral_map">
        <text
          x={mapX + (MAP_COLS * cellW) / 2}
          y={34}
          textAnchor="middle"
          fontSize="12"
          fill="var(--text-muted)"
        >
          {label("map", "Spatial map")}
        </text>
        {MAP_VALUES.map((row, r) =>
          row.map((value, c) => {
            const selected = r === selectR && c === selectC;
            return (
              <rect
                key={`${r}-${c}`}
                x={mapX + c * cellW}
                y={mapY + r * cellH}
                width={cellW - 2}
                height={cellH - 2}
                rx={2}
                fill="var(--block-explore)"
                fillOpacity={step === 0 ? 0.08 : lerp(0.1, 0.9, value * fillT)}
                stroke={step >= 2 && selected ? "var(--state-done)" : "var(--border)"}
                strokeWidth={step >= 2 && selected ? 2.5 : 0.7}
              />
            );
          }),
        )}
        {step >= 2 && (
          <g opacity={easeOutCubic(p)}>
            <rect
              x={mapX + selectC * cellW - 1}
              y={mapY + selectR * cellH - 1}
              width={cellW + 2}
              height={cellH + 2}
              rx={3}
              fill="none"
              stroke="var(--state-done)"
              strokeWidth={2}
            />
            <text
              x={mapX + selectC * cellW + cellW / 2}
              y={mapY + MAP_ROWS * cellH + 18}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("pixel", "selected pixel")}
            </text>
          </g>
        )}
        {step >= 3 && (
          <g opacity={specT}>
            <line x1={352} y1={164} x2={548} y2={164} stroke="var(--border)" />
            <line x1={352} y1={62} x2={352} y2={164} stroke="var(--border)" />
            <path
              d={curvePath(pixelShape, 352, 548, 62, 164, 0, 1.2)}
              fill="none"
              stroke="var(--primary)"
              strokeWidth={2.3}
              strokeLinejoin="round"
            />
            <text x={450} y={52} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
              {label("extracted", "Pixel spectrum")}
            </text>
          </g>
        )}
        {step === 4 && (
          <text
            x={548}
            y={204}
            textAnchor="end"
            fontSize="12"
            fontWeight={600}
            fill="var(--state-done)"
          >
            {label("linked", "Spatial → spectral link")}
          </text>
        )}
      </g>
    );
  },

  combine: ({ step, p, label }) => {
    const panels = step === 0 ? 1 : step === 1 ? 2 : step === 2 ? 3 : 4;
    const layouts: Array<Array<{ x: number; y: number; w: number; h: number }>> = [
      [{ x: 74, y: 46, w: 452, h: 132 }],
      [
        { x: 74, y: 46, w: 218, h: 132 },
        { x: 308, y: 46, w: 218, h: 132 },
      ],
      [
        { x: 74, y: 46, w: 140, h: 132 },
        { x: 230, y: 46, w: 140, h: 132 },
        { x: 386, y: 46, w: 140, h: 132 },
      ],
      [
        { x: 74, y: 46, w: 218, h: 60 },
        { x: 308, y: 46, w: 218, h: 60 },
        { x: 74, y: 118, w: 218, h: 60 },
        { x: 308, y: 118, w: 218, h: 60 },
      ],
    ];
    const activeLayout = layouts[step] ?? layouts[4] ?? [];
    return (
      <g data-explore-scene="combine">
        {activeLayout.slice(0, panels).map((panel, idx) => (
          <g key={idx} opacity={step === 0 || idx < panels ? easeOutCubic(p) : 1}>
            <rect
              x={panel.x}
              y={panel.y}
              width={panel.w}
              height={panel.h}
              rx={4}
              fill="var(--surface-2)"
              fillOpacity={0.5}
              stroke="var(--border)"
            />
            {idx === 0 && (
              <path
                d={curvePath(
                  SPECTRA_SHAPES[1] ?? [],
                  panel.x + 8,
                  panel.x + panel.w - 8,
                  panel.y + 8,
                  panel.y + panel.h - 8,
                  0,
                  1.2,
                )}
                fill="none"
                stroke="var(--primary)"
                strokeWidth={1.8}
                strokeLinejoin="round"
              />
            )}
            {idx === 1 && (
              <g>
                {STATS_CORR_POINTS.slice(0, 8).map((pt, j) => (
                  <circle
                    key={j}
                    cx={panel.x + panel.w / 2 + pt.x * (panel.w * 0.34)}
                    cy={panel.y + panel.h / 2 - pt.y * (panel.h * 0.34)}
                    r={3}
                    fill="var(--block-explore)"
                    fillOpacity={0.75}
                  />
                ))}
              </g>
            )}
            {idx === 2 && (
              <g>
                {[0.4, 0.7, 0.5, 0.85, 0.35].map((v, j) => {
                  const barW = (panel.w - 24) / 5;
                  return (
                    <rect
                      key={j}
                      x={panel.x + 12 + j * barW + 3}
                      y={panel.y + panel.h - 10 - v * (panel.h - 26)}
                      width={barW - 6}
                      height={v * (panel.h - 26)}
                      rx={2}
                      fill="var(--block-select)"
                      fillOpacity={0.7}
                    />
                  );
                })}
              </g>
            )}
            {idx === 3 && (
              <g>
                {Array.from({ length: 5 }, (_, r) =>
                  Array.from({ length: 7 }, (_, c) => (
                    <rect
                      key={`${r}-${c}`}
                      x={panel.x + 8 + c * ((panel.w - 16) / 7)}
                      y={panel.y + 8 + r * ((panel.h - 16) / 5)}
                      width={(panel.w - 16) / 7 - 2}
                      height={(panel.h - 16) / 5 - 2}
                      rx={1}
                      fill="var(--block-stats)"
                      fillOpacity={0.15 + 0.7 * Math.abs(Math.sin(r * 0.9 + c * 0.7))}
                    />
                  )),
                )}
              </g>
            )}
            {step >= 3 && (
              <text
                x={panel.x + 10}
                y={panel.y + panel.h - 6}
                fontSize="12"
                fill="var(--text-muted)"
              >
                {label("panel", "Panel {{n}}").replace("{{n}}", String(idx + 1))}
              </text>
            )}
          </g>
        ))}
        <text x={552} y={204} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {step === 0
            ? label("one", "Single panel")
            : step === 1
              ? label("two", "Two panels")
              : step === 2
                ? label("three", "Three panels")
                : step === 3
                  ? label("four", "Four-panel grid")
                  : label("combined", "Combined figure ready")}
        </text>
      </g>
    );
  },
};

export interface ExploreStatsPlotAnimationProps {
  initialMode?: ExploreStatsPlotMode;
  className?: string;
}

export function ExploreStatsPlotAnimation({
  initialMode = "pca",
  className,
}: ExploreStatsPlotAnimationProps) {
  const { t } = useTranslation("learn");
  const mode = initialMode;
  const clock = useAnimationClock({ stepCount: STEP_COUNT, stepDurationMs: 1600 });
  const { step, stepProgress } = clock;
  const titleKey = mode;
  const title = t(`animations.${titleKey}.title`, { defaultValue: TITLES[mode] });
  const captionDefaults = CAPTIONS[mode];
  const caption = t(`animations.${titleKey}.step${step + 1}`, {
    defaultValue: captionDefaults[step] ?? "",
  });
  const label = (key: string, defaultValue: string) =>
    String(t(`animations.${titleKey}.${key}`, { defaultValue }));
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
        data-explore-stats-plot-mode={mode}
        viewBox="0 0 600 220"
        className="block h-auto w-full"
        style={{ fontFamily: "var(--font-ui)" }}
      >
        {Scene({ step, p: stepProgress, label })}
      </svg>
    </AnimationStage>
  );
}
