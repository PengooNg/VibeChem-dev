// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/crashRecovery.test.ts
// @vitest-environment node
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { attachWindowCrashRecovery, createSessionStore, CRASH_WINDOW_MS } from "./crashRecovery";

const PLACE = {
  lastProjectPath: "/projects/a",
  lastPipelineId: "ppl_1",
  autosaveSnapshotPath: "/projects/a/pipelines/ppl_1.json",
};
const NOW = new Date("2026-12-23T01:02:03.000Z");

let folder: string;
let file: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "vibechem-recovery-"));
  file = join(folder, "session-state.json");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const store = () => createSessionStore(file, () => NOW);
const saved = () => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;

describe("session marker", () => {
  it("offers nothing on a first launch and marks the session as running", () => {
    expect(store().recovery()).toBeNull();
    expect(saved()["cleanExit"]).toBe(false);
  });

  it("offers to restore after an unclean exit, until it is dismissed", () => {
    store().update(PLACE); // and then the process dies

    const next = store();
    expect(next.recovery()).toEqual({ ...PLACE, crashedAt: NOW.toISOString(), automatic: false });
    expect(saved()).toMatchObject({ cleanExit: false, ...PLACE });
    expect(existsSync(`${file}.tmp`)).toBe(false);

    next.dismiss();
    expect(next.recovery()).toBeNull();
    expect(saved()["crashedAt"]).toBeNull();
  });

  it("still offers it when the app dies again before the user answers", () => {
    store().update(PLACE);
    store().update({ lastProjectPath: null, lastPipelineId: null, autosaveSnapshotPath: null });
    expect(store().recovery()).toMatchObject(PLACE);
  });

  it("offers nothing after a clean exit", () => {
    const first = store();
    first.update(PLACE);
    first.markCleanExit();
    expect(saved()["cleanExit"]).toBe(true);
    expect(store().recovery()).toBeNull();
  });

  it("offers nothing when no work was open", () => {
    store();
    expect(store().recovery()).toBeNull();
  });

  it("keeps only text or null from what the page sends", () => {
    const session = store();
    session.update(PLACE);
    session.update({ lastProjectPath: 7, lastPipelineId: null, other: "x" });
    session.update("nonsense");
    expect(saved()).toEqual({
      cleanExit: false,
      ...PLACE,
      lastPipelineId: null,
      crashedAt: null,
    });
  });

  it.each(["not json", "[]", "null"])("starts afresh on a marker that holds %s", (text) => {
    writeFileSync(file, text);
    expect(store().recovery()).toBeNull();
    expect(saved()["cleanExit"]).toBe(false);
  });

  it("does not throw when the marker cannot be written", () => {
    mkdirSync(file); // a folder where the file should be
    const session = store();
    expect(() => session.update(PLACE)).not.toThrow();
    expect(console.error).toHaveBeenCalled();
  });
});

describe("a renderer that is gone (plan_phase7.md §12.6)", () => {
  function setup() {
    const contents = Object.assign(new EventEmitter(), { reload: vi.fn() });
    const window = { webContents: contents, isDestroyed: () => false };
    const session = store();
    session.update(PLACE);
    let at = 0;
    const onGiveUp = vi.fn();
    attachWindowCrashRecovery(window as unknown as BrowserWindow, {
      session,
      onGiveUp,
      now: () => at,
    });
    const gone = async (reason: string, after = 1000) => {
      at += after;
      contents.emit("render-process-gone", {}, { reason });
      await new Promise((resolve) => setImmediate(resolve));
    };
    return { contents, session, gone, onGiveUp };
  }

  it("reloads the window and keeps the autosave to restore", async () => {
    const { contents, session, gone } = setup();
    await gone("crashed");
    expect(contents.reload).toHaveBeenCalledOnce();
    expect(session.recovery()).toEqual({ ...PLACE, crashedAt: NOW.toISOString(), automatic: true });
    expect(saved()).toMatchObject({ cleanExit: false, ...PLACE, crashedAt: NOW.toISOString() });
  });

  it("keeps the offer when the reloaded page reports an empty place before it is restored", async () => {
    const { session, gone } = setup();
    await gone("oom");
    session.update({ lastProjectPath: null, lastPipelineId: null, autosaveSnapshotPath: null });
    await gone("oom");
    expect(session.recovery()).toMatchObject(PLACE);
  });

  it("asks before restoring after a second crash, and stops reloading after the third", async () => {
    const { contents, session, gone, onGiveUp } = setup();
    await gone("crashed");
    await gone("crashed");
    expect(session.recovery()?.automatic).toBe(false);
    expect(contents.reload).toHaveBeenCalledTimes(2);
    await gone("crashed");
    expect(contents.reload).toHaveBeenCalledTimes(2);
    expect(onGiveUp).toHaveBeenCalledOnce();
  });

  it("restores by itself again after a long quiet time", async () => {
    const { session, gone } = setup();
    await gone("crashed");
    await gone("crashed", CRASH_WINDOW_MS);
    expect(session.recovery()?.automatic).toBe(true);
  });

  it("does nothing for a renderer that ended on purpose", async () => {
    const { contents, session, gone } = setup();
    await gone("clean-exit");
    expect(contents.reload).not.toHaveBeenCalled();
    expect(session.recovery()).toBeNull();
  });
});
