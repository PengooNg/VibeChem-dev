// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/ModelAnimation.tsx — calm pure SVG calibration-model
// animations: one dedicated 5-step visual for every Model block.
import { useTranslation } from "react-i18next";

import { AnimationStage } from "./AnimationStage";
import {
  type AnimationScene,
  type ModelMethod,
  clamp01,
  easeInOutCubic,
  easeOutCubic,
  lerp,
  stepT,
} from "./types";
import { useAnimationClock } from "./useAnimationClock";

const STEP_COUNT = 5;

const TITLES: Record<ModelMethod, string> = {
  pls: "Partial least squares (PLS)",
  pcr: "Principal component regression (PCR)",
  mlr: "Multiple linear regression (MLR)",
  ridge: "Ridge regression",
  lasso: "Lasso regression",
  elastic_net: "Elastic net",
  plsda: "PLS discriminant analysis (PLS-DA)",
  lda: "Linear discriminant analysis (LDA)",
  pca_lda: "PCA + LDA",
  qda: "Quadratic discriminant analysis (QDA)",
  knn: "k-nearest neighbours (k-NN)",
  simca: "SIMCA class models",
};

const CAPTIONS: Record<ModelMethod, readonly string[]> = {
  pls: [
    "X spectra and Y responses form two separate clouds.",
    "Center both blocks around their means.",
    "Rotate latent axes toward maximum X–Y covariance.",
    "Project each cloud onto its latent score direction.",
    "Latent scores on the two sides line up with strong covariance.",
  ],
  pcr: [
    "X spectra live in a high-dimensional wavelength space.",
    "Fit PCA axes that capture the largest variance in X.",
    "Project samples onto the leading principal component.",
    "Use the PC scores as predictors in a linear regression.",
    "The fitted line predicts Y from compressed X scores.",
  ],
  mlr: [
    "Three informative wavelength bands carry the signal.",
    "Estimate one regression weight per wavelength.",
    "Multiply each band by its fitted weight.",
    "Sum all weighted bands into one prediction.",
    "The prediction matches the reference response.",
  ],
  ridge: [
    "Error contours sit in the two-weight plane.",
    "The unconstrained least-squares optimum lies outside.",
    "Add an L2 circular penalty around the origin.",
    "The circle shrinks weights to the nearest tangent point.",
    "Weights shrink smoothly but stay non-zero.",
  ],
  lasso: [
    "Start from the same error contours in weight space.",
    "The unconstrained optimum needs both weights.",
    "Add an L1 diamond penalty centred on the origin.",
    "The solution hits a diamond corner where one weight is zero.",
    "Lasso produces sparse weights by eliminating channels.",
  ],
  elastic_net: [
    "Error contours favour a point with both weights active.",
    "L1 and L2 penalties are blended into one constraint.",
    "A rounded diamond combines sparse and smooth shrinkage.",
    "The solution sits on a rounded corner, keeping both weights.",
    "Elastic net balances sparsity with correlated predictors.",
  ],
  plsda: [
    "Two classes overlap in the original wavelength space.",
    "Find a latent axis that separates class means.",
    "Project both classes onto the latent score axis.",
    "Place a perpendicular decision boundary between classes.",
    "The decision regions separate the two classes cleanly.",
  ],
  lda: [
    "Two classes have distinct means and spreads.",
    "Mark each class mean and between-class direction.",
    "Measure within-class covariance ellipses.",
    "Choose the projection maximising between / within ratio.",
    "A linear boundary separates the classes in the original space.",
  ],
  pca_lda: [
    "High-dimensional spectra start in a crowded feature space.",
    "PCA finds the two largest-variance directions.",
    "Project samples into the compact PC score plane.",
    "LDA finds the best separating direction in PC space.",
    "A linear boundary classifies samples in the PC plane.",
  ],
  qda: [
    "Two classes have different means and different spreads.",
    "Fit a separate covariance ellipse for each class.",
    "Allow a curved quadratic decision boundary.",
    "Shade the quadratic decision regions.",
    "Samples are assigned by class-specific quadratic distance.",
  ],
  knn: [
    "Place a query sample among labeled neighbours.",
    "Expand a radius around the query point.",
    "Grow the circle until it encloses k = 5 neighbours.",
    "Read the class labels of the five nearest samples.",
    "Majority vote (3 vs 2) assigns the query class.",
  ],
  simca: [
    "Each class has its own compact PCA subspace.",
    "Fit a class A box / ellipsoid around its scores.",
    "Fit an independent class B ellipsoid.",
    "Measure distances of a new sample to each class model.",
    "Accept samples inside an ellipsoid and reject outsiders.",
  ],
};

interface Pt {
  readonly x: number;
  readonly y: number;
}

const PLS_X_POINTS: readonly Pt[] = [
  { x: -0.72, y: -0.42 },
  { x: -0.48, y: -0.12 },
  { x: -0.3, y: 0.22 },
  { x: -0.08, y: -0.46 },
  { x: 0.18, y: 0.08 },
  { x: 0.36, y: 0.34 },
  { x: 0.56, y: -0.18 },
  { x: 0.72, y: 0.42 },
];
const PLS_Y_POINTS: readonly Pt[] = [
  { x: -0.65, y: -0.36 },
  { x: -0.46, y: -0.08 },
  { x: -0.26, y: 0.26 },
  { x: -0.12, y: -0.34 },
  { x: 0.16, y: 0.12 },
  { x: 0.34, y: 0.28 },
  { x: 0.52, y: -0.12 },
  { x: 0.7, y: 0.36 },
];

const CLASS_A_POINTS: readonly Pt[] = [
  { x: -0.62, y: -0.18 },
  { x: -0.5, y: 0.12 },
  { x: -0.74, y: 0.16 },
  { x: -0.36, y: -0.34 },
  { x: -0.56, y: -0.38 },
  { x: -0.28, y: 0.06 },
];
const CLASS_B_POINTS: readonly Pt[] = [
  { x: 0.58, y: 0.16 },
  { x: 0.42, y: 0.34 },
  { x: 0.7, y: 0.36 },
  { x: 0.34, y: -0.12 },
  { x: 0.54, y: -0.24 },
  { x: 0.24, y: 0.18 },
];

const QDA_A_POINTS: readonly Pt[] = [
  { x: -0.62, y: -0.12 },
  { x: -0.5, y: -0.34 },
  { x: -0.72, y: -0.36 },
  { x: -0.44, y: 0.08 },
  { x: -0.36, y: -0.16 },
  { x: -0.58, y: 0.04 },
];
const QDA_B_POINTS: readonly Pt[] = [
  { x: 0.52, y: 0.28 },
  { x: 0.72, y: 0.08 },
  { x: 0.36, y: 0.44 },
  { x: 0.64, y: -0.2 },
  { x: 0.86, y: 0.34 },
  { x: 0.46, y: -0.34 },
];

