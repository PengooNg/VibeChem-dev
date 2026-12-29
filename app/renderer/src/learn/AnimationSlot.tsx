// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/AnimationSlot.tsx — mounts a lazy Learn animation (UI_GUIDE.md §7.1),
// shared by the popover and the docs page. Nothing is drawn until the module has loaded.
import { type ComponentType, useEffect, useState } from "react";

import { useEffectiveReducedMotion } from "@/ui/useEffectiveReducedMotion";

import type { LearnAnimation, LearnAnimationProps } from "./types";

export function AnimationSlot({ loader }: { loader: LearnAnimation }) {
  const [Comp, setComp] = useState<ComponentType<LearnAnimationProps> | null>(null);
  const reducedMotion = useEffectiveReducedMotion();

  useEffect(() => {
    let cancelled = false;
    void loader().then((mod) => {
      if (!cancelled) setComp(() => mod.default);
    });
    return () => {
      cancelled = true;
    };
  }, [loader]);

  if (Comp === null) return null;
  return (
    <div data-motion="explain" data-learn-slot="animation" className="my-2">
      <Comp
        playing={!reducedMotion}
        reducedMotion={reducedMotion}
        onEnd={() => {
          // Reserved for Quan's future Learn animation end callback.
        }}
      />
    </div>
  );
}
