// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/LearnPanel.tsx — lazy-loaded Learn tab in the right dock (UI_GUIDE.md §5,
// §7, §7.1). Unnumbered sections in exact §7 order; reading prose uses Source Serif 4 (`font-read`);
// empty `animation` and `demo` slots are omitted from the DOM.
import { type ComponentType, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Glyph } from "@/canvas/glyphs/Glyph";
import { GLYPHS } from "@/canvas/glyphs/glyphs";
import { useBlockDetail } from "@/inspector/useBlockDetail";
import { useBlocks } from "@/library/useBlocks";

import { MathFormula } from "./MathFormula";
import { ensureLearnI18n, hasLearnContent, listLearnBlockIds, loadLearnContent } from "./registry";
import type {
  LearnAnimation,
  LearnAnimationProps,
  LearnContent,
  LearnDemo,
  LearnDemoProps,
} from "./types";

function LazyDemoSlot({ loader }: { loader: LearnDemo }) {
  const [Comp, setComp] = useState<ComponentType<LearnDemoProps> | null>(null);
  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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
    <div data-motion="explain" data-learn-slot="demo" className="my-2">
      <Comp reducedMotion={reducedMotion} />
    </div>
  );
}

function LazyPanelAnimationSlot({ loader }: { loader: LearnAnimation }) {
  const [Comp, setComp] = useState<ComponentType<LearnAnimationProps> | null>(null);
  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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

export interface LearnPanelProps {
  /** Block id to show; falls back to empty state when null. */
  blockId: string | null;
  onSelectBlock: (blockId: string) => void;
}

export default function LearnPanel({ blockId, onSelectBlock }: LearnPanelProps) {
  const { t: tCommon } = useTranslation("common");
  const { t } = useTranslation("learn");
  const blocks = useBlocks();
  const detail = useBlockDetail(blockId);
  const [i18nReady, setI18nReady] = useState(false);
  const [loaded, setLoaded] = useState<{
    blockId: string;
    content: LearnContent | null;
    error: boolean;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void ensureLearnI18n().then(() => {
      if (!cancelled) setI18nReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const hasContent = blockId !== null && hasLearnContent(blockId);

  useEffect(() => {
    if (blockId === null || !hasContent) return;
    let cancelled = false;
    void loadLearnContent(blockId).then(
      (content) => {
        if (!cancelled) setLoaded({ blockId, content, error: false });
      },
      () => {
        if (!cancelled) setLoaded({ blockId, content: null, error: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [blockId, hasContent]);

  const availableIds = listLearnBlockIds();
  const blockSummary =
    blockId === null ? undefined : blocks.data?.find((b) => b.block_id === blockId);

  if (!i18nReady) {
    return <p className="text-muted-foreground text-xs">{tCommon("library.loading")}</p>;
  }

  const availableList = availableIds.length > 0 && (
    <section aria-label={t("panel.available_blocks")} className="mt-3">
      <h3 className="text-muted-foreground mb-1.5 text-xs font-semibold">
        {t("panel.available_blocks")}
      </h3>
      <ul className="flex flex-col gap-1">
        {availableIds.map((id) => {
          const summary = blocks.data?.find((b) => b.block_id === id);
          const label =
            summary !== undefined
              ? tCommon(summary.title_key, { defaultValue: id })
              : tCommon(`blocks.${id}.title`, { defaultValue: id });
          const cls = GLYPHS[id]?.cls ?? "data";
          return (
            <li key={id}>
              <button
                type="button"
                onClick={() => {
                  onSelectBlock(id);
                }}
                className="hover:bg-surface-2 focus-visible:outline-focus flex min-h-8 w-full cursor-default items-center gap-2 rounded-md px-2 text-left text-[13px] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <span className="shrink-0" style={{ color: `var(--block-${cls})` }}>
                  <Glyph name={id} size={18} />
                </span>
                <span className="min-w-0 truncate">{label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );

  if (blockId === null) {
    return (
      <div className="flex flex-col gap-2" data-learn-panel="empty">
        <p className="text-muted-foreground text-xs leading-relaxed">{t("panel.empty")}</p>
        {availableList}
      </div>
    );
  }

  if (!hasContent) {
    return (
      <div className="flex flex-col gap-2" data-learn-panel="unavailable">
        <p className="text-muted-foreground text-xs leading-relaxed">{t("panel.unavailable")}</p>
        {availableList}
      </div>
    );
  }

  if (loaded === null || loaded.blockId !== blockId) {
    return (
      <p role="status" className="text-muted-foreground text-xs">
        {t("panel.loading")}
      </p>
    );
  }

  if (loaded.error) {
    return (
      <p role="alert" className="text-state-error text-xs">
        {t("panel.load_error")}
      </p>
    );
  }

  if (loaded.content === null) {
    return (
      <div className="flex flex-col gap-2" data-learn-panel="unavailable">
        <p className="text-muted-foreground text-xs leading-relaxed">{t("panel.unavailable")}</p>
        {availableList}
      </div>
    );
  }

  const content = loaded.content;
  const title =
    blockSummary !== undefined
      ? tCommon(blockSummary.title_key, { defaultValue: blockId })
      : tCommon(`blocks.${blockId}.title`, { defaultValue: blockId });
  const classKey = blockSummary?.block_class ?? GLYPHS[blockId]?.cls ?? "data";
  const classLabel = tCommon(`library.class.${classKey}`, { defaultValue: classKey });
  // References come from the block's `references` metadata only (F-75; never invented).
  const refIds =
    detail.data !== undefined && detail.data.references.length > 0
      ? detail.data.references
      : content.refs;

  return (
    <article
      aria-label={title}
      data-learn-panel={blockId}
      className="flex flex-col gap-4 break-words"
    >
      <header className="flex items-center gap-2 border-b pb-2">
        <span className="shrink-0" style={{ color: `var(--block-${classKey})` }}>
          <Glyph name={blockId} size={20} />
        </span>
        <div className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
          <h2 className="text-foreground truncate text-base font-semibold">{title}</h2>
          <span className="text-muted-foreground shrink-0 text-xs">{classLabel}</span>
        </div>
      </header>

      <section className="flex flex-col gap-1.5">
        <h3 className="text-foreground text-[13px] font-semibold">
          {t("panel.sections.overview")}
        </h3>
        <p className="font-read text-foreground text-[15px] leading-[1.6] text-pretty">
          {t(content.intro.overviewKey)}
        </p>
      </section>

      <section className="flex flex-col gap-1.5">
        <h3 className="text-foreground text-[13px] font-semibold">
          {t("panel.sections.intuition")}
        </h3>
        <p className="font-read text-foreground text-[15px] leading-[1.6] text-pretty">
          {t(content.intro.intuitionKey)}
        </p>
        {content.animation !== undefined && <LazyPanelAnimationSlot loader={content.animation} />}
      </section>

      {content.math.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-foreground text-[13px] font-semibold">
            {t("panel.sections.mathematics")}
          </h3>
          {content.math.map((item) => (
            <div key={item.tex} className="flex flex-col gap-2">
              <div className="overflow-x-auto border-y py-2.5 text-center">
                <MathFormula tex={item.tex} display={item.display ?? true} />
              </div>
              {item.symbols.length > 0 && (
                <dl className="flex flex-col gap-1 text-xs">
                  {item.symbols.map((sym) => (
                    <div key={sym.symbol} className="flex items-baseline gap-2">
                      <dt className="text-foreground shrink-0 font-mono">
                        <MathFormula tex={sym.symbol} display={false} />
                      </dt>
                      <dd className="text-muted-foreground leading-relaxed">{t(sym.meaningKey)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          ))}
        </section>
      )}

      {content.demo !== undefined && <LazyDemoSlot loader={content.demo} />}

      {content.uses.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h3 className="text-foreground text-[13px] font-semibold">{t("panel.sections.uses")}</h3>
          <ul className="flex flex-col gap-2">
            {content.uses.map((use) => (
              <li key={use.textKey} className="flex flex-col gap-1">
                <div className="flex items-center gap-1.5">
                  <span className="bg-surface-2 text-foreground rounded-sm border px-1.5 py-0.5 text-[11px] font-medium">
                    {use.modality}
                  </span>
                  {use.illustrative === true && (
                    <span className="text-muted-foreground text-[11px]">
                      {t("panel.illustrative")}
                    </span>
                  )}
                </div>
                <p className="font-read text-foreground text-[15px] leading-[1.6] text-pretty">
                  {t(use.textKey)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {content.params.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h3 className="text-foreground text-[13px] font-semibold">
            {t("panel.sections.parameters")}
          </h3>
          <dl className="flex flex-col gap-2.5">
            {content.params.map((param) => (
              <div
                key={param.paramId}
                className="flex flex-col gap-1 border-b pb-2 last:border-b-0"
              >
                <dt className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
                  <span className="text-foreground font-semibold">
                    {tCommon(param.labelKey, { defaultValue: param.paramId })}
                  </span>
                  <span className="text-muted-foreground font-mono tabular-nums">
                    {t("panel.param.default")}: {param.defaultText}
                  </span>
                  {param.rangeKey !== undefined && (
                    <span className="text-muted-foreground font-mono tabular-nums">
                      {t("panel.param.range")}: {t(param.rangeKey)}
                    </span>
                  )}
                  {param.unitKey !== undefined && (
                    <span className="text-muted-foreground font-mono">
                      {t("panel.param.unit")}: {t(param.unitKey)}
                    </span>
                  )}
                </dt>
                <dd className="font-read text-foreground text-[14px] leading-[1.55]">
                  {t(param.effectKey)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {content.limits.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h3 className="text-foreground text-[13px] font-semibold">
            {t("panel.sections.limits")}
          </h3>
          <ul className="font-read text-foreground flex list-disc flex-col gap-1 pl-4 text-[15px] leading-[1.6] text-pretty">
            {content.limits.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ul>
        </section>
      )}

      {refIds.length > 0 && (
        <section className="flex flex-col gap-1.5 border-t pt-3">
          <h3 className="text-foreground text-[13px] font-semibold">
            {t("panel.sections.references")}
          </h3>
          <ol className="font-read text-muted-foreground flex flex-col gap-1.5 text-[13px] leading-[1.55]">
            {refIds.map((refId, index) => (
              <li key={refId} className="flex gap-1.5">
                <span className="font-mono text-xs tabular-nums">[{String(index + 1)}]</span>
                <span>{t(`refs.${refId}`, { defaultValue: refId })}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </article>
  );
}
