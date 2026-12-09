// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/types.ts — Learn popover and panel content types (UI_GUIDE.md §7, §7.1).
//
// `LearnAnimation` and `LearnDemo` are reserved for Quan's future designs (§7.1). Both slots are
// optional and hidden while empty — never render a placeholder box or stock animation.
import type { ComponentType } from "react";

/** Props passed to a future lazy-loaded Learn animation (UI_GUIDE.md §7.1, §0 C7). */
export interface LearnAnimationProps {
  playing: boolean;
  reducedMotion: boolean;
  onEnd: () => void;
}

/** Lazy loader for a block's Learn animation (must render inside `data-motion="explain"`). */
export type LearnAnimation = () => Promise<{ default: ComponentType<LearnAnimationProps> }>;

/** Props passed to a future lazy-loaded interactive Learn demo (UI_GUIDE.md §7.1). */
export interface LearnDemoProps {
  reducedMotion: boolean;
}

/** Lazy loader for a block's interactive Learn demo. */
export type LearnDemo = () => Promise<{ default: ComponentType<LearnDemoProps> }>;

/** One symbol definition accompanying a TeX formula (every symbol must be defined). */
export interface LearnMathSymbol {
  /** TeX or plain symbol text shown beside its definition. */
  readonly symbol: string;
  /** i18n key in the `learn` namespace describing the symbol. */
  readonly meaningKey: string;
}

/** A TeX formula block rendered by KaTeX in the Learn panel. */
export interface LearnMath {
  /** TeX expression rendered with KaTeX. */
  readonly tex: string;
  /** Display mode (centered block) by default. */
  readonly display?: boolean;
  /** Symbol definitions paired with this equation. */
  readonly symbols: readonly LearnMathSymbol[];
}

/** Parameter guidance shown in the Learn panel's Parameters section. */
export interface LearnParamNote {
  readonly paramId: string;
  /** Label key in `common` (or `learn` if prefixed) for the parameter name. */
  readonly labelKey: string;
  readonly defaultText: string;
  readonly rangeKey?: string;
  readonly unitKey?: string;
  readonly effectKey: string;
}

/** Practical spectroscopy use note (NIR / IR / Raman / General). */
export interface LearnUse {
  readonly modality: "NIR" | "IR" | "Raman" | "General";
  readonly textKey: string;
  /** True when the note cites an illustrative example rather than project or published data (C15). */
  readonly illustrative?: boolean;
}

/** Structured Learn content for a single block (UI_GUIDE.md §7). */
export interface LearnContent {
  readonly blockId: string;
  readonly intro: {
    /** One-sentence summary for the Learn popover. */
    readonly summaryKey: string;
    /** Overview paragraph(s) for the Learn panel. */
    readonly overviewKey: string;
    /** Intuition line (shown in both popover and panel). */
    readonly intuitionKey: string;
    /** One practical use line for the Learn popover. */
    readonly popoverUseKey: string;
  };
  readonly math: readonly LearnMath[];
  readonly params: readonly LearnParamNote[];
  readonly uses: readonly LearnUse[];
  /** i18n keys in the `learn` namespace for Limitations and pitfalls. */
  readonly limits: readonly string[];
  /** Citation keys matching the block's `references` metadata (F-75; never invented). */
  readonly refs: readonly string[];
  /** Optional animation slot (Quan's design; hidden while empty). */
  readonly animation?: LearnAnimation;
  /** Optional interactive demo slot (Quan's design; hidden while empty). */
  readonly demo?: LearnDemo;
}

/** Lazy loader for a block's Learn content module. */
export type LearnLoader = () => Promise<{ default: LearnContent }>;
