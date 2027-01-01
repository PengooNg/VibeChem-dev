// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/useHoldRepeat.test.tsx — unit tests for press-and-hold repeat timing,
// ramping, keyboard activation, and clean stop conditions.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  HOLD_DELAY_MS,
  INITIAL_REPEAT_MS,
  MIN_REPEAT_MS,
  RAMP_FACTOR,
  useHoldRepeat,
} from "./useHoldRepeat";

function TestButton({
  onStep,
  onEnd,
  disabled = false,
}: {
  onStep: () => void;
  onEnd?: () => void;
  disabled?: boolean;
}) {
  const hold = useHoldRepeat({ onStep, onEnd, disabled });
  return (
    <button type="button" aria-disabled={disabled} {...hold}>
      Step
    </button>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useHoldRepeat", () => {
  it("steps once immediately on primary pointerDown, waits 380 ms, then ramps from 110 ms down to 40 ms", () => {
    const onStep = vi.fn();
    const onEnd = vi.fn();
    render(<TestButton onStep={onStep} onEnd={onEnd} />);
    const button = screen.getByRole("button", { name: "Step" });

    // Non-primary button is ignored.
    fireEvent.pointerDown(button, { button: 2 });
    expect(onStep).not.toHaveBeenCalled();

    // Primary button fires immediately once.
    fireEvent.pointerDown(button, { button: 0 });
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();

    // Just before the hold delay: still only the initial step.
    act(() => {
      vi.advanceTimersByTime(HOLD_DELAY_MS - 1);
    });
    expect(onStep).toHaveBeenCalledTimes(1);

    // At 380 ms: first repeat fires.
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onStep).toHaveBeenCalledTimes(2);

    // Second repeat fires after 110 ms.
    act(() => {
      vi.advanceTimersByTime(INITIAL_REPEAT_MS - 1);
    });
    expect(onStep).toHaveBeenCalledTimes(2);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onStep).toHaveBeenCalledTimes(3);

    // Next interval ramps by 0.88x.
    const ramped = Math.max(MIN_REPEAT_MS, INITIAL_REPEAT_MS * RAMP_FACTOR);
    act(() => {
      vi.advanceTimersByTime(Math.ceil(ramped));
    });
    expect(onStep).toHaveBeenCalledTimes(4);

    // After sustained hold, interval reaches the 40 ms floor and stays steady.
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    const beforeFloorWindow = onStep.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(MIN_REPEAT_MS * 5);
    });
    expect(onStep.mock.calls.length - beforeFloorWindow).toBe(5);

    // Release stops repeating and calls onEnd once.
    fireEvent.pointerUp(button);
    expect(onEnd).toHaveBeenCalledTimes(1);
    const afterRelease = onStep.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onStep).toHaveBeenCalledTimes(afterRelease);
    // Repeated pointerUp/leave does not double-fire onEnd.
    fireEvent.pointerLeave(button);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("stops cleanly on pointerLeave, pointerCancel, and window blur", () => {
    const onStep = vi.fn();
    const onEnd = vi.fn();
    render(<TestButton onStep={onStep} onEnd={onEnd} />);
    const button = screen.getByRole("button", { name: "Step" });

    for (const stopAction of [
      () => fireEvent.pointerLeave(button),
      () => fireEvent.pointerCancel(button),
      () => fireEvent(window, new Event("blur")),
    ]) {
      onStep.mockReset();
      onEnd.mockReset();
      fireEvent.pointerDown(button, { button: 0 });
      expect(onStep).toHaveBeenCalledTimes(1);
      stopAction();
      expect(onEnd).toHaveBeenCalledTimes(1);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(onStep).toHaveBeenCalledTimes(1);
    }
  });

  it("stops immediately when disabled becomes true mid-hold and on unmount", () => {
    const onStep = vi.fn();
    const onEnd = vi.fn();
    const { rerender, unmount } = render(<TestButton onStep={onStep} onEnd={onEnd} />);
    const button = screen.getByRole("button", { name: "Step" });

    fireEvent.pointerDown(button, { button: 0 });
    expect(onStep).toHaveBeenCalledTimes(1);
    rerender(<TestButton onStep={onStep} onEnd={onEnd} disabled />);
    expect(onEnd).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onStep).toHaveBeenCalledTimes(1);

    // Re-enable, hold, then unmount mid-hold.
    onStep.mockReset();
    onEnd.mockReset();
    rerender(<TestButton onStep={onStep} onEnd={onEnd} disabled={false} />);
    fireEvent.pointerDown(button, { button: 0 });
    expect(onStep).toHaveBeenCalledTimes(1);
    unmount();
    expect(onEnd).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onStep).toHaveBeenCalledTimes(1);
  });

  it("triggers single step on keyboard click (detail === 0) without double-firing on pointer clicks", () => {
    const onStep = vi.fn();
    const onEnd = vi.fn();
    render(<TestButton onStep={onStep} onEnd={onEnd} />);
    const button = screen.getByRole("button", { name: "Step" });

    // Real pointer click sequence: pointerDown -> pointerUp -> click(detail: 1).
    fireEvent.pointerDown(button, { button: 0 });
    fireEvent.pointerUp(button);
    fireEvent.click(button, { detail: 1 });
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);

    // Keyboard activation (Enter/Space) fires click with detail === 0.
    fireEvent.click(button, { detail: 0 });
    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onEnd).toHaveBeenCalledTimes(2);
  });
});