const KNN_POINTS = [
  { x: 320, y: 96, cls: "A" },
  { x: 404, y: 96, cls: "A" },
  { x: 346, y: 140, cls: "A" },
  { x: 300, y: 132, cls: "B" },
  { x: 396, y: 138, cls: "B" },
  { x: 150, y: 82, cls: "A" },
  { x: 500, y: 92, cls: "B" },
  { x: 210, y: 150, cls: "B" },
  { x: 468, y: 152, cls: "A" },
] as const;
const KNN_QUERY = { x: 360, y: 112 } as const;

const SIMCA_A_POINTS: readonly Pt[] = [
  { x: 170, y: 92 },
  { x: 200, y: 108 },
  { x: 188, y: 82 },
  { x: 162, y: 114 },
  { x: 216, y: 88 },
];
const SIMCA_B_POINTS: readonly Pt[] = [
  { x: 398, y: 118 },
  { x: 428, y: 106 },
  { x: 414, y: 136 },
  { x: 382, y: 126 },
  { x: 438, y: 122 },
];

const RIDGE_OPT = { x: 0.72, y: 0.56 } as const;

function Axes({ x0, y0, x1, y1 }: { x0: number; y0: number; x1: number; y1: number }) {
  return (
    <g>
      <line x1={x0} y1={y1} x2={x1} y2={y1} stroke="var(--border)" />
      <line x1={x0} y1={y0} x2={x0} y2={y1} stroke="var(--border)" />
    </g>
  );
}

function RoundedDiamond({
  cx,
  cy,
  radius,
  round,
}: {
  cx: number;
  cy: number;
  radius: number;
  round: number;
}) {
  const side = radius * Math.SQRT2;
  return (
    <rect
      x={cx - side / 2}
      y={cy - side / 2}
      width={side}
      height={side}
      rx={radius * round}
      fill="var(--state-warning)"
      fillOpacity={0.12}
      stroke="var(--state-warning)"
      strokeWidth={2}
      transform={`rotate(45 ${cx} ${cy})`}
    />
  );
}

