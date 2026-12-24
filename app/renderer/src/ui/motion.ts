// SPDX-License-Identifier: GPL-3.0-or-later
// Adapted from beUI lib/ease.ts (https://beui.dev, MIT licence).
// Shared motion curves, durations, and critically-damped springs for Phase 7 (plan_phase7.md §4).
// Functional UI springs use zero bounce/overshoot; keyboard-initiated actions use zero animation.
import type { Transition } from "motion/react";

/** Strong ease-out for UI entrances, exits, popovers and presses. */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;

/** Strong ease-in-out for on-screen movement and morphs. */
export const EASE_IN_OUT = [0.77, 0, 0.175, 1] as const;

/** iOS-style drawer/panel glide curve. */
export const EASE_DRAWER = [0.32, 0.72, 0, 1] as const;

/** Standard durations (seconds) aligned to plan_phase7.md §4. */
export const DUR_PRESS = 0.14;
export const DUR_TOOLTIP = 0.16;
export const DUR_MENU = 0.18;
export const DUR_DRAWER_IN = 0.26;
export const DUR_DRAWER_OUT = 0.2;
export const DUR_DIALOG = 0.22;

/** Crisp press feedback without bounce. */
export const SPRING_PRESS: Transition = {
  type: "spring",
  stiffness: 520,
  damping: 38,
  mass: 0.7,
};

/** State swap (Run ↔ Stop, icon morphs). */
export const SPRING_SWAP: Transition = {
  type: "spring",
  stiffness: 440,
  damping: 36,
  mass: 0.85,
};

/** Panel and collapsible section glide, no overshoot. */
export const SPRING_PANEL: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 38,
  mass: 0.9,
};

/** Layout reordering for tabs and lists. */
export const SPRING_LAYOUT: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 36,
  mass: 0.9,
};

/** Smooth horizontal tab glide (beUI MorphingTabs). */
export const SPRING_GLIDE: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 40,
  mass: 0.85,
};

/** Critically-damped morph spring (~250 ms, no overshoot). */
export const SPRING_MORPH: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 41,
  mass: 1,
};

/** Instant transition for reduced motion and keyboard-initiated actions. */
export const INSTANT_TRANSITION: Transition = {
  duration: 0,
};
