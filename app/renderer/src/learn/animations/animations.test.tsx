// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/animations.test.tsx — unit tests for the 3Blue1Brown-style
// SVG Learn animations: clock lifecycle (IntersectionObserver, document.hidden, reduced motion,
// replay), dedicated per-block visuals with no sibling-method tabs, and full registry coverage.
import "@/i18n";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CV_METHODS,
  KFoldAnimation,
  MODEL_METHODS,
  ModelAnimation,
  PREPROCESS_MODES,
  PLOT_METHODS,
  PreprocessAnimation,
  SELECTION_MODES,
  SelectionAnimation,
  SPLIT_METHODS,
  DATA_METHODS,
  EXPLORE_METHODS,
  STATS_METHODS,
  getAnimationForBlock,
} from "./index";
import { listLearnBlockIds } from "../registry";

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

describe("KFoldAnimation and validation visuals", () => {
  it("renders one dedicated visual per validate method with no sibling-method tabs", () => {
    expect(CV_METHODS).toHaveLength(15);

    for (const method of CV_METHODS) {
      const { unmount } = render(<KFoldAnimation initialMode={method} />);
      const stage = document.querySelector("[data-motion='explain']");
      expect(stage).not.toBeNull();
      expect(document.querySelector('[role="tablist"]')).toBeNull();
      expect(document.querySelector('[role="tab"]')).toBeNull();
      const svg = screen.getByRole("img");
      expect(svg.getAttribute("data-cv-method")).toBe(method);
      expect(svg.querySelector(`[data-validate-scene='${method}']`)).not.toBeNull();
      unmount();
    }
  });

  it("plays once when visible, pauses when hidden or scrolled out of view, and replays", () => {
    render(<KFoldAnimation initialMode="kfold" />);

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
    render(<KFoldAnimation initialMode="kfold" />);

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
    expect(document.querySelector('[role="tablist"]')).toBeNull();
  });
});

describe("Motion: Reduced of All settings", () => {
  afterEach(() => {
    delete document.documentElement.dataset["motion"];
  });

  it("stops the loop as the system setting does", () => {
    document.documentElement.dataset["motion"] = "reduced";
    render(<KFoldAnimation initialMode="kfold" />);

    const stage = document.querySelector("[data-motion='explain']");
    triggerIntersection(true);

    expect(stage?.getAttribute("data-reduced-motion")).toBe("true");
    expect(stage?.getAttribute("data-playing")).toBe("false");
    expect(rafQueue.length).toBe(0);
  });
});

