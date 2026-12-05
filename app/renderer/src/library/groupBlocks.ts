// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/groupBlocks.ts — search and grouping of the block library entries.

/** One library entry with its texts already translated. */
export interface LibraryItem {
  blockId: string;
  blockClass: string;
  classLabel: string;
  title: string;
  tip: string;
}

export interface LibraryGroup {
  blockClass: string;
  classLabel: string;
  items: LibraryItem[];
}

/** Block classes in workflow order (FUNCTION_CATALOG.md, UI_GUIDE.md §2.2); others go last. */
const ORDER = [
  "data",
  "explore",
  "preprocess",
  "split",
  "validate",
  "select",
  "model",
  "transfer",
  "stats",
  "imaging",
  "deploy",
];

/** Full-width forms and decomposed accents (JA/VI input) must match the stored text. */
const fold = (text: string) => text.normalize("NFKC").toLowerCase();

const rank = (blockClass: string) => {
  const i = ORDER.indexOf(blockClass);
  return i === -1 ? ORDER.length : i;
};

export function groupBlocks(
  items: readonly LibraryItem[],
  query: string,
  language?: string,
): LibraryGroup[] {
  const needle = fold(query.trim());
  const hits = items
    .filter((i) => fold([i.title, i.tip, i.classLabel, i.blockId].join("\n")).includes(needle))
    .sort(
      (a, b) =>
        rank(a.blockClass) - rank(b.blockClass) ||
        a.blockClass.localeCompare(b.blockClass) ||
        a.title.localeCompare(b.title, language),
    );
  const groups: LibraryGroup[] = [];
  for (const item of hits) {
    const last = groups.at(-1);
    if (last?.blockClass === item.blockClass) last.items.push(item);
    else groups.push({ blockClass: item.blockClass, classLabel: item.classLabel, items: [item] });
  }
  return groups;
}
