// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/update.test.ts
// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createUpdateCheck, isNewer, LATEST_RELEASE_API } from "./update";

let folder: string;
let file: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "vibechem-update-"));
  file = join(folder, "update-check.json");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const release = (tag: unknown, status = 200) =>
  vi.fn<typeof fetch>(() => Promise.resolve(Response.json([{ tag_name: tag }], { status })));
const releaseList = (entries: unknown[]) =>
  vi.fn<typeof fetch>(() => Promise.resolve(Response.json(entries)));
const check = (fetchFn: typeof fetch, now: () => number = Date.now, allowed = true) =>
  createUpdateCheck({ file, currentVersion: "0.1.0", fetch: fetchFn, allowed, now });

describe("isNewer", () => {
  it.each([
    ["v0.2.0", "0.1.0", true],
    ["0.1.1", "0.1.0", true],
    ["v1.0.0", "0.9.9", true],
    ["v0.10.0", "0.9.0", true],
    ["v0.1.0", "0.1.0-alpha.1", true],
    ["v0.1.0", "0.1.0", false],
    ["v0.0.9", "0.1.0", false],
    ["v0.1.0-rc.1", "0.1.0", false],
    ["latest", "0.1.0", false],
    ["v0.2", "0.1.0", false],
  ])("%s over %s: %s", (latest, current, newer) => {
    expect(isNewer(latest, current)).toBe(newer);
  });
});

describe("update check", () => {
  it("gives a notice for a newer release, asking the release repository without cookies", async () => {
    const fetchFn = release("v0.2.0");
    expect(await check(fetchFn).status()).toEqual({ enabled: true, newVersion: "0.2.0" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(LATEST_RELEASE_API);
    expect(fetchFn.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit" });
    expect(fetchFn.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each(["v0.1.0", "v0.0.9"])("gives no notice for %s", async (tag) => {
    expect(await check(release(tag)).status()).toEqual({ enabled: true, newVersion: null });
  });

  it("offers a newer pre-release from the list", async () => {
    const fetchFn = releaseList([
      { tag_name: "v0.2.0" },
      { tag_name: "v0.3.0-rc.1", prerelease: true },
    ]);
    expect(await check(fetchFn).status()).toEqual({ enabled: true, newVersion: "0.3.0-rc.1" });
  });

  it("prefers the release over its own pre-release", async () => {
    const fetchFn = releaseList([{ tag_name: "v0.3.0-rc.1" }, { tag_name: "v0.3.0" }]);
    expect(await check(fetchFn).status()).toEqual({ enabled: true, newVersion: "0.3.0" });
  });

  it("ignores drafts and garbage entries", async () => {
    const withDraft = releaseList([
      { tag_name: "v0.4.0", draft: true },
      null,
      3,
      { tag_name: 7 },
      { tag_name: "nightly" },
      {},
      { tag_name: "v0.2.0" },
    ]);
    expect(await check(withDraft).status()).toEqual({ enabled: true, newVersion: "0.2.0" });
  });

  it.each<[string, () => Promise<Response>]>([
    ["offline", () => Promise.reject(new TypeError("net::ERR_INTERNET_DISCONNECTED"))],
    ["a timeout", () => Promise.reject(new DOMException("timed out", "TimeoutError"))],
    ["an error status", () => Promise.resolve(Response.json({}, { status: 404 }))],
    ["a body that is not JSON", () => Promise.resolve(new Response("<html>"))],
    ["JSON null", () => Promise.resolve(Response.json(null))],
    ["a single release object", () => Promise.resolve(Response.json({ tag_name: "v0.2.0" }))],
    ["an empty list", () => Promise.resolve(Response.json([]))],
    ["only drafts", () => Promise.resolve(Response.json([{ tag_name: "v0.2.0", draft: true }]))],
    ["a tag that is not text", () => Promise.resolve(Response.json([{ tag_name: 3 }]))],
    [
      "a tag that is not a version",
      () => Promise.resolve(Response.json([{ tag_name: "nightly" }])),
    ],
  ])("stays quiet on %s", async (_name, answer) => {
    expect(await check(vi.fn(answer)).status()).toEqual({ enabled: true, newVersion: null });
  });

  it("asks at most once a day, also after a failed try, and keeps the notice", async () => {
    let time = Date.parse("2026-12-11T00:00:00Z");
    const offline = vi.fn<typeof fetch>(() => Promise.reject(new TypeError("offline")));
    await check(offline, () => time).status();
    time += 23 * 3_600_000;
    await check(offline, () => time).status();
    expect(offline).toHaveBeenCalledTimes(1);

    time += 2 * 3_600_000;
    const online = release("v0.2.0");
    await check(online, () => time).status();
    expect(await check(online, () => time).status()).toEqual({
      enabled: true,
      newVersion: "0.2.0",
    });
    expect(online).toHaveBeenCalledTimes(1);
  });

  it("asks once when two callers ask at the same time", async () => {
    const fetchFn = release("v0.2.0");
    const updates = check(fetchFn);
    const [first, second] = await Promise.all([updates.status(), updates.status()]);
    expect(first).toEqual(second);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("makes no request when the setting is off, now or after a restart", async () => {
    const fetchFn = release("v0.2.0");
    expect(await check(fetchFn).setEnabled(false)).toEqual({ enabled: false, newVersion: null });
    expect(await check(fetchFn).status()).toEqual({ enabled: false, newVersion: null });
    expect(fetchFn).not.toHaveBeenCalled();

    expect(await check(fetchFn).setEnabled(true)).toEqual({ enabled: true, newVersion: "0.2.0" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("keeps a switch-off made while the request was running", async () => {
    let answer: (response: Response) => void = () => undefined;
    const updates = check(vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))));
    const running = updates.status();
    await updates.setEnabled(false);
    answer(Response.json([{ tag_name: "v0.2.0" }]));
    expect(await running).toEqual({ enabled: false, newVersion: null });
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ enabled: false });
  });

  it.each(["not json", "{}", '{"enabled":"yes"}'])(
    "treats a broken settings file (%s) as off",
    async (content) => {
      writeFileSync(file, content);
      const fetchFn = release("v0.2.0");
      expect(await check(fetchFn).status()).toEqual({ enabled: false, newVersion: null });
      expect(fetchFn).not.toHaveBeenCalled();
    },
  );

  it("makes no request when the time of the try cannot be saved", async () => {
    mkdirSync(`${file}.tmp`); // a folder where the new content would be written
    const fetchFn = release("v0.2.0");
    expect(await check(fetchFn).status()).toEqual({ enabled: true, newVersion: null });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("makes no request outside the packaged app", async () => {
    const fetchFn = release("v0.2.0");
    expect(await check(fetchFn, Date.now, false).status()).toEqual({
      enabled: true,
      newVersion: null,
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
