// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/DocsIndex.tsx — every docs page grouped by family, filtered as you type by
// title, summary, block id and search keywords in every language (plan_phase7.md §11.1).
import { useTranslation } from "react-i18next";

import { Glyph } from "@/canvas/glyphs/Glyph";
import { GLYPHS } from "@/canvas/glyphs/glyphs";
import i18next, { LANGUAGES } from "@/i18n";
import { groupBlocks, type LibraryItem } from "@/library/groupBlocks";
import { useBlocks } from "@/library/useBlocks";

import { FAMILIES, type Overview, overviewKeys, OVERVIEWS } from "./overviews";
import { listLearnBlockIds } from "./registry";
import { LINK } from "./shared";
import { useLearn } from "./state";

/** The texts of `keys` in every language, so a search finds any of them. */
function inAllLanguages(ns: "common" | "learn", keys: readonly string[]): string {
  return LANGUAGES.flatMap((lng) =>
    keys.map((key) => i18next.t(key, { ns, lng, defaultValue: "" })),
  ).join("\n");
}

/** The ids of the entries that match the query, in title order. */
function matching(items: readonly LibraryItem[], query: string, language: string): LibraryItem[] {
  return groupBlocks(items, query, language).flatMap((group) => group.items);
}

/** Requires the `learn` namespace to be loaded. */
export function DocsIndex({ onOpen }: { onOpen: (page: string) => void }) {
  const { t: tCommon, i18n } = useTranslation("common");
  const { t } = useTranslation("learn");
  const blocks = useBlocks();
  const query = useLearn((s) => s.query);
  const setQuery = useLearn((s) => s.setQuery);

  const blockItems = listLearnBlockIds().map((blockId): LibraryItem => {
    const summary = blocks.data?.find((b) => b.block_id === blockId);
    const titleKey = summary?.title_key ?? `blocks.${blockId}.title`;
    return {
      blockId,
      blockClass: blockId.split(".")[0] ?? blockId,
      classLabel: "",
      title: tCommon(titleKey, { defaultValue: blockId }),
      tip: [
        inAllLanguages("common", [titleKey]),
        inAllLanguages("learn", [`blocks.${blockId}.summary`, `blocks.${blockId}.popover_use`]),
      ].join("\n"),
      aliases: inAllLanguages("common", [`blocks.${blockId}.search`]).replaceAll("\n", ","),
    };
  });
  const overviewItems = OVERVIEWS.map((overview): LibraryItem => ({
    blockId: `overview:${overview.id}`,
    blockClass: overview.family ?? "",
    classLabel: "",
    title: t(`overviews.${overview.id}.title`),
    tip: inAllLanguages("learn", overviewKeys(overview)),
    aliases: "",
  }));

  const found = matching(blockItems, query, i18n.language);
  const foundOverviews = new Set(
    matching(overviewItems, query, i18n.language).map((item) => item.blockId),
  );
  const overviewsOf = (family: string | null) =>
    OVERVIEWS.filter((o) => o.family === family && foundOverviews.has(`overview:${o.id}`));
  // Blocks of a family this list does not name (tests, plug-ins) come last under their prefix.
  const known = new Set<string>(FAMILIES.map(([id]) => id));
  const families: ReadonlyArray<readonly [string, string]> = [
    ...FAMILIES,
    ...[...new Set(found.map((item) => item.blockClass))]
      .filter((id) => !known.has(id))
      .map((id) => [id, id] as const),
  ];

  const overviewLink = (overview: Overview) => (
    <li key={overview.id}>
      <button
        type="button"
        onClick={() => {
          onOpen(`overview:${overview.id}`);
        }}
        className={LINK}
      >
        {t(`overviews.${overview.id}.title`)}
      </button>
    </li>
  );

  return (
    <div className="flex flex-col gap-3">
      <input
        type="search"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
        }}
        aria-label={t("panel.search", { defaultValue: "Search the documentation" })}
        placeholder={t("panel.search", { defaultValue: "Search the documentation" })}
        className="bg-surface text-foreground placeholder:text-muted-foreground focus-visible:outline-focus min-h-8 w-full rounded-md border px-2 text-[13px] focus-visible:outline-2 focus-visible:-outline-offset-2"
      />

      {overviewsOf(null).length > 0 && <ul>{overviewsOf(null).map(overviewLink)}</ul>}

      {families.map(([family, name]) => {
        const entries = found.filter((item) => item.blockClass === family);
        const overviews = overviewsOf(family);
        if (entries.length === 0 && overviews.length === 0) return null;
        const heading = t(`panel.families.${family}`, { defaultValue: name });
        return (
          <section key={family} aria-label={heading} className="flex flex-col gap-1">
            <h3 className="text-muted-foreground text-xs font-semibold">{heading}</h3>
            {overviews.length > 0 && (
              <ul className="flex flex-wrap">{overviews.map(overviewLink)}</ul>
            )}
            <ul className="flex flex-col">
              {entries.map(({ blockId, title }) => (
                <li key={blockId}>
                  <button
                    type="button"
                    onClick={() => {
                      onOpen(blockId);
                    }}
                    className="hover:bg-surface-2 focus-visible:outline-focus flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-[13px] active:scale-[0.98] focus-visible:outline-2 focus-visible:-outline-offset-2"
                  >
                    <span
                      className="shrink-0"
                      style={{ color: `var(--block-${GLYPHS[blockId]?.cls ?? "data"})` }}
                    >
                      <Glyph name={blockId} size={16} />
                    </span>
                    <span title={title} className="min-w-0 truncate">
                      {title}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {found.length === 0 && foundOverviews.size === 0 && (
        <p role="status" className="text-muted-foreground text-xs">
          {t("panel.no_results", { defaultValue: "No page matches." })}
        </p>
      )}
    </div>
  );
}
