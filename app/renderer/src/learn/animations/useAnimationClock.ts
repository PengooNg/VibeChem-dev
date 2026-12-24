// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/useAnimationClock.ts — shared lifecycle hook for calm
// one-shot SVG Learn animations: IntersectionObserver autoplay-once, automatic pause on
// document.hidden or scroll-out, replay, scrubbing, and reduced-motion static step frames.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { clamp01 } from "./types";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** Reduced motion is asked for by the system or by "Motion" of All settings. */
function subscribeReducedMotion(onStoreChange: () => void): () => void {
  // The app's own setting is on <html> (settings/appSettings.ts).
  const observer = new MutationObserver(onStoreChange);
  observer.observe(document.documentElement, { attributeFilter: ["data-motion"] });
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {
      observer.disconnect();
    };
  }
  const mq = window.matchMedia(REDUCED_MOTION_QUERY);
  mq.addEventListener("change", onStoreChange);
  return () => {
    observer.disconnect();
    mq.removeEventListener("change", onStoreChange);
  };
}

function getReducedMotionSnapshot(): boolean {
  if (document.documentElement.dataset["motion"] === "reduced") return true;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

function getReducedMotionServerSnapshot(): boolean {
  return false;
}

export interface UseAnimationClockOptions {
  /** Number of discrete pedagogical steps (e.g. 5). */
  stepCount: number;
  /** Duration spent per step in milliseconds during normal playback. */
  stepDurationMs?: number;
  /** Play once automatically when scrolled into view. Defaults to true. */
  autoplay?: boolean;
}

export interface AnimationClock {
  /** Ref attached to the animation stage container for IntersectionObserver. */
  containerRef: React.RefObject<HTMLElement | null>;
  /** Current 0-based step index. */
  step: number;
  /** Overall normalized timeline progress in [0, 1]. */
  progress: number;
  /** Progress within the active step in [0, 1] (always 1 when static/reduced motion). */
  stepProgress: number;
  /** True only while a requestAnimationFrame loop is actively advancing. */
  playing: boolean;
  /** True once playback has completed its one-shot run to the final frame. */
  ended: boolean;
  /** True when the system or the app's settings ask for reduced motion. */
  reducedMotion: boolean;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  replay: () => void;
  goToStep: (index: number) => void;
  scrubTo: (normalizedProgress: number) => void;
  /** Reset timeline to step 0 and play once if motion is allowed and stage is visible. */
  restartForModeChange: () => void;
}

function stepFromProgress(progress: number, stepCount: number): number {
  if (stepCount <= 1) return 0;
  if (progress >= 1) return stepCount - 1;
  return Math.min(stepCount - 1, Math.floor(clamp01(progress) * stepCount));
}

function fracFromProgress(progress: number, stepCount: number, step: number): number {
  if (stepCount <= 1 || progress >= 1) return 1;
  return clamp01(progress * stepCount - step);
}

export function useAnimationClock({
  stepCount,
  stepDurationMs = 1500,
  autoplay = true,
}: UseAnimationClockOptions): AnimationClock {
  const safeSteps = Math.max(1, stepCount);
  const totalDurationMs = safeSteps * Math.max(100, stepDurationMs);
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot,
  );

  const containerRef = useRef<HTMLElement | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number | null>(null);
  const progressRef = useRef<number>(0);
  const playingRef = useRef<boolean>(false);
  const endedRef = useRef<boolean>(false);
  const visibleRef = useRef<boolean>(false);
  const hasAutoplayedRef = useRef<boolean>(false);
  const resumeOnVisibleRef = useRef<boolean>(false);
  const tickRef = useRef<(now: number) => void>(() => {});

  const [progress, setProgress] = useState<number>(0);
  const [staticStep, setStaticStep] = useState<number | null>(null);
  const [playing, setPlaying] = useState<boolean>(false);
  const [ended, setEnded] = useState<boolean>(false);

  const cancelLoop = useCallback(() => {
    if (rafIdRef.current !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafIdRef.current);
    }
    rafIdRef.current = null;
    lastFrameTimeRef.current = null;
  }, []);

  const stopInternal = useCallback(
    (rememberForResume: boolean) => {
      if (rememberForResume && playingRef.current && !endedRef.current) {
        resumeOnVisibleRef.current = true;
      } else if (!rememberForResume) {
        resumeOnVisibleRef.current = false;
      }
      playingRef.current = false;
      setPlaying(false);
      cancelLoop();
    },
    [cancelLoop],
  );

  const scheduleNextFrame = useCallback(() => {
    if (typeof requestAnimationFrame !== "function") return;
    if (rafIdRef.current !== null) return;
    rafIdRef.current = requestAnimationFrame((now) => {
      tickRef.current(now);
    });
  }, []);

  const startLoop = useCallback(() => {
    if (reducedMotion || endedRef.current) return;
    if (typeof document !== "undefined" && document.hidden) {
      resumeOnVisibleRef.current = true;
      return;
    }
    resumeOnVisibleRef.current = false;
    setStaticStep(null);
    playingRef.current = true;
    setPlaying(true);
    lastFrameTimeRef.current = performance.now();
    scheduleNextFrame();
  }, [reducedMotion, scheduleNextFrame]);

  useEffect(() => {
    tickRef.current = (now: number) => {
      rafIdRef.current = null;
      if (!playingRef.current || reducedMotion) return;
      if (typeof document !== "undefined" && document.hidden) {
        stopInternal(true);
        return;
      }
      const prev = lastFrameTimeRef.current ?? now;
      // Clamp frame delta so waking from sleep/throttling never teleports the diagram.
      const dt = Math.min(Math.max(0, now - prev), 100);
      lastFrameTimeRef.current = now;

      const nextProgress = clamp01(progressRef.current + dt / totalDurationMs);
      progressRef.current = nextProgress;
      setProgress(nextProgress);

      if (nextProgress >= 1) {
        endedRef.current = true;
        playingRef.current = false;
        resumeOnVisibleRef.current = false;
        setEnded(true);
        setPlaying(false);
        return;
      }

      scheduleNextFrame();
    };
  }, [reducedMotion, scheduleNextFrame, stopInternal, totalDurationMs]);

  // Observe viewport intersection: autoplay once on enter, pause on leave.
  useEffect(() => {
    const el = containerRef.current;
    if (el === null || typeof IntersectionObserver === "undefined") {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry === undefined) return;
        const isVisible = entry.isIntersecting;
        visibleRef.current = isVisible;

        if (!isVisible) {
          stopInternal(true);
          return;
        }
        if (reducedMotion) {
          stopInternal(false);
          return;
        }
        if (typeof document !== "undefined" && document.hidden) {
          return;
        }
        if (resumeOnVisibleRef.current && !endedRef.current) {
          startLoop();
          return;
        }
        if (autoplay && !hasAutoplayedRef.current && !endedRef.current) {
          hasAutoplayedRef.current = true;
          startLoop();
        }
      },
      { threshold: 0.15 },
    );

    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelLoop();
    };
  }, [autoplay, cancelLoop, reducedMotion, startLoop, stopInternal]);

  // Pause immediately when the tab/window becomes hidden; resume if it was playing and visible.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibilityChange = () => {
      if (document.hidden) {
        stopInternal(true);
      } else if (resumeOnVisibleRef.current && visibleRef.current && !reducedMotion) {
        startLoop();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [reducedMotion, startLoop, stopInternal]);

  // Clean up any active animation frame on unmount.
  useEffect(() => cancelLoop, [cancelLoop]);

  const play = useCallback(() => {
    if (reducedMotion) return;
    if (endedRef.current) {
      progressRef.current = 0;
      endedRef.current = false;
      setProgress(0);
      setEnded(false);
    }
    hasAutoplayedRef.current = true;
    startLoop();
  }, [reducedMotion, startLoop]);

  const pause = useCallback(() => {
    stopInternal(false);
  }, [stopInternal]);

  const togglePlay = useCallback(() => {
    if (playingRef.current) {
      pause();
    } else {
      play();
    }
  }, [pause, play]);

  const replay = useCallback(() => {
    cancelLoop();
    progressRef.current = 0;
    endedRef.current = false;
    setProgress(0);
    setEnded(false);
    if (reducedMotion) {
      playingRef.current = false;
      resumeOnVisibleRef.current = false;
      setPlaying(false);
      setStaticStep(0);
      return;
    }
    setStaticStep(null);
    hasAutoplayedRef.current = true;
    startLoop();
  }, [cancelLoop, reducedMotion, startLoop]);

  const goToStep = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(safeSteps - 1, Math.round(index)));
      stopInternal(false);
      const nextProgress = safeSteps <= 1 ? 1 : (clamped + 1) / safeSteps;
      progressRef.current = nextProgress;
      const isFinal = clamped === safeSteps - 1;
      endedRef.current = isFinal;
      setProgress(nextProgress);
      setEnded(isFinal);
      setStaticStep(clamped);
    },
    [safeSteps, stopInternal],
  );

  const scrubTo = useCallback(
    (normalizedProgress: number) => {
      const clamped = clamp01(normalizedProgress);
      stopInternal(false);
      progressRef.current = clamped;
      const isFinal = clamped >= 1;
      endedRef.current = isFinal;
      setProgress(clamped);
      setEnded(isFinal);
      setStaticStep(null);
    },
    [stopInternal],
  );

  const restartForModeChange = useCallback(() => {
    cancelLoop();
    if (reducedMotion) {
      const target = staticStep ?? safeSteps - 1;
      const clamped = Math.max(0, Math.min(safeSteps - 1, target));
      progressRef.current = (clamped + 1) / safeSteps;
      setProgress(progressRef.current);
      setStaticStep(clamped);
      setPlaying(false);
      return;
    }
    progressRef.current = 0;
    endedRef.current = false;
    setProgress(0);
    setEnded(false);
    setStaticStep(null);
    if (visibleRef.current && !(typeof document !== "undefined" && document.hidden)) {
      hasAutoplayedRef.current = true;
      startLoop();
    } else {
      playingRef.current = false;
      setPlaying(false);
    }
  }, [cancelLoop, reducedMotion, safeSteps, startLoop, staticStep]);

  const effectivePlaying = reducedMotion ? false : playing;
  const effectiveEnded = reducedMotion ? false : ended;

  // Under prefers-reduced-motion, land on the final summary frame until the user chooses a step
  // (UI_GUIDE.md §0 C7), with zero animated loop.
  const activeStep =
    staticStep !== null
      ? staticStep
      : reducedMotion
        ? safeSteps - 1
        : stepFromProgress(progress, safeSteps);

  const effectiveStepProgress =
    reducedMotion || staticStep !== null ? 1 : fracFromProgress(progress, safeSteps, activeStep);

  return {
    containerRef,
    step: activeStep,
    progress: reducedMotion && staticStep === null ? 1 : progress,
    stepProgress: effectiveStepProgress,
    playing: effectivePlaying,
    ended: effectiveEnded,
    reducedMotion,
    play,
    pause,
    togglePlay,
    replay,
    goToStep,
    scrubTo,
    restartForModeChange,
  };
}
