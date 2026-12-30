// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/api/exportPoll.test.ts — waiting for a background export: its end, its failure, a
// job that outlasts the wait (R144 b), and a caller that gives up.
import type { TFunction } from "i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import i18next from "@/i18n";

import { EngineRequestError, type Schemas } from "./client";
import { exportErrorText, ExportTimeoutError, pollExport } from "./exportPoll";

const t = ((key: string, options?: Record<string, unknown>) =>
  i18next.t(key, options)) as unknown as TFunction;
const connection = { port: 1, token: "t" } as never;
const FILE = "C:/out/a.vcm";
const job = (status: string, rest: object = {}) =>
  ({
    export_id: "exp_1",
    status,
    output_path: FILE,
    ...rest,
  }) as unknown as Schemas["ExportStatus"];
const fetchMock = vi.fn<typeof fetch>();
const answer = (body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } }),
  );

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("pollExport", () => {
  it("asks for nothing when the job is already done", async () => {
    await expect(pollExport(connection, "prj_1", job("succeeded"))).resolves.toBe(FILE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("goes on past 60 s while the engine still works", async () => {
    let calls = 0;
    // 150 ms apart: 500 answers are 75 s.
    fetchMock.mockImplementation(() => answer(job(++calls < 500 ? "running" : "succeeded")));
    const done = pollExport(connection, "prj_1", job("queued"));
    await vi.advanceTimersByTimeAsync(80_000);
    await expect(done).resolves.toBe(FILE);
    expect(calls).toBe(500);
  });

  it("gives the engine's reason when the export fails", async () => {
    const problem = { code: "EXPORT_TOO_LARGE", message_key: "errors.export.too_large" };
    fetchMock.mockImplementation(() => answer(job("failed", { error: problem })));
    const failed = expect(pollExport(connection, "prj_1", job("running"))).rejects.toMatchObject({
      status: 422,
      problem,
    });
    await vi.advanceTimersByTimeAsync(150);
    await failed;
  });

  it("says that the file may still come when the wait is over", async () => {
    fetchMock.mockImplementation(() => answer(job("running")));
    const waiting = pollExport(connection, "prj_1", job("running"), { maxPolls: 3 });
    const failed = waiting.catch((error: unknown) => error as Error);
    await vi.advanceTimersByTimeAsync(450);
    const error = await failed;
    expect(error).toBeInstanceOf(ExportTimeoutError);
    expect(error).toMatchObject({ status: 504, outputPath: FILE });
    const text = exportErrorText(error as Error, t);
    expect(text).toContain("may still finish");
    expect(text).toContain("a.vcm");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops at once, without a timer left, when the caller gives up between two questions", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const poll = () => pollExport(connection, "prj_1", job("running"), { signal });
    const failed = expect(poll()).rejects.toMatchObject({ name: "AbortError" });
    expect(vi.getTimerCount()).toBe(1);
    controller.abort();
    await failed;
    expect(vi.getTimerCount()).toBe(0);
    await expect(poll()).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ends the question on its way too, and does not call that a silent engine", async () => {
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("aborted", "AbortError"));
          });
        }),
    );
    const controller = new AbortController();
    const failed = expect(
      pollExport(connection, "prj_1", job("running"), { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(150);
    expect(fetchMock).toHaveBeenCalledOnce();
    controller.abort();
    await failed;
  });

  it("does not hide an engine that stopped", async () => {
    fetchMock.mockRejectedValue(new TypeError("refused"));
    const failed = expect(pollExport(connection, "prj_1", job("running"))).rejects.toMatchObject({
      status: 0,
    });
    await vi.advanceTimersByTimeAsync(150);
    await failed;
  });
});

describe("exportErrorText", () => {
  it("leaves every other error to errorText", () => {
    expect(exportErrorText(new EngineRequestError(0), t)).toBe(t("errors.engine.unreachable"));
  });
});
