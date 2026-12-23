// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/diagnostics.test.ts
// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildDiagnostics,
  engineVersions,
  errorMessageProblems,
  MAX_URL,
  problemReportUrl,
  readErrors,
  runContext,
} from "./diagnostics";

const RUN = "run_01JD8R5V9Q2W3E4R5T6Y7V8H9J";
const TRACE = "tr_01JD8R5V9Q2W3E4R5T6Y7V8H9K";

// A real traceback shape with everything that must not leave the machine: home folders, a data
// file name, a column name and a measured value, also on unindented lines of the message.
const TRACEBACK = [
  "Traceback (most recent call last):",
  '  File "C:\\Users\\hanako\\vibechem\\packages\\engine\\src\\vibechem_engine\\api\\runs.py", line 369, in _work',
  "    result = run(secret_value=0.123456)",
  '  File "/home/hanako/.venv/lib/python3.14/site-packages/numpy/linalg/_linalg.py", line 12, in solve',
  "    raise LinAlgError",
  '  File "vibechem_core\\blocks\\model\\pls.py", line 88, in fit',
  "    check(x)",
  "ValueError: bad value 0.123456 in C:\\Users\\hanako\\patient_17.csv",
  "PatientName: Hanako",
  "/home/hanako/patient_17.csv",
].join("\n");

const line = (message: string, extra: object = {}) =>
  JSON.stringify({
    time: "2026-12-11T01:02:00.000Z",
    level: "error",
    logger: "vibechem_engine.api.runs",
    message,
    ...extra,
  });

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "vibechem-diagnostics-"));
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("diagnostics", () => {
  it("shows every field and no user path, file name or data value", async () => {
    writeFileSync(
      join(folder, "engine.log"),
      [
        line("started C:\\Users\\hanako\\project", { level: "info" }),
        line(`run ${RUN} failed on C:\\Users\\hanako\\patient_17.csv (${TRACE})`, {
          traceback: TRACEBACK,
        }),
        "not json /home/hanako",
        "",
      ].join("\n"),
    );
    const text = buildDiagnostics({
      now: new Date("2026-12-11T01:02:03.456Z"),
      appVersion: "0.1.0",
      versions: { engine_version: "0.1.0", native_version: "0.1.0" },
      os: { platform: "win32", release: "10.0.26300", arch: "x64" },
      cpuCount: 16,
      context: runContext({ run_ids: [RUN], node_ids: ["nd_3"] }),
      log: await readErrors(folder),
    });
    expect(JSON.parse(text)).toMatchInlineSnapshot(`
      {
        "app_version": "0.1.0",
        "cpu_count": 16,
        "diagnostics_version": 1,
        "engine_version": "0.1.0",
        "errors": [
          {
            "exception": "ValueError",
            "frames": [
              "vibechem_engine.api.runs:369 _work",
              "vibechem_core.blocks.model.pls:88 fit",
            ],
            "ids": [
              "run_01JD8R5V9Q2W3E4R5T6Y7V8H9J",
              "tr_01JD8R5V9Q2W3E4R5T6Y7V8H9K",
            ],
            "logger": "vibechem_engine.api.runs",
            "time": "2026-12-11T01:02:00.000Z",
          },
        ],
        "generated_at": "2026-12-11T01:02:03.456Z",
        "log": "ok",
        "native_version": "0.1.0",
        "node_ids": [
          "nd_3",
        ],
        "os": {
          "arch": "x64",
          "platform": "win32",
          "release": "10.0.26300",
        },
        "run_ids": [
          "run_01JD8R5V9Q2W3E4R5T6Y7V8H9J",
        ],
      }
    `);
    for (const secret of ["hanako", "Hanako", "patient", "0.123456", "Users", "/home", ".csv"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("keeps the last 20 errors across rotated files, oldest first", async () => {
    const numbered = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) =>
        line("x", {
          time: `2026-12-11T01:00:${String(from + i).padStart(2, "0")}.000Z`,
        }),
      ).join("\n");
    writeFileSync(join(folder, "engine.log.1"), numbered(0, 15));
    writeFileSync(join(folder, "engine.log"), numbered(15, 10));
    const { log, errors } = await readErrors(folder);
    expect(log).toBe("ok");
    expect(errors).toHaveLength(20);
    expect(errors[0]?.time).toBe("2026-12-11T01:00:05.000Z");
    expect(errors[19]?.time).toBe("2026-12-11T01:00:24.000Z");
  });

  it("says when the log is missing or cannot be read, instead of showing no errors", async () => {
    expect(await readErrors(folder)).toEqual({ log: "missing", errors: [] });
    mkdirSync(join(folder, "engine.log")); // a folder where the file should be
    expect(await readErrors(folder)).toEqual({ log: "unreadable", errors: [] });
  });

  it("drops a logger or time that is not what the engine writes", async () => {
    writeFileSync(
      join(folder, "engine.log"),
      line("x", { logger: "/home/hanako/x", time: "yesterday at /home/hanako" }),
    );
    expect((await readErrors(folder)).errors).toEqual([
      { time: null, logger: null, exception: null, frames: [], ids: [] },
    ]);
  });

  it("does not take a file or folder name for a node id", async () => {
    writeFileSync(
      join(folder, "engine.log"),
      [
        line("cannot read C:\\data\\nd_20240101\\scan.csv"),
        line("sample nd_4471 final.csv is empty"),
        line("task t1 of node nd_3 failed"),
      ].join("\n"),
    );
    expect((await readErrors(folder)).errors.map((e) => e.ids)).toEqual([[], [], ["nd_3"]]);
  });

  it("names the exception of the engine's own types and of a traceback sent as a message", async () => {
    const failed = (last: string) =>
      [
        "Traceback (most recent call last):",
        '  File "vibechem_engine\\pipeline.py", line 9, in load',
        "    raise",
        last,
      ].join("\n");
    writeFileSync(
      join(folder, "engine.log"),
      [
        line("x", { traceback: failed("vibechem_engine.pipeline.PipelineInvalid: C:\\a.csv") }),
        line(failed("vibechem_engine.pipeline.DataMismatch: x")),
      ].join("\n"),
    );
    const { errors } = await readErrors(folder);
    expect(errors.map((e) => e.exception)).toEqual([
      "vibechem_engine.pipeline.PipelineInvalid",
      "vibechem_engine.pipeline.DataMismatch",
    ]);
    expect(errors[1]?.frames).toEqual(["vibechem_engine.pipeline:9 load"]);
  });

  it("accepts only engine ids from the page", () => {
    expect(
      runContext({
        run_ids: [RUN, "C:\\Users\\hanako", 7, RUN],
        node_ids: ["nd_12", "nd_patient", "nd_1.csv"],
      }),
    ).toEqual({ run_ids: [RUN], node_ids: ["nd_12"] });
    expect(runContext(null)).toEqual({ run_ids: [], node_ids: [] });
    expect(runContext({ run_ids: "x" })).toEqual({ run_ids: [], node_ids: [] });
  });

  it("asks the engine for its versions, and gives null when it does not answer", async () => {
    const connection = Promise.resolve({ port: 5000, token: "t" });
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        Response.json({ engine_version: "0.1.0", native_kernels: { version: "0.2.0" } }),
      ),
    );
    expect(await engineVersions(() => connection, fetchFn)).toEqual({
      engine_version: "0.1.0",
      native_version: "0.2.0",
    });
    expect(fetchFn.mock.calls[0]?.[0]).toBe("http://127.0.0.1:5000/api/v1/system");

    const none = { engine_version: null, native_version: null };
    expect(await engineVersions(() => Promise.reject(new Error("gave up")), fetchFn)).toEqual(none);
    // A restart in progress: the connection does not come in time.
    expect(await engineVersions(() => new Promise<never>(() => undefined), fetchFn, 20)).toEqual(
      none,
    );
  });
});

