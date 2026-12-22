// SPDX-License-Identifier: GPL-3.0-or-later
// Unit tests for Jobs panel formatting helpers (T4.09).
import { describe, expect, it } from "vitest";

import i18n from "@/i18n";
import { EMPTY_HUD } from "@/state/run";

import { defaultCores, formatSeconds, jobPercent, pillText, progressPercent } from "./format";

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

  it("counts the blocks of a finished run: 1 block, 2 blocks, never 0 blocks (F-14)", () => {
    const t = i18n.t.bind(i18n);
    const done = { ...EMPTY_HUD, kind: "done" as const, durationS: 0.1 };
    expect(pillText(done, "", 0, t)).toBe("Done · 00:00.1");
    expect(pillText({ ...done, doneNodes: ["a"] }, "", 0, t)).toBe("Done · 1 block · 00:00.1");
    expect(pillText({ ...done, doneNodes: ["a", "b"] }, "", 0, t)).toBe(
      "Done · 2 blocks · 00:00.1",
    );
  });

  it("shows why a run failed when no block did (R124)", () => {
    const t = i18n.t.bind(i18n);
    const failure = {
      code: "RUN_OUT_OF_MEMORY",
      messageKey: "errors.run.out_of_memory",
      params: {},
    };
    const hud = { ...EMPTY_HUD, kind: "error" as const, failure };
    expect(pillText(hud, "PLS", 0, t)).toMatch(/^Out of memory/);
    expect(pillText({ ...hud, failedNodeId: "nd_pls" }, "PLS", 0, t)).toBe("Stopped at PLS");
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
