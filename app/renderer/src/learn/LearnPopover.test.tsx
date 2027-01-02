// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/LearnPopover.test.tsx — unit tests for LearnPopover (C8, §7, §7.1).
import "@/i18n";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LEARN_CLOSE_DELAY_MS, LEARN_OPEN_DELAY_MS, LearnPopover } from "./LearnPopover";
import { clearLearnCache, registerLearnContent } from "./registry";
import type { LearnContent } from "./types";

const cleanups: Array<() => void> = [];

afterEach(() => {
  cleanup();
  while (cleanups.length > 0) cleanups.pop()?.();
  clearLearnCache();
});

describe("LearnPopover", () => {
  it("uses UI_GUIDE §0 C8 timing constants (400 ms open, 150 ms close)", () => {
    expect(LEARN_OPEN_DELAY_MS).toBe(400);
    expect(LEARN_CLOSE_DELAY_MS).toBe(150);
  });

  it("opens at once on keyboard focus without advancing the 400 ms hover delay (R106 S4 (13))", () => {
    vi.useFakeTimers();
    try {
      render(
        <LearnPopover
          blockId="preprocess.snv"
          title="SNV"
          classLabel="Preprocess"
          onLearnMore={vi.fn()}
        >
          <button type="button">SNV</button>
        </LearnPopover>,
      );

      const trigger = screen.getByRole("button", { name: "SNV" });
      act(() => {
        trigger.focus();
      });
      expect(document.activeElement).toBe(trigger);
      expect(document.querySelector('[data-learn-popover="preprocess.snv"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses the responsive width and opens instantly on keyboard focus (2A)", () => {
    render(
      <LearnPopover
        blockId="preprocess.snv"
        title="SNV"
        classLabel="Preprocess"
        onLearnMore={vi.fn()}
      >
        <button type="button">SNV</button>
      </LearnPopover>,
    );

    act(() => {
      screen.getByRole("button", { name: "SNV" }).focus();
    });
    const card = document.querySelector<HTMLElement>('[data-learn-popover="preprocess.snv"]');
    expect(card).not.toBeNull();
    expect(card?.className).toContain("popover-pop");
    expect(card?.className).toContain("w-[min(20rem,calc(100vw-1rem))]");
    expect(card?.className).not.toContain("w-[304px]");
    expect(card?.style.animation).toBe("none");
  });

  it("opens on focus, shows the block's animation, and fires onLearnMore", async () => {
    const onLearnMore = vi.fn();
    render(
      <LearnPopover
        blockId="preprocess.snv"
        title="SNV"
        classLabel="Preprocess"
        onLearnMore={onLearnMore}
      >
        <button type="button">SNV</button>
      </LearnPopover>,
    );

    const trigger = screen.getByRole("button", { name: "SNV" });
    fireEvent.focus(trigger);

    const learnMore = await screen.findByRole("button", { name: "Learn more" });
    expect(screen.getByText(/Centers each spectrum/i)).toBeDefined();
    expect(screen.queryByText(/intuition/i)).toBeNull();
    await waitFor(() => {
      expect(
        document.querySelector('[data-learn-slot="animation"] [data-motion="explain"]'),
      ).not.toBeNull();
    });

    fireEvent.click(learnMore);
    expect(onLearnMore).toHaveBeenCalledWith("preprocess.snv");
  });

  it("suppresses opening while dragging (C8)", async () => {
    const { rerender } = render(
      <LearnPopover
        blockId="preprocess.snv"
        title="SNV"
        classLabel="Preprocess"
        suppressed
        onLearnMore={vi.fn()}
      >
        <button type="button">SNV</button>
      </LearnPopover>,
    );

    fireEvent.focus(screen.getByRole("button", { name: "SNV" }));
    expect(document.querySelector('[data-learn-popover="preprocess.snv"]')).toBeNull();

    // Unsuppressing and focusing opens, then setting suppressed closes immediately.
    rerender(
      <LearnPopover
        blockId="preprocess.snv"
        title="SNV"
        classLabel="Preprocess"
        suppressed={false}
        onLearnMore={vi.fn()}
      >
        <button type="button">SNV</button>
      </LearnPopover>,
    );
    fireEvent.focus(screen.getByRole("button", { name: "SNV" }));
    await screen.findByRole("button", { name: "Learn more" });

    rerender(
      <LearnPopover
        blockId="preprocess.snv"
        title="SNV"
        classLabel="Preprocess"
        suppressed
        onLearnMore={vi.fn()}
      >
        <button type="button">SNV</button>
      </LearnPopover>,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-learn-popover="preprocess.snv"]')).toBeNull();
    });
  });

  it("lazy-loads an optional animation slot inside data-motion='explain' when supplied", async () => {
    const withAnim: LearnContent = {
      blockId: "test.anim",
      intro: {
        summaryKey: "blocks.preprocess.snv.summary",
        overviewKey: "blocks.preprocess.snv.overview",
        popoverUseKey: "blocks.preprocess.snv.popover_use",
      },
      math: [],
      params: [],
      limits: [],
      refs: [],
      animation: () =>
        Promise.resolve({
          default: ({ playing }) => (
            <span data-testid="fake-anim">{playing ? "playing" : "still"}</span>
          ),
        }),
    };
    cleanups.push(registerLearnContent("test.anim", () => Promise.resolve({ default: withAnim })));

    render(
      <LearnPopover
        blockId="test.anim"
        title="Animated"
        classLabel="Preprocess"
        onLearnMore={vi.fn()}
      >
        <button type="button">Animated</button>
      </LearnPopover>,
    );

    fireEvent.focus(screen.getByRole("button", { name: "Animated" }));
    const anim = await screen.findByTestId("fake-anim");
    expect(anim.closest('[data-motion="explain"]')).not.toBeNull();
  });
});
