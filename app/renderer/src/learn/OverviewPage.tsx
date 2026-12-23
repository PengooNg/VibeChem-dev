// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/OverviewPage.tsx — a family's "which one should I use?" page: one line per
// option with a link to its method page (plan_phase7.md §11.1).
import { useTranslation } from "react-i18next";

import type { Overview } from "./overviews";
import { LINK } from "./shared";

export function OverviewPage({
  overview,
  onOpen,
}: {
  overview: Overview;
  onOpen: (page: string) => void;
}) {
  const { t: tCommon } = useTranslation("common");
  const { t } = useTranslation("learn");
  const base = `overviews.${overview.id}`;
  return (
    <article
      aria-label={t(`${base}.title`)}
      data-learn-panel={`overview:${overview.id}`}
      className="flex flex-col gap-3 break-words"
    >
      <header className="flex flex-col gap-1 border-b pb-2">
        <h2 className="text-foreground text-base font-semibold text-balance">
          {t(`${base}.title`)}
        </h2>
        <p className="text-muted-foreground text-xs leading-relaxed">{t(`${base}.intro`)}</p>
      </header>

      <ul className="flex flex-col gap-2">
        {overview.options.map(({ key, blockId, labelKey }) => {
          const label = tCommon(labelKey ?? `blocks.${blockId ?? ""}.title`, {
            defaultValue: blockId ?? key,
          });
          return (
            <li key={key} className="flex flex-col items-start">
              {blockId === undefined ? (
                <span className="text-foreground text-[13px] font-semibold">{label}</span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onOpen(blockId);
                  }}
                  className={`${LINK} -mx-2 font-semibold`}
                >
                  {label}
                </button>
              )}
              <p className="font-read text-foreground text-[14px] leading-[1.55] text-pretty">
                {t(`${base}.text.${key}`)}
              </p>
            </li>
          );
        })}
      </ul>

      <p className="font-read text-foreground border-t pt-2 text-[14px] leading-[1.55] text-pretty">
        {t(`${base}.rule`)}
      </p>
    </article>
  );
}
