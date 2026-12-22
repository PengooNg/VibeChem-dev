// SPDX-License-Identifier: GPL-3.0-or-later
// Library preferences: favourites, recent blocks and collapsed sections, persisted locally
// (TASKS.md T6.17a, DC-15).
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  COLLAPSED_KEY,
  FAVORITES_KEY,
  loadLibraryPrefs,
  MAX_RECENT,
  RECENT_KEY,
  resetLibraryPrefs,
  useLibraryPrefs,
} from "./libraryPrefs";

describe("useLibraryPrefs", () => {
  beforeEach(() => {
    localStorage.clear();
    resetLibraryPrefs();
  });

  it("toggles favourites and persists them", () => {
    const store = useLibraryPrefs.getState();
    expect(store.isFavorite("preprocess.snv")).toBe(false);
    store.toggleFavorite("preprocess.snv");
    store.toggleFavorite("model.pls");
    expect(useLibraryPrefs.getState().favorites).toEqual(["preprocess.snv", "model.pls"]);
    expect(useLibraryPrefs.getState().isFavorite("model.pls")).toBe(true);
    expect(JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? "null")).toEqual([
      "preprocess.snv",
      "model.pls",
    ]);
    useLibraryPrefs.getState().toggleFavorite("preprocess.snv");
    expect(useLibraryPrefs.getState().favorites).toEqual(["model.pls"]);
  });

  it("keeps at most six recent blocks, most recent first, without duplicates", () => {
    for (const id of ["a", "b", "c", "d", "e", "f", "g"]) {
      useLibraryPrefs.getState().recordRecent(id);
    }
    expect(useLibraryPrefs.getState().recent).toEqual(["g", "f", "e", "d", "c", "b"]);
    expect(useLibraryPrefs.getState().recent).toHaveLength(MAX_RECENT);
    useLibraryPrefs.getState().recordRecent("e");
    expect(useLibraryPrefs.getState().recent).toEqual(["e", "g", "f", "d", "c", "b"]);
    expect(JSON.parse(localStorage.getItem(RECENT_KEY) ?? "null")).toEqual([
      "e",
      "g",
      "f",
      "d",
      "c",
      "b",
    ]);
  });

  it("toggles collapsed sections, persists them and forgets them on reset", () => {
    const store = useLibraryPrefs.getState();
    expect(store.isSectionCollapsed("model")).toBe(false);
    store.toggleSection("model");
    store.toggleSection("data");
    expect(useLibraryPrefs.getState().isSectionCollapsed("model")).toBe(true);
    expect(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "null")).toEqual(["model", "data"]);
    expect(loadLibraryPrefs().collapsedSections).toEqual(["model", "data"]);
    store.toggleSection("model");
    expect(useLibraryPrefs.getState().collapsedSections).toEqual(["data"]);
    resetLibraryPrefs();
    expect(useLibraryPrefs.getState().collapsedSections).toEqual([]);
    expect(localStorage.getItem(COLLAPSED_KEY)).toBeNull();
  });

  it("reads saved lists and ignores broken storage", () => {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(["preprocess.snv", 7]));
    localStorage.setItem(RECENT_KEY, "{not json");
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify(["model", null]));
    expect(loadLibraryPrefs()).toEqual({
      favorites: ["preprocess.snv"],
      recent: [],
      collapsedSections: ["model"],
    });
    localStorage.setItem(FAVORITES_KEY, JSON.stringify({ not: "a list" }));
    expect(loadLibraryPrefs().favorites).toEqual([]);
  });

  it("never throws when storage refuses writes", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    try {
      expect(() => {
        useLibraryPrefs.getState().toggleFavorite("preprocess.snv");
        useLibraryPrefs.getState().toggleSection("model");
      }).not.toThrow();
      expect(useLibraryPrefs.getState().collapsedSections).toEqual(["model"]);
      expect(useLibraryPrefs.getState().favorites).toEqual(["preprocess.snv"]);
    } finally {
      spy.mockRestore();
    }
  });
});
