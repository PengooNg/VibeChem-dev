// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/diagnostics.ts — the "Copy diagnostics" text of a bug report (DATA_MODEL.md §1
// "Diagnostics block", QA.md §6).
//
// It must hold no file path, file name or data value, so it is built from an allow-list: each
// field is copied only when it matches what the engine writes. Log message text is never copied.
// Also the link of "Report a problem" (plan_phase7.md §12.6): the browser or mail program sends the
// report, the app sends nothing.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { EngineConnection } from "./engine";

const MAX_ERRORS = 20;
const MAX_FRAMES = 10;
const MAX_IDS = 20;
// engine.log and its rotated files, newest first (DATA_MODEL.md §1 "Logs").
const LOG_FILES = ["engine.log", "engine.log.1", "engine.log.2", "engine.log.3"];

const ULID = "[0-9A-HJKMNP-TV-Z]{26}";
const RUN_ID = new RegExp(`^run_${ULID}$`);
const NODE_ID = new RegExp(`^nd_(\\d{1,10}|${ULID})$`);
// A short `nd_<n>` could be part of a file name, so it counts only where the engine writes
// "node nd_3"; a ULID cannot be mistaken.
const ID_IN_TEXT = new RegExp(
  `(?<![\\w.-])(?:(?:run|tr|exp|ppl|nd)_${ULID}|(?<=\\bnode )nd_\\d{1,10})(?![\\w-]|\\.\\w)`,
  "g",
);
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const LOGGER = /^[A-Za-z_][\w.]{0,100}$/;
/** `  File "…/vibechem_engine/api/runs.py", line 369, in _work`: only our own packages. */
const FRAME =
  /^ {2}File "(?:[^"]*[\\/])?(vibechem_(?:core|engine|native)(?:[\\/]\w+)+)\.py", line (\d+), in (<?\w+>?)\s*$/;
/** The line that names the exception; the suffix keeps lines of a long message out. */
const EXCEPTION =
  /^([A-Za-z_][\w.]{0,100}(?:Error|Exception|Warning|Interrupt|Exit|Pool|Invalid|Mismatch|Iteration))(?::|$)/;

export interface DiagnosticsError {
  time: string | null;
  logger: string | null;
  exception: string | null;
  frames: string[];
  ids: string[];
}

export interface ErrorLog {
  log: "ok" | "missing" | "unreadable";
  errors: DiagnosticsError[];
}

function allowed(value: unknown, pattern: RegExp): string | null {
  return typeof value === "string" && pattern.test(value) ? value : null;
}

/** One line of engine.log reduced to what is safe to share; null unless it is an error. */
function errorEntry(line: string): DiagnosticsError | null {
  let record: Record<string, unknown>;
  try {
    record = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null; // a half-written line
  }
  if (record?.["level"] !== "error") return null;
  const message = typeof record["message"] === "string" ? record["message"] : "";
  // uvicorn reports a failed start with the traceback as the message.
  const traceback =
    typeof record["traceback"] === "string"
      ? record["traceback"]
      : message.startsWith("Traceback (most recent call last):")
        ? message
        : "";
  const frames: string[] = [];
  const exceptions: string[] = [];
  let inFrames = false;
  for (const text of traceback.split(/\r?\n/)) {
    if (text.startsWith('  File "')) {
      inFrames = true;
      const frame = FRAME.exec(text);
      if (frame !== null) {
        frames.push(`${String(frame[1]).split(/[\\/]/).join(".")}:${frame[2]} ${frame[3]}`);
      }
    } else if (inFrames && !text.startsWith(" ")) {
      inFrames = false; // the first unindented line after the frames
      const name = EXCEPTION.exec(text)?.[1];
      if (name !== undefined) exceptions.push(name);
    }
  }
  return {
    time: allowed(record["time"], TIME),
    logger: allowed(record["logger"], LOGGER),
    exception: exceptions.length > 0 ? exceptions.join(", ") : null,
    frames: frames.slice(-MAX_FRAMES),
    ids: [...new Set(message.match(ID_IN_TEXT) ?? [])],
  };
}

