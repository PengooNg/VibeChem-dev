// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/KFoldAnimation.tsx — calm 3Blue1Brown-style pure SVG
// visualization showing one shared 15-sample dataset strip transforming smoothly across all
// six cross-validation schemes (k-fold, Venetian, contiguous, Group K-Fold, LOO, Nested CV).
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { AnimationStage } from "./AnimationStage";
import { type CvMethod, type ModeOption, easeInOutCubic, easeOutCubic, lerp } from "./types";
import { useAnimationClock } from "./useAnimationClock";

const STEP_COUNT = 5;
const SAMPLE_COUNT = 15;
const TILE_SIZE = 28;
const TILE_RADIUS = 4;

// Interleaved replicate groups so Group K-Fold visibly brings scattered replicates together
// while Contiguous Blocks would split replicates across train and validation.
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

const METHOD_OPTIONS: readonly ModeOption<CvMethod>[] = [
  { id: "kfold", labelKey: "animations.cv.methods.kfold", defaultLabel: "k-fold" },
  { id: "venetian", labelKey: "animations.cv.methods.venetian", defaultLabel: "Venetian blinds" },
  {
    id: "contiguous",
    labelKey: "animations.cv.methods.contiguous",
    defaultLabel: "Contiguous blocks",
  },
  {
    id: "group_kfold",
    labelKey: "animations.cv.methods.group_kfold",
    defaultLabel: "Group k-fold",
  },
  { id: "loo", labelKey: "animations.cv.methods.loo", defaultLabel: "Leave-one-out" },
  { id: "nested_cv", labelKey: "animations.cv.methods.nested_cv", defaultLabel: "Nested" },
];

// Deterministic illustrative round RMSECV values (not from project data; tagged Illustrative).
const ROUND_ERRORS: Readonly<Record<CvMethod, readonly number[]>> = {
  kfold: [0.42, 0.37, 0.45, 0.39, 0.41],
  venetian: [0.4, 0.39, 0.41, 0.38, 0.42],
  contiguous: [0.51, 0.46, 0.49, 0.55, 0.48],
  group_kfold: [0.56, 0.52, 0.58, 0.54, 0.55],
  loo: [0.36, 0.39, 0.44, 0.35, 0.42, 0.47, 0.34, 0.4, 0.43, 0.38, 0.46, 0.37, 0.41, 0.39, 0.45],
  nested_cv: [0.49, 0.46, 0.52, 0.48, 0.5],
};

function getFoldIndex(method: CvMethod, sampleIdx: number): number {
  switch (method) {
    case "kfold":
      return KFOLD_ASSIGNMENT[sampleIdx] ?? 0;
    case "venetian":
      return sampleIdx % 5;
    case "contiguous":
      return Math.floor(sampleIdx / 3);
    case "group_kfold":
      return GROUP_LIST.indexOf(SAMPLE_GROUPS[sampleIdx] ?? "A");
    case "loo":
      return sampleIdx;
    case "nested_cv":
      return Math.floor(sampleIdx / 3);
  }
}

interface Point {
  x: number;
  y: number;
}

function getRawStripPos(sampleIdx: number): Point {
  const stepX = 33;
  const startX = 300 - ((SAMPLE_COUNT - 1) * stepX) / 2 - TILE_SIZE / 2;
  return { x: startX + sampleIdx * stepX, y: 56 };
}

function getFoldSlotPos(method: CvMethod, sampleIdx: number): Point {
  if (method === "loo") {
    return getRawStripPos(sampleIdx);
  }

  const fold = getFoldIndex(method, sampleIdx);

  if (method === "nested_cv") {
    // Fold 4 (samples 12..14) sits isolated on the right as the untouched Outer Test fold.
    // Folds 0..3 (samples 0..11) form 4 inner CV folds on the left.
    if (fold === 4) {
      const local = sampleIdx - 12;
      return { x: 468 + local * 33, y: 66 };
    }
    const local = sampleIdx % 3;
    const innerFoldWidth = 96;
    const innerStartX = 40;
    return {
      x: innerStartX + fold * (innerFoldWidth + 6) + local * 30,
      y: 66,
    };
  }

  // Standard 5-fold layout: 5 evenly spaced bins of 3 tiles each.
  const members: number[] = [];
  for (let i = 0; i < SAMPLE_COUNT; i += 1) {
    if (getFoldIndex(method, i) === fold) {
      members.push(i);
    }
  }
  const slot = Math.max(0, members.indexOf(sampleIdx));
  const binWidth = 96;
  const binGap = 12;
  const totalWidth = 5 * binWidth + 4 * binGap;
  const startX = (600 - totalWidth) / 2;
  return {
    x: startX + fold * (binWidth + binGap) + 3 + slot * 30,
    y: 66,
  };
}

