// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/groupBlocks.ts — search and grouping of the block library entries.

/** One library entry with its texts already translated. */
export interface LibraryItem {
  blockId: string;
  blockClass: string;
  classLabel: string;
  /** Full name, shown in the menu. */
  title: string;
  /** Short name shown on the node card, when it differs from the full name; search finds both. */
  shortTitle?: string;
  tip: string;
  /** Comma-separated search aliases (`search_key`, DATA_MODEL.md §2.3). */
  aliases: string;
}

export interface LibraryGroup {
  blockClass: string;
  classLabel: string;
  items: LibraryItem[];
}

/** Section of the "Best of", "One of" and "All of" groups. */
export const GROUPS_SECTION = "groups";

/**
 * Block classes in workflow order (FUNCTION_CATALOG.md, UI_GUIDE.md §2.2); others go last. Groups
 * come after the last class they can hold.
 */
const ORDER = [
  "data",
  "explore",
  "preprocess",
  "split",
  "validate",
  "select",
  "model",
  GROUPS_SECTION,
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

/** `needle` in order inside `term`, starting at its first letter ("savgol" → "savitzky-golay"). */
function abbreviates(needle: string, term: string): boolean {
  if (term[0] !== needle[0]) return false;
  let i = 0;
  for (const ch of term) if (ch === needle[i]) i += 1;
  return i === needle.length;
}

/** Every query word is in the entry's texts, or abbreviates one of its names or aliases. */
function matches(item: LibraryItem, words: readonly string[]): boolean {
  const names = [item.title, item.shortTitle ?? ""];
  const text = fold([...names, item.aliases, item.tip, item.classLabel, item.blockId].join("\n"));
  const terms = [...names, ...item.aliases.split(",")].map((t) => fold(t.trim()));
  return words.every((w) => text.includes(w) || terms.some((t) => abbreviates(w, t)));
}

export function groupBlocks(
  items: readonly LibraryItem[],
  query: string,
  language?: string,
): LibraryGroup[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const hits = items
    .filter((i) => matches(i, words))
    .sort(
      (a, b) =>
        rank(a.blockClass) - rank(b.blockClass) ||
        a.blockClass.localeCompare(b.blockClass) ||
        // Validation leads its section; Groups keep the order they are given in.
        (a.blockId === "validate.validation" ? -1 : b.blockId === "validate.validation" ? 1 : 0) ||
        (a.blockClass === GROUPS_SECTION ? 0 : a.title.localeCompare(b.title, language)),
    );
  const groups: LibraryGroup[] = [];
  for (const item of hits) {
    const last = groups.at(-1);
    if (last?.blockClass === item.blockClass) last.items.push(item);
    else groups.push({ blockClass: item.blockClass, classLabel: item.classLabel, items: [item] });
  }
  return groups;
}