/** The last 20 errors of the engine log, oldest first. */
export async function readErrors(logDir: string): Promise<ErrorLog> {
  const errors: DiagnosticsError[] = [];
  let found = false;
  for (const name of LOG_FILES) {
    let text: string;
    try {
      text = await readFile(join(logDir, name), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      console.warn("[diagnostics] log not readable", error);
      return { log: "unreadable", errors };
    }
    found = true;
    const here = text.split("\n").flatMap((line) => errorEntry(line) ?? []);
    errors.unshift(...here.slice(-(MAX_ERRORS - errors.length)));
    if (errors.length >= MAX_ERRORS) break;
  }
  return { log: found ? "ok" : "missing", errors };
}

export interface RunContext {
  run_ids: string[];
  node_ids: string[];
}

/** The ids the page reports; anything that is not an engine id is dropped. */
export function runContext(value: unknown): RunContext {
  const ids = (list: unknown, pattern: RegExp): string[] =>
    Array.isArray(list)
      ? [...new Set(list.flatMap((id) => allowed(id, pattern) ?? []))].slice(0, MAX_IDS)
      : [];
  const { run_ids, node_ids } = (value ?? {}) as Record<string, unknown>;
  return { run_ids: ids(run_ids, RUN_ID), node_ids: ids(node_ids, NODE_ID) };
}

export interface Versions {
  engine_version: string | null;
  native_version: string | null;
}

const VERSION = /^[0-9A-Za-z.+-]{1,40}$/;

/** Engine and native versions from `GET /system`; nulls when the engine does not answer in time. */
export async function engineVersions(
  connection: () => Promise<EngineConnection>,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 3_000,
): Promise<Versions> {
  const signal = AbortSignal.timeout(timeoutMs);
  const late = new Promise<never>((_resolve, reject) => {
    signal.addEventListener("abort", () => {
      reject(new Error("the engine did not answer in time"));
    });
  });
  try {
    // While the engine restarts, `connection()` waits for it: do not wait with it.
    const { port, token } = await Promise.race([connection(), late]);
    const response = await fetchFn(`http://127.0.0.1:${String(port)}/api/v1/system`, {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
    const system = (await response.json()) as {
      engine_version?: unknown;
      native_kernels?: { version?: unknown };
    };
    return {
      engine_version: allowed(system.engine_version, VERSION),
      native_version: allowed(system.native_kernels?.version, VERSION),
    };
  } catch (error) {
    console.warn("[diagnostics] no versions from the engine", error);
    return { engine_version: null, native_version: null };
  }
}

export function buildDiagnostics(input: {
  now: Date;
  appVersion: string;
  versions: Versions;
  os: { platform: string; release: string; arch: string };
  cpuCount: number;
  context: RunContext;
  log: ErrorLog;
}): string {
  return JSON.stringify(
    {
      diagnostics_version: 1,
      generated_at: input.now.toISOString(),
      app_version: input.appVersion,
      ...input.versions,
      os: input.os,
      cpu_count: input.cpuCount,
      ...input.context,
      log: input.log.log,
      errors: input.log.errors,
    },
    null,
    2,
  );
}

/** The only page a report link opens; the fields of the form go in its query. */
const ISSUE_URL = "https://github.com/PengooNg/VibeChem/issues/new";
/** `shell.openExternal` takes no longer URL on Windows. */
export const MAX_URL = 2081;

function linkOf(target: "github" | "email", title: string, body: string): string {
  const [t, b] = [encodeURIComponent(title), encodeURIComponent(body)];
  // shortcut: the project has no support address yet, so the user fills it in.
  return target === "github"
    ? `${ISSUE_URL}?title=${t}&body=${b}`
    : `mailto:?subject=${t}&body=${b}`;
}

/**
 * The link that hands a report to the browser or the mail program. `target` and `report` come from
 * the page, so only the two fixed kinds of link can result. A `body` too long for a link is
 * replaced by `shortBody`, cut if needed, and `complete` is false.
 */
export function problemReportUrl(
  target: unknown,
  report: unknown,
): { url: string; complete: boolean } {
  if (target !== "github" && target !== "email") throw new Error("report: bad target");
  const { title, body, shortBody } = (report ?? {}) as Record<string, unknown>;
  if (typeof title !== "string" || typeof body !== "string" || typeof shortBody !== "string") {
    throw new Error("report: title, body and shortBody must be text");
  }
  const whole = linkOf(target, title, body);
  if (whole.length <= MAX_URL) return { url: whole, complete: true };
  const head = Array.from(title).slice(0, 100).join(""); // by character, not by half of one
  const rest = Array.from(shortBody).slice(0, MAX_URL);
  let url = linkOf(target, head, rest.join(""));
  while (url.length > MAX_URL && rest.length > 0) {
    rest.length -= Math.ceil((url.length - MAX_URL) / 12); // one character encodes to <= 12
    url = linkOf(target, head, rest.join(""));
  }
  return { url, complete: false };
}

const ERROR_VERBS =
  /\b(add|change|check|choose|close|connect|enter|free|import|increase|install|lower|open|pick|reduce|remove|rename|restart|run|save|select|set|split|try|update|use)\b/i;

export type ErrorMessageProblem = "empty" | "traceback" | "internal_name" | "no_fix";

/**
 * What makes an English error message of the engine unfit to show (plan_phase7.md §12.6: plain
 * words and what to do). A check for tests; "no_fix" only looks for a word that asks for an action.
 */
export function errorMessageProblems(message: string): ErrorMessageProblem[] {
  if (message.trim() === "") return ["empty"];
  const problems: ErrorMessageProblem[] = [];
  if (/Traceback \(most recent call last\)|^\s*File "|^\s*at \S+ \(/m.test(message)) {
    problems.push("traceback");
  }
  // An exception class or an error code is for the log, not for the reader.
  if (/\b[A-Z]\w*(Error|Exception)\b|\b[A-Z]{2,}(_[A-Z0-9]+)+\b/.test(message)) {
    problems.push("internal_name");
  }
  if (!ERROR_VERBS.test(message)) problems.push("no_fix");
  return problems;
}
