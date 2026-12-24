// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/BlockPage.tsx — one method's page, in the order of plan_phase7.md §11.1:
// what it does and when (not) to use it, animation, what each setting changes, the formula folded
// away, references. Empty `animation` and `demo` slots are omitted from the DOM.
import { ChevronRight } from "lucide-react";
import { type ComponentType, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Glyph } from "@/canvas/glyphs/Glyph";
import { GLYPHS } from "@/canvas/glyphs/glyphs";
import { useBlockDetail } from "@/inspector/useBlockDetail";
import { useBlocks } from "@/library/useBlocks";

import { AnimationSlot } from "./AnimationSlot";
import { MathFormula } from "./MathFormula";
import { findLearnAnimation, loadLearnContent } from "./registry";
import { prefersReducedMotion } from "./shared";
import type { LearnContent, LearnDemo, LearnDemoProps } from "./types";

const HEADING = "text-foreground text-[13px] font-semibold";
const PROSE = "font-read text-foreground text-[15px] leading-[1.6] text-pretty";

function LazyDemoSlot({ loader }: { loader: LearnDemo }) {
  const [Comp, setComp] = useState<ComponentType<LearnDemoProps> | null>(null);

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
      <Comp reducedMotion={prefersReducedMotion()} />
    </div>
  );
}

/** Mount with `key={blockId}`: a new block starts loading with its formula folded. */
export function BlockPage({ blockId }: { blockId: string }) {
  const { t: tCommon } = useTranslation("common");
  const { t } = useTranslation("learn");
  const blocks = useBlocks();
  const detail = useBlockDetail(blockId);
  const [loaded, setLoaded] = useState<{ content: LearnContent | null; error: boolean } | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    void loadLearnContent(blockId).then(
      (content) => {
        if (!cancelled) setLoaded({ content, error: false });
      },
      () => {
        if (!cancelled) setLoaded({ content: null, error: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [blockId]);

  if (loaded?.error === true) {
    return (
      <p role="alert" className="text-state-error text-xs">
        {t("panel.load_error")}
      </p>
    );
  }
  const content = loaded?.content;
  if (content === undefined || content === null) {
    return (
      <p role="status" className="text-muted-foreground text-xs">
        {t("panel.loading")}
      </p>
    );
  }

  const summary = blocks.data?.find((b) => b.block_id === blockId);
  const title = tCommon(summary?.title_key ?? `blocks.${blockId}.title`, { defaultValue: blockId });
  const classKey = summary?.block_class ?? GLYPHS[blockId]?.cls ?? "data";
  const classLabel = tCommon(`library.class.${classKey}`, { defaultValue: classKey });
  const animation = findLearnAnimation(content);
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
        <h3 className={HEADING}>
          {t("panel.sections.what", { defaultValue: "What it does and when to use it" })}
        </h3>
        <p className={PROSE}>{t(content.intro.overviewKey)}</p>
        <p className={PROSE}>
          <span className="font-semibold">
            {t("panel.use_for", { defaultValue: "Use it for" })}:{" "}
          </span>
          {t(content.intro.popoverUseKey)}
        </p>
        {content.limits.length > 0 && (
          <>
            <h4 className="text-foreground mt-1 text-xs font-semibold">
              {t("panel.watch_out", { defaultValue: "Watch out" })}
            </h4>
            <ul className={`${PROSE} flex list-disc flex-col gap-1 pl-4`}>
              {content.limits.map((key) => (
                <li key={key}>{t(key)}</li>
              ))}
            </ul>
          </>
        )}
      </section>

      {animation !== undefined && <AnimationSlot loader={animation} />}
      {content.demo !== undefined && <LazyDemoSlot loader={content.demo} />}

      {content.params.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h3 className={HEADING}>
            {t("panel.sections.settings", { defaultValue: "What each setting changes" })}
          </h3>
          <dl className="flex flex-col gap-2">
            {content.params.map((param) => (
              <div key={param.paramId} className="flex flex-col gap-0.5">
                <dt className="text-foreground text-xs font-semibold">
                  {tCommon(param.labelKey, { defaultValue: param.paramId })}
                </dt>
                <dd className="font-read text-foreground text-[14px] leading-[1.55]">
                  {t(param.effectKey)}
                </dd>
                <dd className="text-muted-foreground flex flex-wrap gap-x-2 font-mono text-xs tabular-nums">
                  <span>
                    {t("panel.param.default")}: {param.defaultText}
                  </span>
                  {param.rangeKey !== undefined && (
                    <span>
                      {t("panel.param.range")}: {t(param.rangeKey)}
                    </span>
                  )}
                  {param.unitKey !== undefined && (
                    <span>
                      {t("panel.param.unit")}: {t(param.unitKey)}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {content.math.length > 0 && (
        <details className="group border-y">
          <summary className="focus-visible:outline-focus flex min-h-8 cursor-pointer list-none items-center gap-1 rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden size={16} className="shrink-0 group-open:rotate-90" />
            <h3 className={HEADING}>{t("panel.sections.formula", { defaultValue: "Formula" })}</h3>
          </summary>
          <div className="flex flex-col gap-2 pb-2.5">
            {content.math.map((item) => (
              <div key={item.tex} className="flex flex-col gap-2">
                <div className="overflow-x-auto py-2 text-center">
                  <MathFormula tex={item.tex} display={item.display ?? true} />
                </div>
                {item.symbols.length > 0 && (
                  <dl className="flex flex-col gap-1 text-xs">
                    {item.symbols.map((sym) => (
                      <div key={sym.symbol} className="flex items-baseline gap-2">
                        <dt className="text-foreground shrink-0 font-mono">
                          <MathFormula tex={sym.symbol} display={false} />
                        </dt>
                        <dd className="text-muted-foreground leading-relaxed">
                          {t(sym.meaningKey)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            ))}
          </div>
        </details>
      )}

      {refIds.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h3 className={HEADING}>{t("panel.sections.references")}</h3>
          <ol className="font-read text-muted-foreground flex flex-col gap-1 text-[13px] leading-[1.55]">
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
