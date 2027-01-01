// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/BlockPage.tsx — one method's page, in the reading order of UI_GUIDE.md §7:
// animation, what it does, when to use it, what each setting changes, what to watch out for, then
// the formula and the references, both folded away. Empty slots are omitted from the DOM.
import { ChevronRight } from "lucide-react";
import { type ComponentType, type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Glyph } from "@/canvas/glyphs/Glyph";
import { GLYPHS } from "@/canvas/glyphs/glyphs";
import type { ParamSpec } from "@/inspector/schema";
import { useBlockDetail } from "@/inspector/useBlockDetail";
import { useBlocks } from "@/library/useBlocks";
import { SchemaFacts } from "@/panel/FieldRow";
import { paramLabel, schemaFacts } from "@/panel/paramUi";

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

/** A section for the few readers who need it, folded away until opened. */
function Folded({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group border-t">
      <summary className="focus-visible:outline-focus hover:bg-hover flex min-h-8 cursor-pointer list-none items-center gap-1 rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden size={16} className="shrink-0 group-open:rotate-90" />
        <h3 className={HEADING}>{title}</h3>
      </summary>
      <div className="flex flex-col gap-2 pb-2.5">{children}</div>
    </details>
  );
}

/** Default, bounds and unit of a setting; nothing until the engine has sent its schema. */
function SettingFacts({ param }: { param: ParamSpec | undefined }) {
  const { t } = useTranslation("common");
  if (param === undefined) return null;
  return (
    <dd>
      <SchemaFacts facts={schemaFacts(param, t)} />
    </dd>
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
  const colorKey = classKey === "validate" ? "validation" : classKey;
  const classLabel = tCommon(`library.class.${classKey}`, { defaultValue: classKey });
  const animation = findLearnAnimation(content);
  // Defaults, bounds and units come from the engine's own schema, so they cannot go out of date.
  const specs = new Map((detail.data?.params ?? []).map((p) => [p.param_id, p]));
  // The page of a plot explains no setting itself: those are listed from the schema, folded away.
  const others = [...specs.values()].filter(
    (p) => !content.params.some((note) => note.paramId === p.param_id),
  );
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
        <span className="shrink-0" style={{ color: `var(--block-${colorKey})` }}>
          <Glyph name={blockId} size={20} />
        </span>
        <h2 className="text-foreground min-w-0 flex-1 text-base font-semibold text-balance">
          {title}
        </h2>
        <span className="text-muted-foreground shrink-0 text-xs">{classLabel}</span>
      </header>

      {animation !== undefined && <AnimationSlot loader={animation} />}
      {content.demo !== undefined && <LazyDemoSlot loader={content.demo} />}

      <section className="flex flex-col gap-1.5">
        <h3 className={HEADING}>{t("panel.sections.what")}</h3>
        <p className={PROSE}>{t(content.intro.overviewKey)}</p>
      </section>

      <section className="flex flex-col gap-1.5">
        <h3 className={HEADING}>{t("panel.use_for")}</h3>
        <p className={PROSE}>{t(content.intro.popoverUseKey)}</p>
      </section>

      {content.params.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h3 className={HEADING}>{t("panel.sections.settings")}</h3>
          <dl className="flex flex-col gap-2">
            {content.params.map((param) => (
              <div key={param.paramId} className="flex flex-col gap-0.5">
                <dt className="text-foreground text-[13px] font-medium">
                  {tCommon(param.labelKey, { defaultValue: param.paramId })}
                </dt>
                <dd className="font-read text-foreground text-[14px] leading-[1.55]">
                  {t(param.effectKey)}
                </dd>
                <SettingFacts param={specs.get(param.paramId)} />
              </div>
            ))}
          </dl>
        </section>
      )}
      {others.length > 0 && (
        <Folded title={t("panel.sections.settings")}>
          <dl className="flex flex-col gap-2">
            {others.map((param) => (
              <div key={param.param_id} className="flex flex-col gap-0.5">
                <dt className="text-foreground text-[13px] font-medium">
                  {paramLabel(param, tCommon)}
                </dt>
                <dd className="font-read text-foreground text-[14px] leading-[1.55]">
                  {tCommon(param.tooltip_key, { defaultValue: "" })}
                </dd>
                <SettingFacts param={param} />
              </div>
            ))}
          </dl>
        </Folded>
      )}

      {content.limits.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h3 className={HEADING}>{t("panel.watch_out")}</h3>
          <ul className={`${PROSE} flex list-disc flex-col gap-1 pl-4`}>
            {content.limits.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ul>
        </section>
      )}

      {(content.math.length > 0 || refIds.length > 0) && (
        <div>
          {content.math.length > 0 && (
            <Folded title={t("panel.sections.formula")}>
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
            </Folded>
          )}
          {refIds.length > 0 && (
            <Folded title={t("panel.sections.references")}>
              <ul className="font-read text-muted-foreground flex flex-col gap-1.5 text-[13px] leading-[1.55]">
                {refIds.map((refId) => (
                  <li key={refId}>{t(`refs.${refId}`, { defaultValue: refId })}</li>
                ))}
              </ul>
            </Folded>
          )}
        </div>
      )}
    </article>
  );
}