describe("Family visuals", () => {
  it("renders dedicated Preprocess visuals for all 19 methods with no tabs", () => {
    expect(PREPROCESS_MODES).toHaveLength(19);
    for (const mode of PREPROCESS_MODES) {
      const { unmount } = render(<PreprocessAnimation initialMode={mode} />);
      const svg = screen.getByRole("img");
      expect(svg.getAttribute("data-preprocess-mode")).toBe(mode);
      expect(svg.querySelector(`[data-preprocess-scene='${mode}']`)).not.toBeNull();
      expect(document.querySelector('[role="tablist"]')).toBeNull();
      unmount();
    }
  });

  it("renders dedicated Selection visuals for all 6 methods with no tabs", () => {
    expect(SELECTION_MODES).toHaveLength(6);
    for (const mode of SELECTION_MODES) {
      const { unmount } = render(<SelectionAnimation initialMode={mode} />);
      const svg = screen.getByRole("img");
      expect(svg.getAttribute("data-selection-mode")).toBe(mode);
      expect(svg.querySelector(`[data-selection-scene='${mode}']`)).not.toBeNull();
      expect(document.querySelector('[role="tablist"]')).toBeNull();
      unmount();
    }
  });

  it("renders dedicated Model visuals for all 12 methods", () => {
    expect(MODEL_METHODS).toHaveLength(12);
    for (const mode of MODEL_METHODS) {
      const { unmount } = render(<ModelAnimation initialMode={mode} />);
      const svg = screen.getByRole("img");
      expect(svg.getAttribute("data-model-mode")).toBe(mode);
      expect(svg.querySelector(`[data-model-scene='${mode}']`)).not.toBeNull();
      unmount();
    }
  });

  it("renders dedicated Split/Data visuals for every split and data method", () => {
    expect(SPLIT_METHODS).toHaveLength(6);
    expect(DATA_METHODS).toHaveLength(6);
    for (const mode of [...SPLIT_METHODS, ...DATA_METHODS]) {
      const entry = getAnimationForBlock(
        SPLIT_METHODS.includes(mode as (typeof SPLIT_METHODS)[number])
          ? `split.${mode}`
          : `data.${mode}`,
      );
      expect(entry).not.toBeNull();
      if (entry !== null) {
        const { unmount } = render(<entry.Component />);
        const svg = screen.getByRole("img");
        expect(svg.getAttribute("data-split-data-mode")).toBe(mode);
        expect(svg.querySelector(`[data-split-scene='${mode}']`)).not.toBeNull();
        unmount();
      }
    }
  });

  it("renders dedicated Explore/Stats/Plot visuals for every method", () => {
    expect(EXPLORE_METHODS).toHaveLength(6);
    expect(STATS_METHODS).toHaveLength(5);
    expect(PLOT_METHODS).toHaveLength(11);
    for (const mode of [...EXPLORE_METHODS, ...STATS_METHODS, ...PLOT_METHODS]) {
      const prefix = EXPLORE_METHODS.includes(mode as (typeof EXPLORE_METHODS)[number])
        ? "explore"
        : STATS_METHODS.includes(mode as (typeof STATS_METHODS)[number])
          ? "stats"
          : "plot";
      const entry = getAnimationForBlock(`${prefix}.${mode}`);
      expect(entry).not.toBeNull();
      if (entry !== null) {
        const { unmount } = render(<entry.Component />);
        const svg = screen.getByRole("img");
        expect(svg.querySelector("[data-explore-scene]")).not.toBeNull();
        expect(document.querySelector('[role="tablist"]')).toBeNull();
        unmount();
      }
    }
  });

  it("renders static step buttons under reduced motion for the new dedicated animations", () => {
    mockReducedMotion = true;
    render(<ModelAnimation initialMode="knn" />);
    const stage = document.querySelector("[data-motion='explain']");
    expect(stage?.getAttribute("data-reduced-motion")).toBe("true");
    expect(stage?.getAttribute("data-step")).toBe("4");
    const stepButtons = screen.getAllByRole("button", { name: /^step \d$/i });
    expect(stepButtons).toHaveLength(5);
    fireEvent.click(stepButtons[1] as HTMLButtonElement);
    expect(stage?.getAttribute("data-step")).toBe("1");
    expect(rafQueue.length).toBe(0);
  });
});

describe("getAnimationForBlock", () => {
  it("returns a dedicated non-null animation for 100% of Learn blocks (all 86)", () => {
    const ids = listLearnBlockIds();
    expect(ids).toHaveLength(86);
    for (const id of ids) {
      const entry = getAnimationForBlock(id);
      expect(entry, `missing animation for ${id}`).not.toBeNull();
    }
    expect(getAnimationForBlock("unknown.block")).toBeNull();
  });

  it("mounts every registered animation as valid SVG with data-motion=explain and no tablist", () => {
    for (const id of listLearnBlockIds()) {
      const entry = getAnimationForBlock(id);
      expect(entry).not.toBeNull();
      if (entry === null) continue;
      const { unmount } = render(<entry.Component />);
      const stage = document.querySelector("[data-motion='explain']");
      expect(stage, `stage missing for ${id}`).not.toBeNull();
      const svg = screen.getByRole("img");
      expect(svg.tagName.toLowerCase()).toBe("svg");
      expect(svg.getAttribute("viewBox")).toBe("0 0 600 220");
      expect(
        svg.querySelectorAll("path, rect, circle, line, text, ellipse, polygon").length,
      ).toBeGreaterThan(0);
      expect(document.querySelectorAll('[role="tablist"]').length).toBe(0);
      expect(document.querySelectorAll('[role="tab"]').length).toBe(0);
      // Each block's SVG carries its own mode/block discriminator.
      const discriminator = Array.from(svg.attributes).find(
        (attr) => attr.name.startsWith("data-") && attr.name !== "data-motion",
      );
      expect(discriminator, `no mode discriminator on ${id}`).toBeDefined();
      unmount();
    }
  });
});
