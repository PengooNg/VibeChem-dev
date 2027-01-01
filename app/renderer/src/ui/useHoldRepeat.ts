// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/useHoldRepeat.ts — press-and-hold repeat for stepper buttons.
//
// Primary pointer press steps once immediately, waits 380 ms, then repeats starting at 110 ms and
// ramping smoothly down to 40 ms (`Math.max(40, interval * 0.88)`). Release, pointer leave/cancel,
// window blur, becoming disabled, or unmount stops cleanly and calls `onEnd` once so callers can
// commit one undo entry. Keyboard Enter/Space steps once via `onClick` (`event.detail === 0`).
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
} from "react";

export const HOLD_DELAY_MS = 380;
export const INITIAL_REPEAT_MS = 110;
export const MIN_REPEAT_MS = 40;
export const RAMP_FACTOR = 0.88;

export interface UseHoldRepeatOptions {
  /** Called once on press, repeatedly while held, and once on keyboard activation. */
  onStep: () => void;
  /** Called once when a pointer hold or keyboard activation ends. */
  onEnd?: () => void;
  /** Ignores presses and immediately stops any active hold when true. */
  disabled?: boolean;
}

export interface HoldRepeatProps {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onPointerLeave: () => void;
  onClick: (event: ReactMouseEvent<HTMLElement>) => void;
}

export function useHoldRepeat({
  onStep,
  onEnd,
  disabled = false,
}: UseHoldRepeatOptions): HoldRepeatProps {
  const latest = useRef({ onStep, onEnd, disabled });
  useEffect(() => {
    latest.current = { onStep, onEnd, disabled };
  });

  const activeRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blurAbortRef = useRef<AbortController | null>(null);

  const clearTimers = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    blurAbortRef.current?.abort();
    blurAbortRef.current = null;
  }, []);

  const stop = useCallback(() => {
    clearTimers();
    if (!activeRef.current) return;
    activeRef.current = false;
    latest.current.onEnd?.();
  }, [clearTimers]);

  useEffect(() => {
    if (disabled) stop();
  }, [disabled, stop]);

  useEffect(
    () => () => {
      clearTimers();
      if (activeRef.current) {
        activeRef.current = false;
        latest.current.onEnd?.();
      }
    },
    [clearTimers],
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (disabled || event.button !== 0) return;
      clearTimers();
      activeRef.current = true;
      const controller = new AbortController();
      blurAbortRef.current = controller;
      window.addEventListener("blur", stop, { signal: controller.signal });

      latest.current.onStep();
      if (!activeRef.current) return;

      const schedule = (interval: number) => {
        timerRef.current = setTimeout(() => {
          if (!activeRef.current || latest.current.disabled) {
            stop();
            return;
          }
          latest.current.onStep();
          if (!activeRef.current || latest.current.disabled) return;
          schedule(Math.max(MIN_REPEAT_MS, interval * RAMP_FACTOR));
        }, interval);
      };

      timerRef.current = setTimeout(() => {
        if (!activeRef.current || latest.current.disabled) {
          stop();
          return;
        }
        latest.current.onStep();
        if (!activeRef.current || latest.current.disabled) return;
        schedule(INITIAL_REPEAT_MS);
      }, HOLD_DELAY_MS);
    },
    [clearTimers, disabled, stop],
  );

  const onClick = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      // Keyboard Enter/Space (and synthetic test clicks) have detail === 0; pointer clicks already stepped.
      if (disabled || event.detail !== 0) return;
      latest.current.onStep();
      latest.current.onEnd?.();
    },
    [disabled],
  );

  return {
    onPointerDown,
    onPointerUp: stop,
    onPointerCancel: stop,
    onPointerLeave: stop,
    onClick,
  };
}