function getBinBox(fold: number): { x: number; y: number; w: number; h: number } {
  const binWidth = 96;
  const binGap = 12;
  const totalWidth = 5 * binWidth + 4 * binGap;
  const startX = (600 - totalWidth) / 2;
  return {
    x: startX + fold * (binWidth + binGap) - 3,
    y: 44,
    w: binWidth + 6,
    h: 58,
  };
}

export interface KFoldAnimationProps {
  initialMethod?: CvMethod;
  className?: string;
}

export function KFoldAnimation({ initialMethod = "kfold", className }: KFoldAnimationProps) {
  const { t } = useTranslation("learn");
  const [method, setMethod] = useState<CvMethod>(initialMethod);
  const clock = useAnimationClock({ stepCount: STEP_COUNT, stepDurationMs: 1600 });
  const { step, stepProgress } = clock;

  const handleMethodChange = (next: CvMethod) => {
    setMethod(next);
    clock.restartForModeChange();
  };

  // Partition morph factor: 0 on step 0 (unified raw strip), eases 0→1 during step 1, 1 thereafter.
  const partitionT = step === 0 ? 0 : step === 1 ? easeInOutCubic(stepProgress) : 1;

  // Determine which fold (or inner fold for nested_cv) is currently highlighted as validation.
  const activeFold = useMemo(() => {
    if (step < 2) return -1;
    if (method === "loo") {
      if (step === 2) return 0;
      if (step === 3) return Math.min(SAMPLE_COUNT - 1, 1 + Math.floor(stepProgress * 13));
      return -1;
    }
    if (method === "nested_cv") {
      if (step === 2) return Math.min(3, Math.floor(stepProgress * 4)); // inner CV tuning
      if (step === 3) return 4; // outer test evaluation
      return 4;
    }
    if (step === 2) return 0;
    if (step === 3) return Math.min(4, 1 + Math.floor(stepProgress * 4));
    return -1;
  }, [method, step, stepProgress]);

  const errors = ROUND_ERRORS[method];
  const meanError = useMemo(
    () => errors.reduce((sum, val) => sum + val, 0) / errors.length,
    [errors],
  );

  // Number of completed error bars revealed so far.
  const completedCount = useMemo(() => {
    if (step < 2) return 0;
    if (step === 4) return errors.length;
    if (method === "loo") {
      if (step === 2) return 1;
      return Math.min(errors.length, 2 + Math.floor(stepProgress * (errors.length - 1)));
    }
    if (method === "nested_cv") {
      if (step === 2) return Math.min(4, 1 + Math.floor(stepProgress * 4));
      return 5;
    }
    if (step === 2) return 1;
    return Math.min(errors.length, 2 + Math.floor(stepProgress * (errors.length - 1)));
  }, [errors.length, method, step, stepProgress]);

  const meanLineAlpha = step === 4 ? easeOutCubic(stepProgress) : 0;

  const caption = useMemo(() => {
    const methodCaptions: Record<CvMethod, readonly string[]> = {
      kfold: [
        t("animations.cv.kfold.step1"),
        t("animations.cv.kfold.step2"),
        t("animations.cv.kfold.step3"),
        t("animations.cv.kfold.step4"),
        t("animations.cv.kfold.step5"),
      ],
      venetian: [
        t("animations.cv.venetian.step1"),
        t("animations.cv.venetian.step2"),
        t("animations.cv.venetian.step3"),
        t("animations.cv.venetian.step4"),
        t("animations.cv.venetian.step5"),
      ],
      contiguous: [
        t("animations.cv.contiguous.step1"),
        t("animations.cv.contiguous.step2"),
        t("animations.cv.contiguous.step3"),
        t("animations.cv.contiguous.step4"),
        t("animations.cv.contiguous.step5"),
      ],
      group_kfold: [
        t("animations.cv.group_kfold.step1"),
        t("animations.cv.group_kfold.step2"),
        t("animations.cv.group_kfold.step3"),
        t("animations.cv.group_kfold.step4"),
        t("animations.cv.group_kfold.step5"),
      ],
      loo: [
        t("animations.cv.loo.step1"),
        t("animations.cv.loo.step2"),
        t("animations.cv.loo.step3"),
        t("animations.cv.loo.step4"),
        t("animations.cv.loo.step5"),
      ],
      nested_cv: [
        t("animations.cv.nested_cv.step1"),
        t("animations.cv.nested_cv.step2"),
        t("animations.cv.nested_cv.step3"),
        t("animations.cv.nested_cv.step4"),
        t("animations.cv.nested_cv.step5"),
      ],
    };
    return methodCaptions[method][step] ?? "";
  }, [method, step, t]);

  const errorAreaLeft = 64;
  const errorAreaRight = 560;
  const errorAreaTop = 148;
  const errorAreaBottom = 198;
  const errorAreaHeight = errorAreaBottom - errorAreaTop;
  const maxErr = 0.65;

  const meanY = errorAreaBottom - (meanError / maxErr) * errorAreaHeight;

  return (
    <AnimationStage
      clock={clock}
      title={t("animations.cv.title")}
      caption={caption}
      stepCount={STEP_COUNT}
      modes={METHOD_OPTIONS}
      activeMode={method}
      onModeChange={handleMethodChange}
      className={className}
    >
      <svg
        role="img"
        aria-label={t("animations.cv.aria_label", {
          method: t(`animations.cv.methods.${method}`),
        })}
        data-cv-method={method}
        viewBox="0 30 600 204"
        className="block h-auto w-full"
        style={{ fontFamily: "var(--font-ui)" }}
      >
        {/* Partition fold containers (fade in as tiles move into position) */}
        {method !== "loo" && method !== "nested_cv" && (
          <g opacity={partitionT}>
            {[0, 1, 2, 3, 4].map((fold) => {
              const box = getBinBox(fold);
              const isVal = fold === activeFold;
              const foldLabel =
                method === "group_kfold"
                  ? t("animations.cv.fold_group", { g: GROUP_LIST[fold] ?? "" })
                  : t("animations.cv.fold_n", { n: fold + 1 });
              return (
                <g key={fold}>
                  <rect
                    x={box.x}
                    y={box.y}
                    width={box.w}
                    height={box.h}
                    rx={6}
                    fill={isVal ? "var(--block-split)" : "var(--surface)"}
                    fillOpacity={isVal ? 0.12 : 0.7}
                    stroke={isVal ? "var(--block-split)" : "var(--border)"}
                    strokeWidth={isVal ? 1.75 : 1}
                    strokeDasharray={isVal ? undefined : "3 3"}
                  />
                  <text
                    x={box.x + box.w / 2}
                    y={box.y + 15}
                    textAnchor="middle"
                    fontSize="14"
                    fontWeight={500}
                    fill={isVal ? "var(--block-split)" : "var(--text-muted)"}
                  >
                    {foldLabel}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {/* Nested CV outer + inner framing */}
        {method === "nested_cv" && (
          <g opacity={partitionT}>
            <g data-nested-layer="inner">
              <rect
                x={30}
                y={38}
                width={418}
                height={68}
                rx={6}
                fill="var(--primary)"
                fillOpacity={0.05}
                stroke="var(--primary)"
                strokeWidth={1.25}
                strokeDasharray="4 3"
              />
              <text x={42} y={55} fontSize="14" fontWeight={500} fill="var(--primary)">
                {t("animations.cv.inner_label")}
              </text>
            </g>
            <g data-nested-layer="outer">
              <rect
                x={460}
                y={38}
                width={110}
                height={68}
                rx={6}
                fill="var(--block-split)"
                fillOpacity={activeFold === 4 ? 0.16 : 0.08}
                stroke="var(--block-split)"
                strokeWidth={activeFold === 4 ? 2 : 1.25}
              />
              <text
                x={515}
                y={55}
                textAnchor="middle"
                fontSize="14"
                fontWeight={500}
                fill="var(--block-split)"
              >
                {t("animations.cv.outer_label")}
              </text>
            </g>
          </g>
        )}

        {/* 15 persistent sample tiles that smoothly glide instead of swapping */}
        <g>
          {Array.from({ length: SAMPLE_COUNT }, (_, idx) => {
            const raw = getRawStripPos(idx);
            const target = getFoldSlotPos(method, idx);
            const fold = getFoldIndex(method, idx);
            const isOuterTest = method === "nested_cv" && fold === 4 && activeFold === 4;
            const isInnerVal = method === "nested_cv" && fold === activeFold && fold < 4;
            const isStandardVal = method !== "nested_cv" && fold === activeFold;
            const isVal = isOuterTest || isStandardVal;

            let x = lerp(raw.x, target.x, partitionT);
            let y = lerp(raw.y, target.y, partitionT);

            // LOO lifts the single validation tile slightly upward so it reads instantly.
            if (method === "loo" && isVal) {
              y -= 14;
            }
            // In Step 5 summary, settle back neatly inside the fold boxes.
            if (method === "loo" && step === 4) {
              x = raw.x;
              y = raw.y;
            }

            const stroke = isVal
              ? "var(--block-split)"
              : isInnerVal
                ? "var(--primary)"
                : "var(--node-border)";
            const fill = isVal
              ? "var(--block-split)"
              : isInnerVal
                ? "var(--primary)"
                : "var(--surface-2)";
            const fillOpacity = isVal ? 0.22 : isInnerVal ? 0.2 : 1;
            const groupLetter = SAMPLE_GROUPS[idx] ?? "A";
            const showGroup = method === "group_kfold";

            return (
              <g
                key={idx}
                data-sample-tile={String(idx + 1)}
                data-tile-role={isVal ? "validation" : isInnerVal ? "inner-val" : "train"}
                transform={`translate(${x.toFixed(2)}, ${y.toFixed(2)})`}
              >
                <rect
                  x={0}
                  y={0}
                  width={TILE_SIZE}
                  height={TILE_SIZE}
                  rx={TILE_RADIUS}
                  fill={fill}
                  fillOpacity={fillOpacity}
                  stroke={stroke}
                  strokeWidth={isVal || isInnerVal ? 2 : 1}
                  strokeDasharray={isInnerVal ? "3 2" : undefined}
                />
                {/* Shape cue (non-colour indicator for validation tiles) */}
                {(isVal || isInnerVal) && (
                  <polygon
                    points="14,-5 17,-2 14,1 11,-2"
                    fill={isVal ? "var(--block-split)" : "var(--primary)"}
                  />
                )}
                <text
                  x={TILE_SIZE / 2}
                  y={showGroup ? 13 : 18.5}
                  textAnchor="middle"
                  fontSize="13"
                  fontWeight={500}
                  fill="var(--text)"
                  style={{ fontFamily: "var(--font-numbers)", fontVariantNumeric: "tabular-nums" }}
                >
                  {idx + 1}
                </text>
                {showGroup && (
                  <text
                    data-group-tag={groupLetter}
                    x={TILE_SIZE / 2}
                    y={25}
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight={500}
                    fill="var(--primary)"
                    style={{ fontFamily: "var(--font-numbers)" }}
                  >
                    {groupLetter}
                  </text>
                )}
              </g>
            );
          })}
        </g>

        {/* Bottom illustrative round-error strip */}
        <g>
          <text
            x={errorAreaLeft - 8}
            y={errorAreaTop + errorAreaHeight / 2 + 3}
            textAnchor="end"
            fontSize="13"
            fill="var(--text-muted)"
          >
            RMSECV
          </text>
          <line
            x1={errorAreaLeft}
            y1={errorAreaBottom}
            x2={errorAreaRight}
            y2={errorAreaBottom}
            stroke="var(--border)"
            strokeWidth={1}
          />
          <line
            x1={errorAreaLeft}
            y1={errorAreaTop}
            x2={errorAreaLeft}
            y2={errorAreaBottom}
            stroke="var(--border)"
            strokeWidth={1}
          />

          {errors.map((err, idx) => {
            const slotWidth = (errorAreaRight - errorAreaLeft - 16) / errors.length;
            const barWidth = Math.max(8, Math.min(34, slotWidth * 0.56));
            const cx = errorAreaLeft + 8 + idx * slotWidth + slotWidth / 2;
            const shown = idx < completedCount;
            const targetH = (err / maxErr) * errorAreaHeight;
            const h = shown ? targetH : 2;
            const isCurrent =
              idx === activeFold || (method === "nested_cv" && idx === 4 && activeFold === 4);

            return (
              <g key={idx} opacity={shown ? 1 : 0.28}>
                <rect
                  x={cx - barWidth / 2}
                  y={errorAreaBottom - h}
                  width={barWidth}
                  height={h}
                  rx={2}
                  fill={isCurrent ? "var(--block-split)" : "var(--primary)"}
                  fillOpacity={isCurrent ? 0.85 : 0.55}
                />
                {shown && errors.length <= 6 && (
                  <text
                    x={cx}
                    y={errorAreaBottom - h - 4}
                    textAnchor="middle"
                    fontSize="13"
                    fill="var(--text)"
                    style={{
                      fontFamily: "var(--font-numbers)",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {err.toFixed(2)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Mean CV error line in Step 5 */}
          {meanLineAlpha > 0 && (
            <g opacity={meanLineAlpha}>
              <line
                x1={errorAreaLeft}
                y1={meanY}
                x2={errorAreaRight}
                y2={meanY}
                stroke="var(--state-done)"
                strokeWidth={1.75}
                strokeDasharray="5 3"
              />
            </g>
          )}
        </g>

        {/* Quiet inline legend */}
        <g transform="translate(24, 214)">
          <rect
            x={0}
            y={0}
            width={10}
            height={10}
            rx={2}
            fill="var(--surface-2)"
            stroke="var(--node-border)"
          />
          <text x={15} y={9.5} fontSize="13" fill="var(--text-muted)">
            {t("animations.cv.legend_train")}
          </text>

          <g transform="translate(112, 0)">
            <rect
              x={0}
              y={0}
              width={10}
              height={10}
              rx={2}
              fill="var(--block-split)"
              fillOpacity={0.22}
              stroke="var(--block-split)"
              strokeWidth={1.5}
            />
            <text x={15} y={9.5} fontSize="13" fill="var(--text-muted)">
              {method === "nested_cv"
                ? t("animations.cv.legend_outer")
                : t("animations.cv.legend_val")}
            </text>
          </g>

          {method === "nested_cv" && (
            <g transform="translate(236, 0)">
              <rect
                x={0}
                y={0}
                width={10}
                height={10}
                rx={2}
                fill="var(--primary)"
                fillOpacity={0.2}
                stroke="var(--primary)"
                strokeWidth={1.25}
                strokeDasharray="2 1"
              />
              <text x={15} y={9.5} fontSize="13" fill="var(--text-muted)">
                {t("animations.cv.legend_inner")}
              </text>
            </g>
          )}

          <g transform={`translate(${method === "nested_cv" ? 384 : 236}, 0)`}>
            <line
              x1={0}
              y1={5}
              x2={14}
              y2={5}
              stroke="var(--state-done)"
              strokeWidth={1.75}
              strokeDasharray="4 2"
            />
            <text x={19} y={9.5} fontSize="13" fill="var(--text-muted)">
              {t("animations.cv.legend_mean")}
              {meanLineAlpha > 0 && ` ${meanError.toFixed(2)}`}
            </text>
          </g>
        </g>
      </svg>
    </AnimationStage>
  );
}
