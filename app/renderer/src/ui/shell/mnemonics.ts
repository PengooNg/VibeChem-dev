// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/shell/mnemonics.ts — the letter that opens each menu of the bar with Alt.
import type { AppMenuItem } from "@/api/client";

export interface Mnemonic {
  letter: string;
  /** Where it is in the label; -1 when the label has no free letter that is on a key. */
  at: number;
}

/** The first free letter of each label, without its accent, else the first one of its id. */
export function mnemonics(menus: readonly Pick<AppMenuItem, "id" | "label">[]): Mnemonic[] {
  const taken = new Set<string>();
  return menus.map(({ id = "", label }) => {
    const plain = [...label].map((char) => char.normalize("NFD").charAt(0).toLowerCase());
    const at = plain.findIndex((char) => /^[a-z]$/.test(char) && !taken.has(char));
    const letter = plain[at] ?? id.charAt(0);
    taken.add(letter);
    return { letter, at };
  });
}
