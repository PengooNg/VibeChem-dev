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

const HINT_MS = 8000;
/** Space to the anchor and to the window's edges, in px. */
const GAP = 8;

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

/** Below the anchor, above it when there is no room, and always inside the window. */
function beside(anchor: Element, popup: HTMLElement) {
  const at = anchor.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = popup;
  const below = at.bottom + GAP;
  const top = below + height + GAP <= window.innerHeight ? below : at.top - GAP - height;
  const left = Math.min(at.left, window.innerWidth - GAP - width);
  return { left: Math.max(GAP, left), top: Math.max(GAP, top) };
}

function Bubble({ id, anchor }: { id: HintId; anchor: Element }) {
  const { t } = useTranslation();
  const reduced = useReducedMotion() === true;
  const hidden = useHints((s) => s.dragging || s.typing);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hidden || hovered || focused;
  const box = useRef<HTMLDivElement>(null);
  const left = useRef(HINT_MS);
  const [place, setPlace] = useState({ left: 0, top: 0 });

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

  // `hidden`: the anchor may have moved with the drag that just ended.
  useLayoutEffect(() => {
    const update = () => {
      if (box.current !== null) setPlace(beside(anchor, box.current));
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor, hidden]);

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
      className="hint-popup bg-surface text-foreground shadow-float fixed z-(--z-tooltip) flex max-w-[min(18rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-md text-xs"
      style={{ ...place, visibility: hidden ? "hidden" : "visible" }}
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
