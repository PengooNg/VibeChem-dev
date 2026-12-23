// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/AnimationStage.tsx — shared responsive frame for pure SVG
// Learn animations (UI_GUIDE.md §0 C1/C3/C7/C13/C15, plan_phase7.md §11.1).
import { Pause, Play, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

import type { ModeOption } from "./types";
import type { AnimationClock } from "./useAnimationClock";

export interface AnimationStageProps<T extends string = string> {
  clock: AnimationClock;
  title: string;
  caption: string;
  stepCount: number;
  /** Optional family/method switcher rendered as accessible tabs. */
  modes?: readonly ModeOption<T>[];
  activeMode?: T;
  onModeChange?: (mode: T) => void;
  /** Pure SVG visualization element. */
  children: ReactNode;
  className?: string;
}

export function AnimationStage<T extends string = string>({
  clock,
  title,
  caption,
  stepCount,
  modes,
  activeMode,
  onModeChange,
  children,
  className,
}: AnimationStageProps<T>) {
  const { t } = useTranslation("learn");
  const { containerRef, step, progress, playing, ended, reducedMotion } = clock;

  return (
    <figure
      ref={containerRef}
      data-motion="explain"
      data-playing={playing ? "true" : "false"}
      data-ended={ended ? "true" : "false"}
      data-step={String(step)}
      data-reduced-motion={reducedMotion ? "true" : "false"}
      className={cn(
        "bg-surface flex w-full min-w-0 flex-col gap-2 rounded-lg border p-3",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-foreground text-[13px] font-semibold">{title}</span>
        <span className="bg-surface-2 text-muted-foreground rounded-sm border px-1.5 py-0.5 text-[11px] font-medium">
          {t("animations.illustrative", { defaultValue: "Illustrative" })}
        </span>
      </div>

      {modes !== undefined && modes.length > 0 && activeMode !== undefined && onModeChange && (
        <div
          role="tablist"
          aria-label={t("animations.method_switch", { defaultValue: "Choose method" })}
          className="flex flex-wrap gap-1"
        >
          {modes.map((mode) => {
            const selected = mode.id === activeMode;
            return (
              <button
                key={mode.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  onModeChange(mode.id);
                }}
                className={cn(
                  "min-h-8 cursor-pointer rounded-md border px-2.5 text-xs font-medium whitespace-nowrap",
                  "transition-[background-color,border-color,color] duration-[120ms] ease-(--ease-out) motion-reduce:transition-none",
                  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2",
                  selected
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-surface-2 text-foreground hover:bg-surface border-border",
                )}
              >
                {t(mode.labelKey, { defaultValue: mode.defaultLabel })}
              </button>
            );
          })}
        </div>
      )}

      <div className="bg-background w-full min-w-0 overflow-hidden rounded-md border">
        {children}
      </div>

      <figcaption className="font-read text-foreground min-h-[2.6em] text-[13px] leading-[1.45] text-pretty">
        <span className="text-muted-foreground mr-1.5 font-mono text-[11px] tabular-nums">
          {t("animations.step_short", {
            defaultValue: "Step {{current}}/{{total}}",
            current: step + 1,
            total: stepCount,
          })}
        </span>
        {caption}
      </figcaption>

      <div className="flex flex-wrap items-center gap-1.5 border-t pt-2">
        {reducedMotion ? (
          <>
            <div
              role="group"
              aria-label={t("animations.step_selector", { defaultValue: "Static steps" })}
              className="flex flex-wrap items-center gap-1"
            >
              {Array.from({ length: stepCount }, (_, idx) => {
                const isActive = idx === step;
                const label = t("animations.step_n", {
                  defaultValue: "Step {{n}}",
                  n: idx + 1,
                });
                return (
                  <button
                    key={idx}
                    type="button"
                    aria-label={label}
                    aria-pressed={isActive}
                    onClick={() => {
                      clock.goToStep(idx);
                    }}
                    className={cn(
                      "min-h-8 min-w-8 cursor-pointer rounded-md border px-2 font-mono text-xs tabular-nums",
                      "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2",
                      isActive
                        ? "border-primary bg-primary text-primary-foreground"
                        : "bg-surface-2 text-foreground border-border",
                    )}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              aria-label={t("animations.replay", { defaultValue: "Replay" })}
              onClick={clock.replay}
              className="bg-surface-2 text-foreground hover:bg-surface focus-visible:outline-focus ml-auto inline-flex min-h-8 min-w-8 cursor-pointer items-center justify-center rounded-md border px-2 focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              aria-label={
                playing
                  ? t("animations.pause", { defaultValue: "Pause" })
                  : t("animations.play", { defaultValue: "Play" })
              }
              onClick={clock.togglePlay}
              className="bg-surface-2 text-foreground hover:bg-surface focus-visible:outline-focus inline-flex min-h-8 min-w-8 cursor-pointer items-center justify-center rounded-md border focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-[0.97]"
            >
              {playing ? (
                <Pause className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4 translate-x-[1px]" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              aria-label={t("animations.replay", { defaultValue: "Replay" })}
              onClick={clock.replay}
              className="bg-surface-2 text-foreground hover:bg-surface focus-visible:outline-focus inline-flex min-h-8 min-w-8 cursor-pointer items-center justify-center rounded-md border focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-[0.97]"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>
            <input
              type="range"
              min={0}
              max={1000}
              step={1}
              value={Math.round(progress * 1000)}
              aria-label={t("animations.scrubber", { defaultValue: "Animation progress" })}
              onChange={(event) => {
                const value = Number(event.target.value);
                clock.scrubTo(Number.isFinite(value) ? value / 1000 : 0);
              }}
              className="focus-visible:outline-focus min-h-8 min-w-[6rem] flex-1 cursor-pointer accent-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2"
            />
            <span className="text-muted-foreground min-w-[4.5ch] text-right font-mono text-xs tabular-nums">
              {step + 1}/{stepCount}
            </span>
          </>
        )}
      </div>
    </figure>
  );
}
