// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/HintPopup.tsx — the small popup of a first-use hint (plan_phase7.md §3.4):
// one sentence beside the feature, an outline that runs down over 8 s and stops under the pointer
// or focus. Mount it once; `showHint` (hintsState.ts) says what it shows.
import "./hints.css";

import type { TFunction } from "i18next";
import { X } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { closeHint, type HintId, ignoreHint, useHints, watchHintSuppression } from "./hintsState";
import { placeHint } from "./place";

const HINT_MS = 8000;
/** How often the hint looks whether something opened under it, or its anchor moved, in ms. */
const LOOK_MS = 250;
/** The pause after a look is at least this many times what the look took: about 2 % of the time. */
const LOOK_PAUSE = 50;
/** The second is for a window with no free place for the first. */
const WIDTHS = ["min(18rem, calc(100vw - 1rem))", "min(12rem, calc(100vw - 1rem))"] as const;

const TEXT: Record<HintId, (t: TFunction) => string> = {
  double_click_block: (t) =>
    t("hints.double_click_block", {
      defaultValue: "Double-click a block to open its settings and live preview.",
    }),
  drag_from_port: (t) =>
    t("hints.drag_from_port", { defaultValue: "Drag from a port dot to wire blocks together." }),
  middle_button_pan: (t) =>
    t("hints.middle_button_pan", {
      defaultValue: "Hold the middle mouse button (or Space) to pan the canvas.",
    }),
  stop_autorun_off: (t) =>
    t("hints.stop_autorun_off", {
      defaultValue: "Stop turned Auto-run off so edits will not restart the job.",
    }),
  block_waiting: (t) =>
    t("hints.block_waiting", {
      defaultValue: "This block is over the auto-run limit; click Run or its play badge to run it.",
    }),
  drag_plot_out: (t) =>
    t("hints.drag_plot_out", {
      defaultValue: "Pop out Data, Results, or the Block panel into a separate window anytime.",
    }),
};

interface PopupPlace {
  left: number;
  top: number;
  maxWidth: (typeof WIDTHS)[number];
}

/** The first width with a free place, that of `last` before the other; null when there is none. */
function findPlace(anchor: Element, popup: HTMLElement, last?: PopupPlace): PopupPlace | null {
  const order = last?.maxWidth === WIDTHS[1] ? [WIDTHS[1], WIDTHS[0]] : WIDTHS;
  const before = popup.style.maxWidth;
  for (const maxWidth of order) {
    popup.style.maxWidth = maxWidth; // to measure it
    const size = { width: popup.offsetWidth, height: popup.offsetHeight };
    const keep = last?.maxWidth === maxWidth ? last : undefined;
    const place = placeHint(anchor, popup, size, keep);
    if (place !== null) return { left: place.left, top: place.top, maxWidth };
  }
  popup.style.maxWidth = before;
  return null;
}

function Bubble({ id, anchor }: { id: HintId; anchor: Element }) {
  const { t } = useTranslation();
  const reduced = useReducedMotion() === true;
  const hidden = useHints((s) => s.dragging || s.typing);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = hovered || focused;
  // Without a place where it covers nothing it waits, as it does during a drag.
  const [noRoom, setNoRoom] = useState(false);
  const paused = hidden || noRoom || held;
  const box = useRef<HTMLDivElement>(null);
  const left = useRef(HINT_MS);
  const at = useRef<PopupPlace>(undefined);
  /** Where the anchor was at the last look. */
  const seen = useRef("");
  const [place, setPlace] = useState<PopupPlace>({ left: 0, top: 0, maxWidth: WIDTHS[0] });

  useEffect(() => {
    if (paused) return;
    const started = Date.now();
    const timer = setTimeout(() => {
      if (anchor.isConnected) ignoreHint(id);
      else closeHint();
    }, left.current);
    return () => {
      clearTimeout(timer);
      left.current -= Date.now() - started;
    };
  }, [paused, id, anchor]);

  useLayoutEffect(() => {
    if (hidden) return;
    const update = () => {
      const popup = box.current;
      if (popup === null) return;
      if (!anchor.isConnected) {
        closeHint(); // also while it waits for room: else it blocks every other hint
        return;
      }
      const { left, top } = anchor.getBoundingClientRect();
      const now = `${String(left)} ${String(top)}`;
      // It keeps a free place, so that it does not jump about while it is read.
      const last = now === seen.current ? at.current : undefined;
      seen.current = now;
      const next = findPlace(anchor, popup, last);
      setNoRoom(next === null);
      const { current } = at;
      if (
        next === null ||
        (next.left === current?.left &&
          next.top === current.top &&
          next.maxWidth === current.maxWidth)
      ) {
        return;
      }
      at.current = next;
      setPlace(next);
    };
    // Under the pointer or with the focus it stays put; only a new window size moves it.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const started = performance.now();
      update();
      timer = setTimeout(look, Math.max(LOOK_MS, LOOK_PAUSE * (performance.now() - started)));
    };
    if (!held) look();
    window.addEventListener("resize", update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", update);
    };
  }, [anchor, hidden, held]);

  const countdown = {
    animationDuration: `${String(HINT_MS)}ms`,
    animationPlayState: paused ? "paused" : "running",
  };
  return (
    <div
      ref={box}
      role="group"
      aria-label={t("hints.label", { defaultValue: "Hint" })}
      data-layer="float"
      // `w-max`: else the browser narrows it near the right edge, and the measure with it.
      className="hint-popup bg-surface text-foreground shadow-float fixed z-(--z-tooltip) flex w-max flex-col overflow-hidden rounded-md text-xs"
      style={{ ...place, visibility: hidden || noRoom ? "hidden" : "visible" }}
      onPointerEnter={() => {
        setHovered(true);
      }}
      onPointerLeave={() => {
        setHovered(false);
      }}
      onFocus={() => {
        setFocused(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <div className="flex items-start gap-1 py-1 pr-1 pl-3">
        <p className="min-w-0 flex-1 py-2">{TEXT[id](t)}</p>
        <button
          type="button"
          aria-label={t("hints.dismiss", { defaultValue: "Dismiss hint" })}
          onClick={() => {
            ignoreHint(id);
          }}
          className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
          <X aria-hidden size={16} />
        </button>
      </div>
      {reduced ? (
        <div aria-hidden className="hint-bar" style={countdown} />
      ) : (
        <svg aria-hidden className="pointer-events-none absolute inset-0 size-full">
          <rect className="hint-outline" pathLength={100} style={countdown} />
        </svg>
      )}
    </div>
  );
}

export function HintPopup() {
  const id = useHints((s) => s.activeHint);
  const anchor = useHints((s) => s.anchor);
  useEffect(() => watchHintSuppression(), []);
  // The live region stays on the page, so that a screen reader announces what appears in it.
  return (
    <div role="status">
      {id !== null && anchor !== null && <Bubble key={id} id={id} anchor={anchor} />}
    </div>
  );
}
