// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/animations.test.tsx — unit tests for the 3Blue1Brown-style
// SVG Learn animations: clock lifecycle (IntersectionObserver, document.hidden, reduced motion,
// replay), KFoldAnimation method switching, PreprocessAnimation, SelectionAnimation, and registry.
import "@/i18n";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CV_METHODS,
  KFoldAnimation,
  PREPROCESS_MODES,
  PreprocessAnimation,
  SELECTION_MODES,
  SelectionAnimation,
  getAnimationForBlock,
} from "./index";

type ObserverCallback = (entries: Partial<IntersectionObserverEntry>[]) => void;

let observerCallbacks: ObserverCallback[] = [];
let mockReducedMotion = false;
let hiddenValue = false;
let rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
let nextRafId = 1;
let nowMs = 0;
let mediaListeners: Set<(e: MediaQueryListEvent) => void> = new Set();

function triggerIntersection(isIntersecting: boolean): void {
  act(() => {
    for (const cb of observerCallbacks) {
      cb([{ isIntersecting }]);
    }
  });
}

function setDocumentHidden(hidden: boolean): void {
  hiddenValue = hidden;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

function flushRafFrames(count: number, stepMs = 100): void {
  for (let i = 0; i < count; i += 1) {
    const batch = rafQueue;
    rafQueue = [];
    nowMs += stepMs;
    act(() => {
      for (const item of batch) {
        item.cb(nowMs);
      }
    });
  }
}

beforeEach(() => {
  observerCallbacks = [];
  mockReducedMotion = false;
  hiddenValue = false;
  rafQueue = [];
  nextRafId = 1;
  nowMs = 0;
  mediaListeners = new Set();

  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hiddenValue,
  });

  vi.stubGlobal(
    "IntersectionObserver",
    class MockIntersectionObserver {
      constructor(cb: ObserverCallback) {
        observerCallbacks.push(cb);
      }
      observe(): void {
        // Controlled manually via triggerIntersection().
      }
      unobserve(): void {
        // No-op in mock.
      }
      disconnect(): void {
        // No-op in mock.
      }
    },
  );

  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("prefers-reduced-motion") ? mockReducedMotion : false,
      media: query,
      onchange: null,
      addEventListener: (_event: string, listener: (e: MediaQueryListEvent) => void) => {
        mediaListeners.add(listener);
      },
      removeEventListener: (_event: string, listener: (e: MediaQueryListEvent) => void) => {
        mediaListeners.delete(listener);
      },
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );

  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = nextRafId;
    nextRafId += 1;
    rafQueue.push({ id, cb });
    return id;
  });

  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    rafQueue = rafQueue.filter((item) => item.id !== id);
  });

  vi.spyOn(performance, "now").mockImplementation(() => nowMs);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("KFoldAnimation", () => {
  it("switches cleanly between all 6 CV methods on the shared 15-sample strip", () => {
    render(<KFoldAnimation initialMethod="kfold" />);

    expect(CV_METHODS).toEqual([
      "kfold",
      "venetian",
      "contiguous",
      "group_kfold",
      "loo",
      "nested_cv",
    ]);

    const svg = screen.getByRole("img");
    expect(svg.querySelectorAll("[data-sample-tile]").length).toBe(15);

    const methodExpectations: Array<{
      id: (typeof CV_METHODS)[number];
      label: RegExp;
    }> = [
      { id: "venetian", label: /venetian/i },
      { id: "contiguous", label: /contiguous/i },
      { id: "group_kfold", label: /group/i },
      { id: "loo", label: /loo|leave-one-out/i },
      { id: "nested_cv", label: /nested/i },
      { id: "kfold", label: /^k-fold$/i },
    ];

    for (const { id, label } of methodExpectations) {
      const btn = screen.getByRole("tab", { name: label });
      fireEvent.click(btn);
      expect(btn.getAttribute("aria-selected")).toBe("true");
      expect(svg.getAttribute("data-cv-method")).toBe(id);
      expect(svg.querySelectorAll("[data-sample-tile]").length).toBe(15);
    }

    // Group K-Fold keeps replicate group tags visible so replicates stay together in one fold bin.
    fireEvent.click(screen.getByRole("tab", { name: /group/i }));
    expect(svg.querySelectorAll("[data-group-tag]").length).toBe(15);
    const stepButtons = screen.queryAllByRole("slider");
    expect(stepButtons.length).toBeGreaterThan(0);
    // Scrub to Step 2+ (partitioned) and verify all 'A' tiles share one tightly clustered x range.
    fireEvent.change(stepButtons[0] as HTMLInputElement, { target: { value: "500" } });
    const groupATiles = Array.from(svg.querySelectorAll("[data-sample-tile]")).filter(
      (el) => el.querySelector("[data-group-tag='A']") !== null,
    );
    expect(groupATiles.length).toBe(3);
    const groupAXs = groupATiles.map((el) => {
      const m = /translate\(([-0-9.]+)/.exec(el.getAttribute("transform") ?? "");
      return Number(m?.[1] ?? NaN);
    });
    expect(Math.max(...groupAXs) - Math.min(...groupAXs)).toBeLessThan(80);

    // Nested CV renders distinct outer and inner fold markers.
    fireEvent.click(screen.getByRole("tab", { name: /nested/i }));
    expect(svg.getAttribute("data-cv-method")).toBe("nested_cv");
    expect(svg.querySelector("[data-nested-layer='outer']")).not.toBeNull();
    expect(svg.querySelector("[data-nested-layer='inner']")).not.toBeNull();
  });

  it("plays once when visible, pauses when hidden or scrolled out of view, and replays", () => {
    render(<KFoldAnimation initialMethod="kfold" />);

    const stage = document.querySelector("[data-motion='explain']");
    expect(stage).not.toBeNull();
    expect(stage?.getAttribute("data-playing")).toBe("false");
    expect(rafQueue.length).toBe(0);

    // Become visible → autoplays once.
    triggerIntersection(true);
    expect(stage?.getAttribute("data-playing")).toBe("true");
    expect(rafQueue.length).toBeGreaterThan(0);

    // Advance partway.
    flushRafFrames(5, 250);
    expect(stage?.getAttribute("data-playing")).toBe("true");

    // Document hidden → pauses immediately.
    setDocumentHidden(true);
    expect(stage?.getAttribute("data-playing")).toBe("false");
    expect(rafQueue.length).toBe(0);

    // Document visible again → resumes while still intersecting.
    setDocumentHidden(false);
    expect(stage?.getAttribute("data-playing")).toBe("true");

    // Scrolled out of view → pauses immediately.
    triggerIntersection(false);
    expect(stage?.getAttribute("data-playing")).toBe("false");
    expect(rafQueue.length).toBe(0);

    // Resume via visibility and run to completion (plays once).
    triggerIntersection(true);
    flushRafFrames(80, 300);
    expect(stage?.getAttribute("data-playing")).toBe("false");
    expect(stage?.getAttribute("data-ended")).toBe("true");
    expect(stage?.getAttribute("data-step")).toBe("4");

    // Replay resets to Step 1 and restarts playback.
    const replayBtn = screen.getByRole("button", { name: /replay/i });
    fireEvent.click(replayBtn);
    expect(stage?.getAttribute("data-step")).toBe("0");
    expect(stage?.getAttribute("data-ended")).toBe("false");
    expect(stage?.getAttribute("data-playing")).toBe("true");
  });

  it("disables animation loop and exposes static step controls under prefers-reduced-motion", () => {
    mockReducedMotion = true;
    render(<KFoldAnimation initialMethod="kfold" />);

    const stage = document.querySelector("[data-motion='explain']");
    expect(stage?.getAttribute("data-reduced-motion")).toBe("true");
    expect(stage?.getAttribute("data-playing")).toBe("false");

    // Even when visible, no animation loop starts.
    triggerIntersection(true);
    expect(stage?.getAttribute("data-playing")).toBe("false");
    expect(rafQueue.length).toBe(0);

    // Static step selector buttons (Step 1 .. Step 5) allow manual navigation.
    for (let s = 1; s <= 5; s += 1) {
      const stepBtn = screen.getByRole("button", { name: new RegExp(`^step ${s}$`, "i") });
      fireEvent.click(stepBtn);
      expect(stepBtn.getAttribute("aria-pressed")).toBe("true");
      expect(stage?.getAttribute("data-step")).toBe(String(s - 1));
      expect(rafQueue.length).toBe(0);
    }
  });
});

describe("Motion: Reduced of All settings", () => {
  afterEach(() => {
    delete document.documentElement.dataset["motion"];
  });

  it("stops the loop as the system setting does", () => {
    document.documentElement.dataset["motion"] = "reduced";
    render(<KFoldAnimation initialMethod="kfold" />);

    const stage = document.querySelector("[data-motion='explain']");
    triggerIntersection(true);

    expect(stage?.getAttribute("data-reduced-motion")).toBe("true");
    expect(stage?.getAttribute("data-playing")).toBe("false");
    expect(rafQueue.length).toBe(0);
  });
});

describe("PreprocessAnimation", () => {
  it("supports SNV, Savitzky-Golay, and Baseline modes with pure SVG curves", () => {
    render(<PreprocessAnimation initialMode="snv" />);
    expect(PREPROCESS_MODES).toEqual(["snv", "savgol", "baseline"]);

    const svg = screen.getByRole("img");
    expect(svg.getAttribute("data-preprocess-mode")).toBe("snv");
    expect(svg.querySelectorAll("path[data-spectrum-curve]").length).toBe(5);

    fireEvent.click(screen.getByRole("tab", { name: /savitzky/i }));
    expect(svg.getAttribute("data-preprocess-mode")).toBe("savgol");
    expect(svg.querySelector("[data-savgol-window]")).not.toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /baseline/i }));
    expect(svg.getAttribute("data-preprocess-mode")).toBe("baseline");
    expect(svg.querySelector("[data-baseline-curve]")).not.toBeNull();
  });
});

