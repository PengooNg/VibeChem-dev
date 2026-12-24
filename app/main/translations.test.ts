// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/translations.test.ts — reading, keeping and removing a translation file.
// @vitest-environment node
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTranslationsStore, parseTranslationFile } from "./translations";

let folder: string;
let kept: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "vibechem-translations-"));
  kept = join(folder, "data", "translation-override.json");
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** A file the user would pick. */
function userFile(name: string, content: string | Uint8Array): () => Promise<string> {
  const path = join(folder, name);
  writeFileSync(path, content);
  return () => Promise.resolve(path);
}

const parse = (text: string, name = "a.csv", language = "vi") =>
  parseTranslationFile(text, name, language);

describe("CSV", () => {
  it("reads quoted and multiline cells, splits off Learn and skips blank cells", () => {
    const csv = [
      "key,place,en,zh,ja,vi,status,note",
      'app.name,app,VibeChem,,,"Một, ""hai""",draft,',
      'toolbar.run,toolbar,Run,,,"Chạy\r\nngay",draft,',
      "toolbar.stop,toolbar,Stop,停止,,,draft,a note",
      "learn.panel.back,learn,Back,,,Lùi,draft,",
      "",
    ].join("\r\n");
    expect(parse(csv)).toEqual({
      fileName: "a.csv",
      language: "vi",
      keyCount: 3,
      bundle: {
        common: { app: { name: 'Một, "hai"' }, toolbar: { run: "Chạy\nngay" } },
        learn: { panel: { back: "Lùi" } },
      },
    });
  });

  it("takes a `translation` column first, for the language on screen", () => {
    const found = parse("key,en,translation\na,A,Á\n");
    expect(found.language).toBe("vi");
    expect(found.bundle.common).toEqual({ a: "Á" });
  });

  it("takes the last column with texts, and its language", () => {
    const found = parse("key,zh,note\na,甲,checked\n");
    expect(found.language).toBe("zh");
    expect(found.bundle.common).toEqual({ a: "甲" });
    expect(parse("key,korean\na,가\n").language).toBe("vi");
  });

  it("keeps a key below a text as one dotted name, in any row order", () => {
    const found = parse("key,vi\nsettings.language.load_file,Tải\nsettings.language,Ngôn ngữ\n");
    expect(found.bundle.common).toEqual({
      settings: { language: "Ngôn ngữ", "language.load_file": "Tải" },
    });
  });

  it.each([
    ["no key column", "name,vi\na,b\n"],
    ["no texts", "key,vi\na,\n"],
    ["an open quote", 'key,vi\na,"b\n'],
    ["a forbidden key", "key,vi\na.__proto__.b,x\n"],
    ["an empty key part", "key,vi\na..b,x\n"],
  ])("refuses %s", (_name, csv) => {
    expect(() => parse(csv)).toThrow();
  });
});

describe("JSON", () => {
  it("reads the two namespaces or one flat map", () => {
    const both = { common: { a: { b: "1" } }, learn: { c: "2" } };
    expect(parse(JSON.stringify(both), "a.json").bundle).toEqual(both);
    expect(parse('{"a.b": "1", "learn.c": "2"}', "a.json").bundle).toEqual(both);
  });

  it.each(["[]", "{}", '{"a": 1}', "not json", '{"__proto__": {"a": "b"}}'])(
    "refuses %s",
    (text) => {
      expect(() => parse(text, "a.json")).toThrow();
    },
  );
});

describe("the kept override", () => {
  it("is kept for the next start and removed by clear", async () => {
    const store = createTranslationsStore(kept);
    expect(store.get()).toBeNull();
    const csv = "﻿key,vi\nsettings.language,Tiếng\nsettings.language.load_file,Tải\n";
    const loaded = await store.pickAndLoad(userFile("mine.csv", csv), "vi");
    expect(loaded).toMatchObject({ fileName: "mine.csv", language: "vi", keyCount: 2 });
    expect(createTranslationsStore(kept).get()).toEqual(loaded);
    store.clear();
    store.clear();
    expect(store.get()).toBeNull();
  });

  it("does nothing when the dialog is cancelled", async () => {
    const store = createTranslationsStore(kept);
    expect(await store.pickAndLoad(() => Promise.resolve(null), "en")).toBeNull();
    expect(existsSync(kept)).toBe(false);
  });

  it("keeps the earlier file when the new one is too large or not UTF-8", async () => {
    const store = createTranslationsStore(kept);
    await store.pickAndLoad(userFile("good.json", '{"a": "b"}'), "ja");
    const large = userFile("large.csv", new Uint8Array(10 * 1024 * 1024 + 1));
    await expect(store.pickAndLoad(large, "ja")).rejects.toThrow("too large");
    const latin = userFile("latin.csv", Buffer.from("key,vi\na,é\n", "latin1"));
    await expect(store.pickAndLoad(latin, "ja")).rejects.toThrow();
    expect(store.get()?.fileName).toBe("good.json");
  });

  it("ignores a broken kept file", () => {
    const broken = join(folder, "broken.json");
    writeFileSync(broken, "{");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(createTranslationsStore(broken).get()).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