const scenes: Record<ModelMethod, AnimationScene> = {
  pls: ({ step, p, label }) => {
    const centerT = stepT(step, p, 1);
    const axisT = stepT(step, p, 2);
    const projT = stepT(step, p, 3);
    const linkT = stepT(step, p, 4);
    const angle = lerp(0, -0.58, axisT);
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const drawPanel = (cx: number, points: readonly Pt[], color: string, panelId: string) => {
      const pts = points.map((pt) => {
        const centered = { x: pt.x * centerT, y: pt.y * centerT };
        return { ...pt, cx: cx + centered.x * 78, cy: 112 - centered.y * 72, centered };
      });
      return (
        <g data-pls-panel={panelId}>
          <rect
            x={cx - 98}
            y={38}
            width={196}
            height={148}
            rx={6}
            fill="var(--surface-2)"
            fillOpacity={0.35}
            stroke="var(--border)"
          />
          {step >= 2 && (
            <line
              x1={cx - dx * 82}
              y1={112 + dy * 82}
              x2={cx + dx * 82}
              y2={112 - dy * 82}
              stroke="var(--block-model)"
              strokeWidth={2}
              strokeDasharray="5 3"
            />
          )}
          {pts.map((pt, idx) => {
            const score = pt.centered.x * dx + pt.centered.y * dy;
            const projX = cx + score * dx * 78;
            const projY = 112 - score * dy * 72;
            return (
              <g key={idx}>
                {step >= 3 && (
                  <line
                    x1={pt.cx}
                    y1={pt.cy}
                    x2={lerp(pt.cx, projX, projT)}
                    y2={lerp(pt.cy, projY, projT)}
                    stroke={color}
                    strokeWidth={1}
                    strokeDasharray="2 2"
                    opacity={0.5}
                  />
                )}
                <circle
                  cx={lerp(pt.cx, projX, projT)}
                  cy={lerp(pt.cy, projY, projT)}
                  r={5}
                  fill={color}
                  fillOpacity={0.75}
                  stroke={step >= 4 && idx === 6 ? "var(--state-done)" : "none"}
                  strokeWidth={2}
                />
              </g>
            );
          })}
          <text x={cx} y={202} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
            {panelId === "x" ? label("x_space", "X spectra") : label("y_space", "Y responses")}
          </text>
        </g>
      );
    };
    return (
      <g data-model-scene="pls">
        {drawPanel(150, PLS_X_POINTS, "var(--block-model)", "x")}
        {drawPanel(450, PLS_Y_POINTS, "var(--primary)", "y")}
        {step >= 4 && (
          <g opacity={linkT}>
            {PLS_X_POINTS.map((_, idx) => {
              const px = PLS_X_POINTS[idx];
              const py = PLS_Y_POINTS[idx];
              if (px === undefined || py === undefined) return null;
              const sx = (px.x * dx + px.y * dy) * dx;
              const sy = (px.x * dx + px.y * dy) * dy;
              const tx = (py.x * dx + py.y * dy) * dx;
              const ty = (py.x * dx + py.y * dy) * dy;
              return (
                <line
                  key={idx}
                  x1={150 + sx * 78}
                  y1={112 - sy * 72}
                  x2={450 + tx * 78}
                  y2={112 - ty * 72}
                  stroke="var(--state-done)"
                  strokeWidth={1.25}
                  strokeDasharray="3 3"
                  opacity={0.55}
                />
              );
            })}
            <text
              x={300}
              y={30}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("covariance", "Latent score 1 ↔ maximum covariance")}
            </text>
          </g>
        )}
      </g>
    );
  },

  pcr: ({ step, p, label }) => {
    const centerT = stepT(step, p, 1);
    const pcT = stepT(step, p, 2);
    const scoreT = stepT(step, p, 3);
    const regT = stepT(step, p, 4);
    const angle = -0.34;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const leftCx = 170;
    const rightCx = 440;
    const ys = [0.18, -0.24, 0.34, -0.04, 0.42, -0.32, 0.06, 0.28];
    return (
      <g data-model-scene="pcr">
        <rect
          x={54}
          y={38}
          width={232}
          height={148}
          rx={6}
          fill="var(--surface-2)"
          fillOpacity={0.35}
          stroke="var(--border)"
        />
        <rect
          x={324}
          y={38}
          width={232}
          height={148}
          rx={6}
          fill="var(--surface-2)"
          fillOpacity={0.35}
          stroke="var(--border)"
        />
        <text x={170} y={30} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
          {label("x_cloud", "Spectra (X)")}
        </text>
        <text x={440} y={30} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
          {label("score_line", "PC1 score vs Y")}
        </text>
        {step >= 1 && (
          <g opacity={centerT}>
            <line x1={70} y1={112} x2={270} y2={112} stroke="var(--border)" strokeDasharray="3 3" />
            <line x1={170} y1={50} x2={170} y2={174} stroke="var(--border)" strokeDasharray="3 3" />
          </g>
        )}
        {PLS_X_POINTS.map((pt, idx) => {
          const cx = pt.x * centerT;
          const cy = pt.y * centerT;
          const score = cx * dx + cy * dy;
          const sx = leftCx + cx * 86;
          const sy = 112 - cy * 68;
          const rx = rightCx + score * 150 * scoreT;
          const ry = 112 - (ys[idx] ?? 0) * 120;
          return (
            <g key={idx}>
              <circle cx={sx} cy={sy} r={5} fill="var(--block-model)" fillOpacity={0.72} />
              {step >= 3 && (
                <g opacity={scoreT}>
                  <line
                    x1={rightCx - 86}
                    y1={ry}
                    x2={rx}
                    y2={ry}
                    stroke="var(--primary)"
                    strokeWidth={0.75}
                    strokeDasharray="2 2"
                    opacity={0.25}
                  />
                  <circle cx={rx} cy={ry} r={5} fill="var(--primary)" fillOpacity={0.78} />
                </g>
              )}
            </g>
          );
        })}
        {step >= 2 && (
          <g opacity={pcT}>
            <line
              x1={leftCx - dx * 98}
              y1={112 + dy * 98}
              x2={leftCx + dx * 98}
              y2={112 - dy * 98}
              stroke="var(--primary)"
              strokeWidth={2}
            />
            <line
              x1={leftCx + dy * 70}
              y1={112 + dx * 78}
              x2={leftCx - dy * 70}
              y2={112 - dx * 78}
              stroke="var(--state-warning)"
              strokeWidth={1.5}
              strokeDasharray="5 3"
            />
            <text x={leftCx + 82} y={76} fontSize="12" fontWeight={600} fill="var(--primary)">
              {/* i18n-ignore */}
              PC1
            </text>
            <text x={leftCx - 66} y={64} fontSize="12" fill="var(--state-warning)">
              {/* i18n-ignore */}
              PC2
            </text>
          </g>
        )}
        {step >= 4 && (
          <g opacity={regT}>
            <line
              x1={rightCx - 86}
              y1={154}
              x2={rightCx + 86}
              y2={66}
              stroke="var(--state-done)"
              strokeWidth={2.2}
            />
            <text
              x={rightCx + 80}
              y={58}
              textAnchor="end"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("fit", "Linear fit on PC1")}
            </text>
          </g>
        )}
      </g>
    );
  },

  mlr: ({ step, p, label }) => {
    const weightT = stepT(step, p, 1);
    const scaleT = stepT(step, p, 2);
    const sumT = stepT(step, p, 3);
    const checkT = stepT(step, p, 4);
    const weights = [0.55, 0.86, 0.4] as const;
    const total = weights.reduce((a, b) => a + b, 0);
    const bandColors = ["var(--block-model)", "var(--primary)", "var(--block-select)"];
    return (
      <g data-model-scene="mlr">
        <text x={54} y={30} fontSize="12" fill="var(--text-muted)">
          {label("bands", "Wavelength bands")}
        </text>
        <text x={396} y={30} fontSize="12" fill="var(--text-muted)">
          {label("prediction", "Weighted prediction")}
        </text>
        {weights.map((w, idx) => {
          const yBase = 78 + idx * 44;
          const amp = lerp(1, w, scaleT);
          const pts = Array.from({ length: 24 }, (_, i) => {
            const u = i / 23;
            const peak = Math.exp(-Math.pow((u - 0.48) / 0.19, 2));
            return {
              x: 54 + u * 170,
              y: yBase - peak * 28 * amp,
            };
          });
          const d = pts
            .map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
            .join(" ");
          return (
            <g key={idx}>
              <line x1={54} y1={yBase + 4} x2={224} y2={yBase + 4} stroke="var(--border)" />
              <path
                d={d}
                fill="none"
                stroke={bandColors[idx] ?? "var(--primary)"}
                strokeWidth={2}
                strokeLinejoin="round"
              />
              <text x={232} y={yBase + 2} fontSize="12" fill="var(--text-muted)">
                {/* i18n-ignore */}x{idx + 1}
              </text>
              {step >= 1 && (
                <g opacity={weightT}>
                  <rect
                    x={270}
                    y={yBase - 10}
                    width={Math.max(4, w * 72)}
                    height={14}
                    rx={3}
                    fill={bandColors[idx] ?? "var(--primary)"}
                    fillOpacity={w * scaleT + 0.15}
                  />
                  <text
                    x={270 + Math.max(4, w * 72) + 8}
                    y={yBase + 3}
                    fontSize="12"
                    fill="var(--text)"
                  >
                    {/* i18n-ignore */}w{idx + 1}={w.toFixed(2)}
                  </text>
                </g>
              )}
              {step >= 2 && (
                <line
                  x1={238}
                  y1={yBase}
                  x2={lerp(238, 396, sumT)}
                  y2={lerp(yBase, 128, sumT)}
                  stroke="var(--text-muted)"
                  strokeWidth={1.25}
                  strokeDasharray="4 3"
                  opacity={0.65}
                />
              )}
            </g>
          );
        })}
        {step >= 3 && (
          <g opacity={sumT}>
            <line x1={432} y1={184} x2={544} y2={184} stroke="var(--border)" />
            <rect
              x={452}
              y={184 - 116 * (total / 1.9)}
              width={48}
              height={116 * (total / 1.9)}
              rx={3}
              fill="var(--block-model)"
              fillOpacity={0.8}
            />
            <text
              x={476}
              y={184 - 116 * (total / 1.9) - 6}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--block-model)"
            >
              {/* i18n-ignore */}ŷ
            </text>
          </g>
        )}
        {step === 4 && (
          <g opacity={checkT}>
            <line
              x1={432}
              y1={134}
              x2={544}
              y2={134}
              stroke="var(--state-done)"
              strokeWidth={2}
              strokeDasharray="5 3"
            />
            <text
              x={488}
              y={126}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("reference", "Reference y")}
            </text>
            <text x={488} y={204} textAnchor="middle" fontSize="12" fill="var(--state-done)">
              {label("matched", "Prediction matches")}
            </text>
          </g>
        )}
      </g>
    );
  },

  ridge: ({ step, p, label }) => {
    const cx = 250;
    const cy = 112;
    const radiusT =
      step === 0
        ? 0
        : step === 1
          ? 0
          : step === 2
            ? 0.68
            : step === 3
              ? lerp(0.68, 0.4, easeInOutCubic(p))
              : 0.4;
    const radius = radiusT * 100;
    const optX = cx + RIDGE_OPT.x * 86;
    const optY = cy - RIDGE_OPT.y * 70;
    const ux = RIDGE_OPT.x / Math.hypot(RIDGE_OPT.x, RIDGE_OPT.y);
    const uy = RIDGE_OPT.y / Math.hypot(RIDGE_OPT.x, RIDGE_OPT.y);
    const solX = cx + ux * radius;
    const solY = cy - uy * radius;
    const barT = stepT(step, p, 4);
    const wLen = lerp(1, 0.5, clamp01(1 - radiusT));
    return (
      <g data-model-scene="ridge">
        <Axes x0={110} y0={38} x1={400} y1={190} />
        <line x1={110} y1={cy} x2={400} y2={cy} stroke="var(--border)" strokeDasharray="3 3" />
        <line x1={cx} y1={38} x2={cx} y2={190} stroke="var(--border)" strokeDasharray="3 3" />
        <text x={396} y={205} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {label("w1", "weight w1")}
        </text>
        <text x={102} y={50} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {label("w2", "w2")}
        </text>
        {[1.15, 0.86, 0.58].map((ell, idx) => (
          <ellipse
            key={ell}
            cx={optX - 10}
            cy={optY + 10}
            rx={ell * 52}
            ry={ell * 34}
            fill="none"
            stroke="var(--border)"
            strokeWidth={1.25}
            transform={`rotate(-32 ${optX - 10} ${optY + 10})`}
            opacity={step >= 1 ? 1 - idx * 0.15 : 0.3}
          />
        ))}
        {step >= 1 && (
          <g>
            <circle cx={optX} cy={optY} r={5.5} fill="var(--block-model)" />
            <text x={optX + 10} y={optY - 6} fontSize="12" fill="var(--block-model)">
              {label("ols", "unconstrained")}
            </text>
          </g>
        )}
        {step >= 2 && (
          <g>
            <circle
              cx={cx}
              cy={cy}
              r={radius}
              fill="var(--state-warning)"
              fillOpacity={0.1}
              stroke="var(--state-warning)"
              strokeWidth={2}
            />
            <text
              x={cx}
              y={cy + radius + 16}
              textAnchor="middle"
              fontSize="12"
              fill="var(--state-warning)"
            >
              {label("l2", "L2 circle")}
            </text>
            <circle cx={solX} cy={solY} r={5} fill="var(--state-done)" />
            <line
              x1={cx}
              y1={cy}
              x2={solX}
              y2={solY}
              stroke="var(--state-done)"
              strokeWidth={1.75}
            />
          </g>
        )}
        {step >= 4 && (
          <g transform="translate(438, 50)" opacity={barT}>
            <text x={0} y={0} fontSize="12" fill="var(--text-muted)">
              {label("weights", "Shrunk weights")}
            </text>
            <rect
              x={0}
              y={14}
              width={86 * wLen}
              height={16}
              rx={3}
              fill="var(--block-model)"
              fillOpacity={0.75}
            />
            <rect
              x={0}
              y={42}
              width={70 * wLen}
              height={16}
              rx={3}
              fill="var(--primary)"
              fillOpacity={0.75}
            />
            <text x={0} y={82} fontSize="12" fill="var(--state-done)">
              {label("shrinks", "Smooth shrinkage")}
            </text>
          </g>
        )}
      </g>
    );
  },

  lasso: ({ step, p, label }) => {
    const cx = 250;
    const cy = 112;
    const diamondT =
      step === 0 || step === 1
        ? 0
        : step === 2
          ? 1
          : step === 3
            ? lerp(1, 0.58, easeInOutCubic(p))
            : 0.58;
    const radius = diamondT * 100;
    const optX = cx + RIDGE_OPT.x * 86;
    const optY = cy - RIDGE_OPT.y * 70;
    const solX = step >= 3 ? cx + radius : cx + RIDGE_OPT.x * 86;
    const solY = step >= 3 ? cy : cy - RIDGE_OPT.y * 70;
    const sparseT = stepT(step, p, 4);
    return (
      <g data-model-scene="lasso">
        <Axes x0={110} y0={38} x1={400} y1={190} />
        <line x1={110} y1={cy} x2={400} y2={cy} stroke="var(--border)" strokeDasharray="3 3" />
        <line x1={cx} y1={38} x2={cx} y2={190} stroke="var(--border)" strokeDasharray="3 3" />
        <text x={396} y={205} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {label("w1", "w1")}
        </text>
        <text x={102} y={50} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {label("w2", "w2")}
        </text>
        {[1.15, 0.86, 0.58].map((ell, idx) => (
          <ellipse
            key={ell}
            cx={optX - 10}
            cy={optY + 10}
            rx={ell * 52}
            ry={ell * 34}
            fill="none"
            stroke="var(--border)"
            strokeWidth={1.25}
            transform={`rotate(-32 ${optX - 10} ${optY + 10})`}
            opacity={step >= 1 ? 1 - idx * 0.15 : 0.3}
          />
        ))}
        {step >= 1 && (
          <g>
            <circle cx={optX} cy={optY} r={5.5} fill="var(--block-model)" />
            <text x={optX + 10} y={optY - 6} fontSize="12" fill="var(--block-model)">
              {label("ols", "unconstrained")}
            </text>
          </g>
        )}
        {step >= 2 && (
          <g>
            <path
              d={`M${cx},${cy - radius} L${cx + radius},${cy} L${cx},${cy + radius} L${cx - radius},${cy} Z`}
              fill="var(--state-warning)"
              fillOpacity={0.14}
              stroke="var(--state-warning)"
              strokeWidth={2}
            />
            <text
              x={cx}
              y={cy + radius + 16}
              textAnchor="middle"
              fontSize="12"
              fill="var(--state-warning)"
            >
              {label("l1", "L1 diamond")}
            </text>
            <circle
              cx={solX}
              cy={solY}
              r={5.5}
              fill={step >= 3 ? "var(--state-done)" : "var(--block-model)"}
            />
            {step >= 3 && (
              <text
                x={solX + 10}
                y={solY - 8}
                fontSize="12"
                fontWeight={600}
                fill="var(--state-done)"
              >
                {label("corner", "corner → w2 = 0")}
              </text>
            )}
          </g>
        )}
        {step >= 4 && (
          <g transform="translate(438, 50)" opacity={sparseT}>
            <text x={0} y={0} fontSize="12" fill="var(--text-muted)">
              {label("sparse", "Sparse weights")}
            </text>
            <rect
              x={0}
              y={16}
              width={80}
              height={16}
              rx={3}
              fill="var(--state-done)"
              fillOpacity={0.8}
            />
            <text x={88} y={29} fontSize="12" fill="var(--text)">
              {/* i18n-ignore */}
              w1
            </text>
            <rect
              x={0}
              y={44}
              width={4}
              height={16}
              rx={2}
              fill="var(--text-muted)"
              fillOpacity={0.35}
            />
            <text x={12} y={57} fontSize="12" fill="var(--text-muted)">
              {/* i18n-ignore */}
              w2 = 0
            </text>
          </g>
        )}
      </g>
    );
  },

  elastic_net: ({ step, p, label }) => {
    const cx = 250;
    const cy = 112;
    const optX = cx + RIDGE_OPT.x * 86;
    const optY = cy - RIDGE_OPT.y * 70;
    const blendT = stepT(step, p, 3);
    const round = lerp(0.1, 0.52, blendT);
    const radius = step === 0 ? 0 : step <= 2 ? 82 : lerp(82, 76, blendT);
    const solAng = lerp(0.0, 38, blendT) * (Math.PI / 180);
    const solX = cx + Math.cos(solAng) * radius * 0.95;
    const solY = cy - Math.sin(solAng) * radius * 0.72;
    const bothT = stepT(step, p, 4);
    return (
      <g data-model-scene="elastic_net">
        <Axes x0={110} y0={38} x1={400} y1={190} />
        <line x1={110} y1={cy} x2={400} y2={cy} stroke="var(--border)" strokeDasharray="3 3" />
        <line x1={cx} y1={38} x2={cx} y2={190} stroke="var(--border)" strokeDasharray="3 3" />
        <text x={396} y={205} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {label("w1", "w1")}
        </text>
        <text x={102} y={50} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {label("w2", "w2")}
        </text>
        {[1.12, 0.84].map((ell) => (
          <ellipse
            key={ell}
            cx={optX - 10}
            cy={optY + 10}
            rx={ell * 52}
            ry={ell * 34}
            fill="none"
            stroke="var(--border)"
            strokeWidth={1.25}
            transform={`rotate(-32 ${optX - 10} ${optY + 10})`}
            opacity={0.7}
          />
        ))}
        {step >= 1 && <circle cx={optX} cy={optY} r={5.5} fill="var(--block-model)" />}
        {step >= 2 && (
          <g>
            <RoundedDiamond cx={cx} cy={cy} radius={radius} round={round} />
            <text
              x={cx}
              y={cy + radius + 18}
              textAnchor="middle"
              fontSize="12"
              fill="var(--state-warning)"
            >
              {step >= 3 ? label("mixed", "L1 + L2 constraint") : label("diamond", "Penalty shape")}
            </text>
            <circle cx={solX} cy={solY} r={5.5} fill="var(--state-done)" />
          </g>
        )}
        {step >= 4 && (
          <g transform="translate(438, 50)" opacity={bothT}>
            <text x={0} y={0} fontSize="12" fill="var(--text-muted)">
              {label("weights", "Both weights kept")}
            </text>
            <rect
              x={0}
              y={16}
              width={62}
              height={16}
              rx={3}
              fill="var(--block-model)"
              fillOpacity={0.78}
            />
            <text x={70} y={29} fontSize="12" fill="var(--text)">
              {/* i18n-ignore */}
              w1
            </text>
            <rect
              x={0}
              y={44}
              width={48}
              height={16}
              rx={3}
              fill="var(--primary)"
              fillOpacity={0.78}
            />
            <text x={56} y={57} fontSize="12" fill="var(--text)">
              {/* i18n-ignore */}
              w2
            </text>
            <text x={0} y={84} fontSize="12" fill="var(--state-done)">
              {label("compromise", "Rounded corner solution")}
            </text>
          </g>
        )}
      </g>
    );
  },

  plsda: ({ step, p, label }) => {
    const centerT = stepT(step, p, 1);
    const axisT = stepT(step, p, 2);
    const projT = stepT(step, p, 3);
    const boundT = stepT(step, p, 4);
    const angle = 0.26;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const cx = 300;
    const cy = 112;
    return (
      <g data-model-scene="plsda">
        <rect
          x={44}
          y={38}
          width={512}
          height={152}
          rx={6}
          fill="var(--surface-2)"
          fillOpacity={0.32}
          stroke="var(--border)"
        />
        {step >= 4 && (
          <g opacity={boundT}>
            <polygon
              points={`44,38 ${lerp(44, 300, 1)},38 300,190 44,190`}
              fill="var(--primary)"
              fillOpacity={0.06}
            />
            <polygon
              points={`556,38 300,38 300,190 556,190`}
              fill="var(--block-split)"
              fillOpacity={0.06}
            />
          </g>
        )}
        {step >= 2 && (
          <g opacity={axisT}>
            <line
              x1={cx - dx * 220}
              y1={cy + dy * 130}
              x2={cx + dx * 220}
              y2={cy - dy * 130}
              stroke="var(--block-model)"
              strokeWidth={2.25}
              strokeDasharray="6 3"
            />
            <text
              x={cx + dx * 220 + 6}
              y={cy - dy * 130 - 4}
              fontSize="12"
              fontWeight={600}
              fill="var(--block-model)"
            >
              {label("latent", "Latent 1")}
            </text>
          </g>
        )}
        {step >= 4 && (
          <g opacity={boundT}>
            <line
              x1={cx - dy * 100}
              y1={cy + dx * 74}
              x2={cx + dy * 100}
              y2={cy - dx * 74}
              stroke="var(--state-done)"
              strokeWidth={2}
            />
            <text x={cx + 8} y={cy - 80} fontSize="12" fontWeight={600} fill="var(--state-done)">
              {label("boundary", "Decision boundary")}
            </text>
          </g>
        )}
        {[...CLASS_A_POINTS, ...CLASS_B_POINTS].map((pt, idx) => {
          const isA = idx < CLASS_A_POINTS.length;
          const x = pt.x * centerT;
          const y = pt.y * centerT;
          const score = x * dx + y * dy;
          const px = cx + score * dx * 205;
          const py = cy - score * dy * 125;
          const sx = cx + x * 190;
          const sy = cy - y * 80;
          return (
            <g key={idx}>
              {step >= 3 && (
                <line
                  x1={sx}
                  y1={sy}
                  x2={lerp(sx, px, projT)}
                  y2={lerp(sy, py, projT)}
                  stroke={isA ? "var(--block-model)" : "var(--block-split)"}
                  strokeWidth={1}
                  strokeDasharray="2 2"
                  opacity={0.5}
                />
              )}
              {isA ? (
                <circle
                  cx={lerp(sx, px, projT)}
                  cy={lerp(sy, py, projT)}
                  r={5.5}
                  fill="var(--block-model)"
                  fillOpacity={0.78}
                />
              ) : (
                <rect
                  x={lerp(sx, px, projT) - 5}
                  y={lerp(sy, py, projT) - 5}
                  width={10}
                  height={10}
                  rx={2}
                  fill="var(--block-split)"
                  fillOpacity={0.78}
                />
              )}
            </g>
          );
        })}
        <text x={556} y={30} textAnchor="end" fontSize="12" fill="var(--text-muted)">
          {label("classes", "Class A ● / Class B ■")}
        </text>
      </g>
    );
  },

  lda: ({ step, p, label }) => {
    const centerT = stepT(step, p, 1);
    const covT = stepT(step, p, 2);
    const dirT = stepT(step, p, 3);
    const boundT = stepT(step, p, 4);
    const cx = 300;
    const cy = 112;
    const angle = 0.26;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const meanA = { x: -0.52, y: -0.1 };
    const meanB = { x: 0.52, y: 0.1 };
    const mapX = (x: number, y: number) => ({ x: cx + x * 190, y: cy - y * 78 });
    const aMeanPx = mapX(meanA.x, meanA.y);
    const bMeanPx = mapX(meanB.x, meanB.y);
    return (
      <g data-model-scene="lda">
        <rect
          x={44}
          y={38}
          width={512}
          height={152}
          rx={6}
          fill="var(--surface-2)"
          fillOpacity={0.32}
          stroke="var(--border)"
        />
        {CLASS_A_POINTS.map((pt, idx) => {
          const px = mapX(pt.x * centerT, pt.y * centerT);
          return (
            <circle
              key={`a-${idx}`}
              cx={px.x}
              cy={px.y}
              r={5}
              fill="var(--block-model)"
              fillOpacity={0.75}
            />
          );
        })}
        {CLASS_B_POINTS.map((pt, idx) => {
          const px = mapX(pt.x * centerT, pt.y * centerT);
          return (
            <rect
              key={`b-${idx}`}
              x={px.x - 5}
              y={px.y - 5}
              width={10}
              height={10}
              rx={2}
              fill="var(--block-split)"
              fillOpacity={0.75}
            />
          );
        })}
        {step >= 1 && (
          <g>
            <circle
              cx={aMeanPx.x}
              cy={aMeanPx.y}
              r={7}
              fill="none"
              stroke="var(--block-model)"
              strokeWidth={2}
            />
            <circle
              cx={bMeanPx.x}
              cy={bMeanPx.y}
              r={7}
              fill="none"
              stroke="var(--block-split)"
              strokeWidth={2}
            />
            <line
              x1={aMeanPx.x}
              y1={aMeanPx.y}
              x2={bMeanPx.x}
              y2={bMeanPx.y}
              stroke="var(--state-warning)"
              strokeWidth={2}
            />
            <text
              x={(aMeanPx.x + bMeanPx.x) / 2}
              y={Math.min(aMeanPx.y, bMeanPx.y) - 12}
              textAnchor="middle"
              fontSize="12"
              fill="var(--state-warning)"
            >
              {label("between", "Between-class direction")}
            </text>
          </g>
        )}
        {step >= 2 && (
          <g opacity={covT}>
            <ellipse
              cx={aMeanPx.x}
              cy={aMeanPx.y}
              rx={78}
              ry={40}
              transform={`rotate(-12 ${aMeanPx.x} ${aMeanPx.y})`}
              fill="none"
              stroke="var(--block-model)"
              strokeDasharray="4 3"
              opacity={0.65}
            />
            <ellipse
              cx={bMeanPx.x}
              cy={bMeanPx.y}
              rx={78}
              ry={40}
              transform={`rotate(-12 ${bMeanPx.x} ${bMeanPx.y})`}
              fill="none"
              stroke="var(--block-split)"
              strokeDasharray="4 3"
              opacity={0.65}
            />
            <text x={86} y={182} fontSize="12" fill="var(--text-muted)">
              {label("within", "Within-class covariance")}
            </text>
          </g>
        )}
        {step >= 3 && (
          <g opacity={dirT}>
            <line
              x1={cx - dx * 190}
              y1={cy + dy * 78}
              x2={cx + dx * 190}
              y2={cy - dy * 78}
              stroke="var(--state-done)"
              strokeWidth={2.25}
              strokeDasharray="6 3"
            />
            <text
              x={cx - dx * 190}
              y={cy + dy * 78 + 18}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("optimal", "max between / within")}
            </text>
          </g>
        )}
        {step >= 4 && (
          <g opacity={boundT}>
            <line
              x1={cx - dy * 82}
              y1={cy + dx * 130}
              x2={cx + dy * 82}
              y2={cy - dx * 130}
              stroke="var(--primary)"
              strokeWidth={2.25}
            />
            <text x={cx + 24} y={cy - 106} fontSize="12" fontWeight={600} fill="var(--primary)">
              {label("linear", "Linear boundary")}
            </text>
          </g>
        )}
      </g>
    );
  },

  pca_lda: ({ step, p, label }) => {
    const pcaT = stepT(step, p, 1);
    const moveT = stepT(step, p, 2);
    const ldaT = stepT(step, p, 3);
    const boundT = stepT(step, p, 4);
    const leftCx = 160;
    const rightCx = 440;
    const cy = 112;
    const angle = -0.34;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const samples = [...CLASS_A_POINTS, ...CLASS_B_POINTS];
    return (
      <g data-model-scene="pca_lda">
        <rect
          x={44}
          y={38}
          width={224}
          height={148}
          rx={6}
          fill="var(--surface-2)"
          fillOpacity={0.32}
          stroke="var(--border)"
        />
        <rect
          x={332}
          y={38}
          width={224}
          height={148}
          rx={6}
          fill="var(--surface-2)"
          fillOpacity={0.32}
          stroke="var(--border)"
        />
        <text x={156} y={30} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
          {label("orig", "Original feature space")}
        </text>
        <text x={444} y={30} textAnchor="middle" fontSize="12" fill="var(--text-muted)">
          {label("pc_space", "PC1–PC2 score space")}
        </text>
        {step >= 1 && (
          <g opacity={pcaT}>
            <line
              x1={leftCx - dx * 96}
              y1={cy + dy * 96}
              x2={leftCx + dx * 96}
              y2={cy - dy * 96}
              stroke="var(--primary)"
              strokeWidth={2}
            />
            <line
              x1={leftCx + dy * 72}
              y1={cy + dx * 72}
              x2={leftCx - dy * 72}
              y2={cy - dx * 72}
              stroke="var(--state-warning)"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
            <text x={leftCx + 76} y={64} fontSize="12" fontWeight={600} fill="var(--primary)">
              {/* i18n-ignore */}
              PC1
            </text>
            <text x={leftCx - 58} y={64} fontSize="12" fill="var(--state-warning)">
              {/* i18n-ignore */}
              PC2
            </text>
          </g>
        )}
        {step >= 3 && (
          <g opacity={ldaT}>
            <line
              x1={rightCx - 92}
              y1={cy + 34}
              x2={rightCx + 92}
              y2={cy - 34}
              stroke="var(--state-done)"
              strokeWidth={2.25}
            />
            <text
              x={rightCx + 94}
              y={cy - 38}
              textAnchor="end"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("lda_dir", "LDA axis")}
            </text>
          </g>
        )}
        {step >= 4 && (
          <g opacity={boundT}>
            <line
              x1={rightCx - 34}
              y1={cy - 94}
              x2={rightCx + 34}
              y2={cy + 94}
              stroke="var(--primary)"
              strokeWidth={2.25}
            />
            <text
              x={rightCx}
              y={cy + 84}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--primary)"
            >
              {label("classify", "Boundary in PC space")}
            </text>
          </g>
        )}
        {samples.map((pt, idx) => {
          const isA = idx < CLASS_A_POINTS.length;
          const sx = leftCx + pt.x * 78;
          const sy = cy - pt.y * 68;
          const score1 = pt.x * dx + pt.y * dy;
          const score2 = -pt.x * dy + pt.y * dx;
          const tx = rightCx + score1 * 120;
          const ty = cy - score2 * 70;
          const cx = lerp(sx, tx, moveT);
          const cyy = lerp(sy, ty, moveT);
          return isA ? (
            <circle
              key={idx}
              cx={cx}
              cy={cyy}
              r={5}
              fill="var(--block-model)"
              fillOpacity={lerp(0.78, 0.92, moveT)}
            />
          ) : (
            <rect
              key={idx}
              x={cx - 5}
              y={cyy - 5}
              width={10}
              height={10}
              rx={2}
              fill="var(--block-split)"
              fillOpacity={lerp(0.78, 0.92, moveT)}
            />
          );
        })}
      </g>
    );
  },

  qda: ({ step, p, label }) => {
    const ellT = stepT(step, p, 1);
    const curveT = stepT(step, p, 2);
    const regionT = stepT(step, p, 3);
    const cx = 300;
    const cy = 112;
    const mapX = (pt: Pt) => ({ x: cx + pt.x * 190, y: cy - pt.y * 80 });
    return (
      <g data-model-scene="qda">
        <rect
          x={44}
          y={38}
          width={512}
          height={152}
          rx={6}
          fill="var(--surface-2)"
          fillOpacity={0.32}
          stroke="var(--border)"
        />
        {step >= 3 && (
          <g opacity={regionT * 0.8}>
            <path
              d="M44,190 L44,60 Q240,70 300,190 Z"
              fill="var(--block-model)"
              fillOpacity={0.09}
            />
            <path
              d="M556,190 L556,38 L340,38 Q420,110 488,190 Z"
              fill="var(--block-split)"
              fillOpacity={0.09}
            />
          </g>
        )}
        {step >= 1 && (
          <g opacity={ellT}>
            <ellipse
              cx={mapX({ x: -0.53, y: -0.18 }).x}
              cy={mapX({ x: -0.53, y: -0.18 }).y}
              rx={88}
              ry={64}
              transform={`rotate(18 ${mapX({ x: -0.53, y: -0.18 }).x} ${mapX({ x: -0.53, y: -0.18 }).y})`}
              fill="none"
              stroke="var(--block-model)"
              strokeWidth={1.75}
              strokeDasharray="5 3"
            />
            <ellipse
              cx={mapX({ x: 0.58, y: 0.12 }).x}
              cy={mapX({ x: 0.58, y: 0.12 }).y}
              rx={92}
              ry={48}
              transform={`rotate(-28 ${mapX({ x: 0.58, y: 0.12 }).x} ${mapX({ x: 0.58, y: 0.12 }).y})`}
              fill="none"
              stroke="var(--block-split)"
              strokeWidth={1.75}
              strokeDasharray="5 3"
            />
          </g>
        )}
        {step >= 2 && (
          <g opacity={curveT}>
            <path
              d="M156,190 Q300,120 328,38"
              fill="none"
              stroke="var(--state-done)"
              strokeWidth={2.5}
            />
            <text x={336} y={54} fontSize="12" fontWeight={600} fill="var(--state-done)">
              {label("quad", "Quadratic boundary")}
            </text>
          </g>
        )}
        {QDA_A_POINTS.map((pt, idx) => {
          const px = mapX(pt);
          return (
            <circle
              key={`qa-${idx}`}
              cx={px.x}
              cy={px.y}
              r={5}
              fill="var(--block-model)"
              fillOpacity={0.8}
            />
          );
        })}
        {QDA_B_POINTS.map((pt, idx) => {
          const px = mapX(pt);
          return (
            <rect
              key={`qb-${idx}`}
              x={px.x - 5}
              y={px.y - 5}
              width={10}
              height={10}
              rx={2}
              fill="var(--block-split)"
              fillOpacity={0.8}
            />
          );
        })}
        {step === 4 && (
          <g opacity={easeOutCubic(p)}>
            <circle
              cx={mapX({ x: -0.53, y: -0.18 }).x}
              cy={mapX({ x: -0.53, y: -0.18 }).y}
              r={7}
              fill="none"
              stroke="var(--state-done)"
              strokeWidth={1.75}
            />
            <rect
              x={mapX({ x: 0.58, y: 0.12 }).x - 7}
              y={mapX({ x: 0.58, y: 0.12 }).y - 7}
              width={14}
              height={14}
              rx={3}
              fill="none"
              stroke="var(--state-done)"
              strokeWidth={1.75}
            />
            <text x={552} y={30} textAnchor="end" fontSize="12" fill="var(--text-muted)">
              {label("regions", "Class-specific curved regions")}
            </text>
          </g>
        )}
      </g>
    );
  },

  knn: ({ step, p, label }) => {
    const radius =
      step === 0
        ? 0
        : step === 1
          ? lerp(0, 58, easeOutCubic(p))
          : step === 2
            ? lerp(58, 112, easeInOutCubic(p))
            : 112;
    const q = KNN_QUERY;
    const reached = KNN_POINTS.map((pt) => Math.hypot(pt.x - q.x, pt.y - q.y) <= radius + 0.5);
    const finalNeighbors = KNN_POINTS.map((pt) => Math.hypot(pt.x - q.x, pt.y - q.y) <= 112 + 0.5);
    const voteT = stepT(step, p, 3);
    const resultT = stepT(step, p, 4);
    return (
      <g data-model-scene="knn">
        <rect
          x={36}
          y={38}
          width={400}
          height={152}
          rx={6}
          fill="var(--surface-2)"
          fillOpacity={0.32}
          stroke="var(--border)"
        />
        {step >= 1 && (
          <circle
            cx={q.x}
            cy={q.y}
            r={radius}
            fill="var(--block-model)"
            fillOpacity={0.06}
            stroke="var(--block-model)"
            strokeWidth={1.75}
            strokeDasharray={step >= 2 ? undefined : "4 3"}
          />
        )}
        {KNN_POINTS.map((pt, idx) => {
          const isNeighbor = step >= 2 && finalNeighbors[idx];
          const isReached = isNeighbor && reached[idx];
          const color = pt.cls === "A" ? "var(--block-model)" : "var(--block-split)";
          return (
            <g key={idx} opacity={isNeighbor && step === 2 ? (isReached ? 1 : 0.35) : 1}>
              {pt.cls === "A" ? (
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isNeighbor ? 6 : 4.5}
                  fill={color}
                  fillOpacity={0.8}
                  stroke={isNeighbor ? "var(--state-done)" : "none"}
                  strokeWidth={1.5}
                />
              ) : (
                <rect
                  x={pt.x - (isNeighbor ? 6 : 4.5)}
                  y={pt.y - (isNeighbor ? 6 : 4.5)}
                  width={isNeighbor ? 12 : 9}
                  height={isNeighbor ? 12 : 9}
                  rx={2}
                  fill={color}
                  fillOpacity={0.8}
                  stroke={isNeighbor ? "var(--state-done)" : "none"}
                  strokeWidth={1.5}
                />
              )}
              {step >= 3 && finalNeighbors[idx] && (
                <line
                  x1={q.x}
                  y1={q.y}
                  x2={pt.x}
                  y2={pt.y}
                  stroke="var(--state-done)"
                  strokeWidth={1.25}
                  strokeDasharray="3 2"
                  opacity={0.65}
                />
              )}
            </g>
          );
        })}
        <path
          d={`M${q.x},${q.y - 8} L${q.x + 3},${q.y - 2} L${q.x + 9},${q.y - 2} L${q.x + 4},${q.y + 2} L${q.x + 6},${q.y + 8} L${q.x},${q.y + 4} L${q.x - 6},${q.y + 8} L${q.x - 4},${q.y + 2} L${q.x - 9},${q.y - 2} L${q.x - 3},${q.y - 2} Z`}
          fill="var(--state-warning)"
          stroke="var(--surface)"
          strokeWidth={1}
        />
        <text x={q.x} y={q.y + 22} textAnchor="middle" fontSize="12" fill="var(--state-warning)">
          {label("query", "query")}
        </text>
        {step >= 3 && (
          <g transform="translate(456, 54)" opacity={voteT}>
            <text x={0} y={0} fontSize="12" fill="var(--text-muted)">
              {label("vote", "Neighbour vote")}
            </text>
            <rect
              x={0}
              y={14}
              width={(60 * 3) / 5}
              height={18}
              rx={3}
              fill="var(--block-model)"
              fillOpacity={0.8}
            />
            <text x={80} y={28} fontSize="12" fill="var(--text)">
              {/* i18n-ignore */}
              A: 3
            </text>
            <rect
              x={0}
              y={40}
              width={(60 * 2) / 5}
              height={18}
              rx={3}
              fill="var(--block-split)"
              fillOpacity={0.8}
            />
            <text x={80} y={54} fontSize="12" fill="var(--text)">
              {/* i18n-ignore */}
              B: 2
            </text>
          </g>
        )}
        {step === 4 && (
          <g opacity={resultT}>
            <rect
              x={456}
              y={126}
              width={108}
              height={42}
              rx={5}
              fill="var(--state-done)"
              fillOpacity={0.14}
              stroke="var(--state-done)"
            />
            <text
              x={510}
              y={152}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("winner", "Assigned class A")}
            </text>
          </g>
        )}
        {step >= 1 && step < 3 && (
          <text x={426} y={200} textAnchor="end" fontSize="12" fill="var(--text-muted)">
            {step === 1
              ? label("radius1", "Radius grows")
              : label("radius2", "k = 5 neighbours enclosed")}
          </text>
        )}
      </g>
    );
  },

  simca: ({ step, p, label }) => {
    const ellAT = stepT(step, p, 1);
    const ellBT = stepT(step, p, 2);
    const qT = stepT(step, p, 3);
    const verdictT = stepT(step, p, 4);
    const q1 = { x: 232, y: 104 };
    const q2 = { x: 306, y: 158 };
    return (
      <g data-model-scene="simca">
        <rect
          x={36}
          y={38}
          width={528}
          height={152}
          rx={6}
          fill="var(--surface-2)"
          fillOpacity={0.32}
          stroke="var(--border)"
        />
        {step >= 1 && (
          <g opacity={ellAT}>
            <ellipse
              cx={190}
              cy={100}
              rx={78}
              ry={46}
              transform="rotate(-14 190 100)"
              fill="var(--block-model)"
              fillOpacity={0.08}
              stroke="var(--block-model)"
              strokeWidth={2}
            />
            <text
              x={190}
              y={62}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--block-model)"
            >
              {label("model_a", "SIMCA class A")}
            </text>
          </g>
        )}
        {step >= 2 && (
          <g opacity={ellBT}>
            <ellipse
              cx={414}
              cy={120}
              rx={68}
              ry={42}
              transform="rotate(18 414 120)"
              fill="var(--block-split)"
              fillOpacity={0.08}
              stroke="var(--block-split)"
              strokeWidth={2}
            />
            <text
              x={414}
              y={182}
              textAnchor="middle"
              fontSize="12"
              fontWeight={600}
              fill="var(--block-split)"
            >
              {label("model_b", "SIMCA class B")}
            </text>
          </g>
        )}
        {SIMCA_A_POINTS.map((pt, idx) => (
          <circle
            key={`sa-${idx}`}
            cx={pt.x}
            cy={pt.y}
            r={4.5}
            fill="var(--block-model)"
            fillOpacity={0.78}
          />
        ))}
        {SIMCA_B_POINTS.map((pt, idx) => (
          <rect
            key={`sb-${idx}`}
            x={pt.x - 4.5}
            y={pt.y - 4.5}
            width={9}
            height={9}
            rx={2}
            fill="var(--block-split)"
            fillOpacity={0.78}
          />
        ))}
        {step >= 3 && (
          <g opacity={qT}>
            <circle
              cx={q1.x}
              cy={q1.y}
              r={6}
              fill="var(--state-done)"
              fillOpacity={0.2}
              stroke="var(--state-done)"
              strokeWidth={2}
            />
            <circle
              cx={q2.x}
              cy={q2.y}
              r={6}
              fill="var(--state-error)"
              fillOpacity={0.2}
              stroke="var(--state-error)"
              strokeWidth={2}
            />
            <line
              x1={190}
              y1={100}
              x2={q1.x}
              y2={q1.y}
              stroke="var(--state-done)"
              strokeWidth={1.25}
              strokeDasharray="3 2"
            />
            <line
              x1={414}
              y1={120}
              x2={q2.x}
              y2={q2.y}
              stroke="var(--state-error)"
              strokeWidth={1.25}
              strokeDasharray="3 2"
            />
          </g>
        )}
        {step >= 4 && (
          <g opacity={verdictT}>
            <text
              x={q1.x + 12}
              y={q1.y - 10}
              fontSize="12"
              fontWeight={600}
              fill="var(--state-done)"
            >
              {label("accept", "accept ✓")}
            </text>
            <text
              x={q2.x + 12}
              y={q2.y + 6}
              fontSize="12"
              fontWeight={600}
              fill="var(--state-error)"
            >
              {label("reject", "reject ×")}
            </text>
            <text x={552} y={30} textAnchor="end" fontSize="12" fill="var(--text-muted)">
              {label("independent", "Independent class distances")}
            </text>
          </g>
        )}
      </g>
    );
  },
};

export interface ModelAnimationProps {
  initialMode?: ModelMethod;
  className?: string;
}

export function ModelAnimation({ initialMode = "pls", className }: ModelAnimationProps) {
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
        data-model-mode={mode}
        viewBox="0 0 600 220"
        className="block h-auto w-full"
        style={{ fontFamily: "var(--font-ui)" }}
      >
        {Scene({ step, p: stepProgress, label })}
      </svg>
    </AnimationStage>
  );
}