describe("SelectionAnimation", () => {
  it("supports iPLS and CARS modes", () => {
    render(<SelectionAnimation initialMode="ipls" />);
    expect(SELECTION_MODES).toEqual(["ipls", "cars"]);

    const svg = screen.getByRole("img");
    expect(svg.getAttribute("data-selection-mode")).toBe("ipls");
    expect(svg.querySelectorAll("[data-ipls-interval]").length).toBeGreaterThanOrEqual(6);

    fireEvent.click(screen.getByRole("tab", { name: /cars/i }));
    expect(svg.getAttribute("data-selection-mode")).toBe("cars");
    expect(svg.querySelectorAll("[data-cars-band]").length).toBeGreaterThanOrEqual(20);
  });
});

describe("getAnimationForBlock", () => {
  it("resolves expected block IDs and returns null for unmapped blocks", () => {
    expect(getAnimationForBlock("validate.kfold")?.initialMode).toBe("kfold");
    expect(getAnimationForBlock("validate.venetian_blinds")?.initialMode).toBe("venetian");
    expect(getAnimationForBlock("validate.contiguous_blocks")?.initialMode).toBe("contiguous");
    expect(getAnimationForBlock("validate.group_kfold")?.initialMode).toBe("group_kfold");
    expect(getAnimationForBlock("validate.loo")?.initialMode).toBe("loo");
    expect(getAnimationForBlock("validate.nested_cv")?.initialMode).toBe("nested_cv");
    expect(getAnimationForBlock("preprocess.snv")?.initialMode).toBe("snv");
    expect(getAnimationForBlock("preprocess.savgol")?.initialMode).toBe("savgol");
    expect(getAnimationForBlock("preprocess.baseline")?.initialMode).toBe("baseline");
    expect(getAnimationForBlock("select.ipls")?.initialMode).toBe("ipls");
    expect(getAnimationForBlock("select.cars")?.initialMode).toBe("cars");
    expect(getAnimationForBlock("unknown.block")).toBeNull();
    expect(getAnimationForBlock("data.dataset")).toBeNull();

    // Returned component mounts cleanly with zero required props.
    const entry = getAnimationForBlock("validate.group_kfold");
    expect(entry).not.toBeNull();
    if (entry !== null) {
      render(<entry.Component />);
      expect(screen.getByRole("img").getAttribute("data-cv-method")).toBe("group_kfold");
    }
  });
});
