// SPDX-License-Identifier: GPL-3.0-or-later
// Unit tests for Jobs panel formatting helpers (T4.09).
import { describe, expect, it } from "vitest";

import i18n from "@/i18n";
import { EMPTY_HUD } from "@/state/run";

import {
  defaultCores,
  formatClock,
  formatSeconds,
  jobPercent,
  pillText,
  progressPercent,
} from "./format";

describe("jobs/format", () => {
  it("computes default cores matching the engine's physical-core rule", () => {
    expect(defaultCores(24)).toBe(8);
    expect(defaultCores(12)).toBe(4);
    expect(defaultCores(8)).toBe(2);
    expect(defaultCores(6)).toBe(2);
    expect(defaultCores(4)).toBe(1);
    expect(defaultCores(1)).toBe(1);
  });

  it("clamps progress percentage to 0..100", () => {
    expect(progressPercent(0, 0)).toBe(0);
    expect(progressPercent(512, 930)).toBe(55);
    expect(progressPercent(1394, 1395)).toBe(99); // 100 only when every task is done
    expect(progressPercent(10, 5)).toBe(100);
    expect(progressPercent(-1, 5)).toBe(0);
  });

  it("never shows a finished job below 100 % (F-14)", () => {
    expect(jobPercent("succeeded", 0, 0)).toBe(100);
    expect(jobPercent("succeeded", 2, 5)).toBe(100);
    expect(jobPercent("running", 0, 0)).toBe(0);
    expect(jobPercent("failed", 2, 4)).toBe(50);
  });

  it("says that a run is done, and how long it took when that is worth a word", () => {
    const t = i18n.t.bind(i18n);
    const done = { ...EMPTY_HUD, kind: "done" as const };
    expect(pillText({ ...done, durationS: 0.1 }, null, t)).toBe("Done");
    expect(pillText({ ...done, durationS: 5.1 }, null, t)).toBe("Done in 5 s");
    expect(pillText({ ...done, durationS: 135 }, null, t)).toBe("Done in 2 min 15 s");
  });

  it("shows why a run failed when no block did (R124)", () => {
    const t = i18n.t.bind(i18n);
    const failure = {
      code: "RUN_OUT_OF_MEMORY",
      messageKey: "errors.run.out_of_memory",
      params: {},
    };
    const hud = { ...EMPTY_HUD, kind: "error" as const, failure };
    expect(pillText(hud, "PLS", t)).toMatch(/out of memory/i);
    expect(pillText({ ...hud, failedNodeId: "nd_pls" }, "PLS", t)).toBe("Stopped at PLS");
  });

  it("formats the elapsed run clock with tenths", () => {
    expect(formatClock(null)).toBe("0.0 s");
    expect(formatClock(-1)).toBe("0.0 s");
    expect(formatClock(0)).toBe("0.0 s");
    expect(formatClock(4.2)).toBe("4.2 s");
    expect(formatClock(59.99)).toBe("59.9 s");
    expect(formatClock(60)).toBe("1:00");
    expect(formatClock(62.3)).toBe("1:02");
    expect(formatClock(3665)).toBe("1:01:05");
    // The pill keeps 9ch for it, so no time may be longer (C16).
    for (const s of [9.9, 59.9, 102, 3599, 36_000, 359_999]) {
      expect(formatClock(s).length).toBeLessThanOrEqual(9);
    }
  });

  it("shows the ETA in the running pill text too", () => {
    const t = i18n.t.bind(i18n);
    const hud = { ...EMPTY_HUD, kind: "running" as const, runNodes: ["a", "b"], etaS: 41 };
    expect(pillText(hud, "SNV", t)).toBe("Running SNV, 1 of 2 · about 41 s left");
    expect(pillText({ ...hud, etaS: 0 }, "SNV", t)).toBe("Running SNV, 1 of 2");
  });

  it("formats ETA and duration seconds cleanly", () => {
    expect(formatSeconds(null)).toBe("—");
    expect(formatSeconds(undefined)).toBe("—");
    expect(formatSeconds(-5)).toBe("—");
    expect(formatSeconds(0)).toBe("0 s");
    expect(formatSeconds(0.4)).toBe("< 1 s");
    expect(formatSeconds(41)).toBe("41 s");
    expect(formatSeconds(135)).toBe("2 min 15 s");
    expect(formatSeconds(3665)).toBe("1 h 1 min");
  });
});
