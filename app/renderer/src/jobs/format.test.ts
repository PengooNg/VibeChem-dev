// SPDX-License-Identifier: GPL-3.0-or-later
// Unit tests for Jobs panel formatting helpers (T4.09).
import { describe, expect, it } from "vitest";

import { defaultCores, formatSeconds, progressPercent } from "./format";

describe("jobs/format", () => {
  it("computes default cores matching the engine's physical-core rule", () => {
    expect(defaultCores(24)).toBe(14);
    expect(defaultCores(16)).toBe(6);
    expect(defaultCores(10)).toBe(3);
    expect(defaultCores(4)).toBe(3);
    expect(defaultCores(2)).toBe(2);
    expect(defaultCores(1)).toBe(1);
  });

  it("clamps progress percentage to 0..100", () => {
    expect(progressPercent(0, 0)).toBe(0);
    expect(progressPercent(512, 930)).toBe(55);
    expect(progressPercent(1394, 1395)).toBe(99); // 100 only when every task is done
    expect(progressPercent(10, 5)).toBe(100);
    expect(progressPercent(-1, 5)).toBe(0);
  });

  it("formats ETA and duration seconds cleanly", () => {
    expect(formatSeconds(null)).toBe("—");
    expect(formatSeconds(undefined)).toBe("—");
    expect(formatSeconds(-5)).toBe("—");
    expect(formatSeconds(0)).toBe("0 s");
    expect(formatSeconds(0.4)).toBe("< 1 s");
    expect(formatSeconds(41)).toBe("41 s");
    expect(formatSeconds(135)).toBe("2m 15s");
    expect(formatSeconds(3665)).toBe("1h 01m");
  });
});
