// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/LearnPopover.tsx — hover-intent Learn popover for blocks with Learn
// content (UI_GUIDE.md §0 C8, §7, §7.1).
//
// Uses Radix HoverCard (`openDelay 400`, `closeDelay 150`) with pointer grace area. Keyboard
// focus opens the popover at once and moving focus into it keeps it open (C8). Dragging the
// trigger closes and suppresses the popover (C8). The optional `animation` slot is omitted from
// the DOM while empty (UI_GUIDE.md §7.1).
import * as HoverCard from "@radix-ui/react-hover-card";
import { ArrowUpRight } from "lucide-react";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Glyph } from "@/canvas/glyphs/Glyph";
import { GLYPHS } from "@/canvas/glyphs/glyphs";
import { useEffectiveReducedMotion } from "@/ui/useEffectiveReducedMotion";

import { AnimationSlot } from "./AnimationSlot";
import { findLearnAnimation, loadLearnContent } from "./registry";
import type { LearnContent } from "./types";

/** UI_GUIDE.md §0 C8: open after 400 ms of hover rest, close after 150 ms grace. */
export const LEARN_OPEN_DELAY_MS = 400;
export const LEARN_CLOSE_DELAY_MS = 150;

export interface LearnPopoverProps {
  blockId: string;
  title: string;
  classLabel: string;
  /** Suppress opening (e.g. while dragging a library entry, UI_GUIDE.md §0 C8). */
  suppressed?: boolean;
  onLearnMore: (blockId: string) => void;
  children: ReactElement;
}

export function LearnPopover({
  blockId,
  title,
  classLabel,
  suppressed = false,
  onLearnMore,
  children,
}: LearnPopoverProps) {
  const { t } = useTranslation("learn");
  const [open, setOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [content, setContent] = useState<LearnContent | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pointerDownRef = useRef(false);
  const reducedMotion = useEffectiveReducedMotion();
  const effectiveOpen = suppressed ? false : open;

  useEffect(() => {
    if (!effectiveOpen) return;
    let cancelled = false;
    void loadLearnContent(blockId).then((loaded) => {
      if (!cancelled) setContent(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [effectiveOpen, blockId]);

  const glyphClass = GLYPHS[blockId]?.cls ?? "data";
  const animation = content === null ? undefined : findLearnAnimation(content);

  return (
    <HoverCard.Root
      open={effectiveOpen}
      onOpenChange={(next) => {
        if (suppressed && next) return;
        if (!next) setKeyboardOpen(false);
        setOpen(next);
      }}
      openDelay={LEARN_OPEN_DELAY_MS}
      closeDelay={LEARN_CLOSE_DELAY_MS}
    >
      {/* C8: keyboard focus opens at once (hover keeps the 400 ms delay), and focus moving into
          the card keeps it open (Radix would close on the trigger's blur). */}
      <HoverCard.Trigger
        asChild
        onPointerDown={() => {
          // A click or drag start focuses the button; suppress immediate focus-open and close any
          // open card so it never intercepts the drop on the canvas (UI_GUIDE.md §0 C8).
          pointerDownRef.current = true;
          setKeyboardOpen(false);
          setOpen(false);
        }}
        onPointerUp={() => {
          pointerDownRef.current = false;
        }}
        onFocus={() => {
          if (pointerDownRef.current) {
            pointerDownRef.current = false;
            return;
          }
          if (!suppressed) {
            setKeyboardOpen(true);
            setOpen(true);
          }
        }}
        onBlur={(event) => {
          pointerDownRef.current = false;
          const next = event.relatedTarget;
          if (next instanceof Node && contentRef.current?.contains(next) === true) {
            event.preventDefault();
          }
        }}
      >
        {children}
      </HoverCard.Trigger>
      <HoverCard.Portal>
        {/* 2A: `.popover-pop` scales and fades from the trigger origin (--ease-out, 180 ms);
            keyboard-opened and reduced-motion cards appear and leave without animation. */}
        <HoverCard.Content
          ref={contentRef}
          side="right"
          align="start"
          sideOffset={8}
          collisionPadding={8}
          data-layer="float"
          data-learn-popover={blockId}
          aria-label={title}
          style={keyboardOpen || reducedMotion ? { animation: "none" } : undefined}
          className="popover-pop bg-surface text-foreground z-(--z-popover) w-[min(20rem,calc(100vw-1rem))] rounded-lg border p-3 text-xs shadow-float focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <div className="flex items-center gap-2 border-b pb-2">
            <span className="shrink-0" style={{ color: `var(--block-${glyphClass})` }}>
              <Glyph name={blockId} size={20} />
            </span>
            <div className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
              <span className="min-w-0 text-sm font-semibold text-balance break-words">
                {title}
              </span>
              <span className="text-muted-foreground shrink-0 text-xs">{classLabel}</span>
            </div>
          </div>

          {content === null ? (
            <p className="text-muted-foreground py-2">{t("panel.loading")}</p>
          ) : (
            <div className="mt-2 flex flex-col gap-2">
              <p className="leading-relaxed break-words text-pretty">
                {t(content.intro.summaryKey)}
              </p>

              {animation !== undefined && <AnimationSlot key={blockId} loader={animation} />}

              <p className="text-muted-foreground leading-relaxed break-words text-pretty">
                <span className="text-foreground font-medium">{t("popover.use_label")}: </span>
                {t(content.intro.popoverUseKey)}
              </p>

              <div className="border-t pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onLearnMore(blockId);
                  }}
                  className="text-primary hover:bg-hover focus-visible:outline-focus inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-medium active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2"
                >
                  <span>{t("popover.learn_more")}</span>
                  <ArrowUpRight aria-hidden size={14} />
                </button>
              </div>
            </div>
          )}
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}
