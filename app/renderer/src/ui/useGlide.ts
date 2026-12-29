// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/useGlide.ts — how the thumb of a slider or a brush gets to a new place: at once
// under a drag or a key, else on a critically damped spring with a small pulse (ui/Slider.tsx).
import { animate, useMotionValue } from "motion/react";
import { type RefObject, useLayoutEffect } from "react";

import { prefersReducedMotion } from "@/settings/theme";

import { SPRING_MORPH } from "./motion";

/** A shorter way than this share of the track (2 to 3 px) is no jump: an animation that plays. */
const SHORTEST = 0.008;

/**
 * Draws `at` (a share of the track, 0 to 1) into the custom property `name` of `box`. While `direct`
 * holds true the drawn place is always `at`; otherwise a jump glides there and pulses `thumb`.
 * The caller renders the property too, so the first paint and a still thumb need nothing from here.
 */
export function useGlide(
  box: RefObject<HTMLElement | null>,
  name: `--${string}`,
  at: number,
  direct: RefObject<boolean>,
  thumb?: RefObject<HTMLElement | null>,
): void {
  const place = useMotionValue(at);
  useLayoutEffect(() => {
    const from = place.get();
    if (from === at) return;
    if (direct.current || Math.abs(from - at) < SHORTEST || prefersReducedMotion()) {
      place.jump(at);
      return;
    }
    const draw = (value: number) => box.current?.style.setProperty(name, String(value));
    draw(from); // React has drawn the end already
    const off = place.on("change", draw);
    const run = animate(place, at, { ...SPRING_MORPH, restDelta: 0.0005, restSpeed: 0.005 });
    const mark = thumb?.current;
    // jsdom has no Web Animations.
    const pulse =
      typeof mark?.animate === "function"
        ? mark.animate([{ scale: 1 }, { scale: 1.16 }, { scale: 1 }], {
            duration: 180,
            delay: 60,
            easing: "ease-out",
          })
        : undefined;
    return () => {
      off(); // first: stopping gives one more value, which would be drawn over the new place
      run.stop();
      pulse?.cancel();
    };
  }, [at, box, direct, name, place, thumb]);
}
