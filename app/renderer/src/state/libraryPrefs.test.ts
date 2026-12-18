// SPDX-License-Identifier: GPL-3.0-or-later
// Library preferences: favourites and recent blocks, persisted locally (TASKS.md T6.17a).
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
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

  it("reads saved lists and ignores broken storage", () => {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(["preprocess.snv", 7]));
    localStorage.setItem(RECENT_KEY, "{not json");
    expect(loadLibraryPrefs()).toEqual({ favorites: ["preprocess.snv"], recent: [] });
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
      }).not.toThrow();
      expect(useLibraryPrefs.getState().favorites).toEqual(["preprocess.snv"]);
    } finally {
      spy.mockRestore();
    }
  });
});