describe("the link of a problem report (plan_phase7.md §12.6)", () => {
  const report = { title: "PLS stops & closes", body: "## Steps\n1. Run #2?", shortBody: "short" };

  it("opens a new issue of the release repository with exactly the shown text", () => {
    const { url, complete } = problemReportUrl("github", report);
    const link = new URL(url);
    expect(`${link.origin}${link.pathname}`).toBe(
      "https://github.com/PengooNg/VibeChem/issues/new",
    );
    expect(link.searchParams.get("title")).toBe(report.title);
    expect(link.searchParams.get("body")).toBe(report.body);
    expect(complete).toBe(true);
  });

  it("writes an e-mail with no address filled in", () => {
    const { url } = problemReportUrl("email", report);
    expect(url).toBe(
      `mailto:?subject=${encodeURIComponent(report.title)}&body=${encodeURIComponent(report.body)}`,
    );
  });

  it("takes the short text when the whole one does not fit in a link", () => {
    const long = { ...report, body: "x".repeat(MAX_URL) };
    const { url, complete } = problemReportUrl("github", long);
    expect(new URL(url).searchParams.get("body")).toBe("short");
    expect(complete).toBe(false);
  });

  it("cuts a short text that is still too long, without breaking a character", () => {
    const long = "診𠮷".repeat(MAX_URL);
    for (const target of ["github", "email"] as const) {
      const { url, complete } = problemReportUrl(target, {
        title: long,
        body: long,
        shortBody: long,
      });
      expect(url.length).toBeLessThanOrEqual(MAX_URL);
      expect(url.length).toBeGreaterThan(MAX_URL - 100);
      expect(complete).toBe(false);
    }
  });

  it("refuses another target or a report that is not text, so no other address can be opened", () => {
    expect(() => problemReportUrl("https://example.org", report)).toThrow("target");
    expect(() => problemReportUrl("github", { ...report, body: 1 })).toThrow("text");
    expect(() => problemReportUrl("github", null)).toThrow("text");
  });
});

describe("error messages of the engine", () => {
  it("accepts plain words that say what to do", () => {
    expect(errorMessageProblems("The file has no numbers. Choose another file.")).toEqual([]);
  });

  it.each([
    ["  ", ["empty"]],
    ["ValueError: bad shape. Check the data.", ["internal_name"]],
    ["RUN_OUT_OF_MEMORY. Close other programs.", ["internal_name"]],
    ['Traceback (most recent call last):\n  File "x.py"\nTry again.', ["traceback"]],
    ["The matrix is singular.", ["no_fix"]],
  ])("finds what is wrong with %j", (message, problems) => {
    expect(errorMessageProblems(message)).toEqual(problems);
  });
});
