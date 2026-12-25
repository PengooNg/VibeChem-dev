// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/useEffectiveReducedMotion.ts — whether to keep still: the choice in All settings
// or that of the operating system. Outside a component use `prefersReducedMotion` (settings/theme.ts).
import { useReducedMotion } from "motion/react";

import { useAppPrefs } from "@/settings/appSettings";

export function useEffectiveReducedMotion(): boolean {
  const chosen = useAppPrefs((s) => s.motion === "reduced");
  return useReducedMotion() === true || chosen;
}
