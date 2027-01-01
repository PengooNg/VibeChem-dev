// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/engine.ts — start the engine and read its port + token (DATA_MODEL.md §1).
//
// Development: `python -m vibechem_engine.api` from the repository's uv environment with
// VIBECHEM_DEV=1 (T0.10). Packaged app: the PyInstaller engine bundle that electron-builder
// copies into the app's resources (T0.11). `superviseEngine` restarts it after a crash (F-84, T4.11)
// or when it stops answering (T5.01), and names the block that was running (plan_phase7.md §12.6).
// Both write what happens to the engine, and its stderr, to a file in the log folder: the packaged
// app has no console (R109 c, R124 b).
import { type ChildProcess, spawn } from "node:child_process";
import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

/** Port + session token announced by the engine's `engine.listening` line. */
export interface EngineConnection {
  port: number;
  token: string;
}

// A first launch of the frozen engine can be slow (virus scanners check its files); the
// installer smoke test allows the same 120 s (scripts/smoke_engine.py).
const START_TIMEOUT_MS = 120_000;

/** Lives beside `engine.log`, which only the engine writes; it has the same JSON lines. */
export const SUPERVISOR_LOG = "engine-supervisor.log";
const LOG_MAX_BYTES = 1024 * 1024;
const LOG_BACKUPS = 3;
const LOG_MAX_CHARS = 8_000; // of one message
/** How long the last words of an ended engine are waited for. */
const STDERR_GRACE_MS = 1_000;

type LogLevel = "info" | "warning" | "error";

/** Where the main process writes about the engine. */
export interface EngineLog {
  write(level: LogLevel, logger: string, message: string): void;
  /** `text` without the session token or any other credential. */
  redact(text: string): string;
  /** From now on `secret` is left out of every message. */
  hide(secret: string): void;
}

/**
 * The supervisor log in `folder` (`undefined`: nothing is written to disk). At `maxBytes` it
 * becomes `.1`, `.1` becomes `.2`, and so on; the oldest of `backups` files is overwritten. Writes
 * are synchronous, so the last line before a crash is on disk. A folder that cannot be written is
 * reported once and never stops the app.
 */
export function openEngineLog(
  folder: string | undefined,
  maxBytes: number = LOG_MAX_BYTES,
  backups: number = LOG_BACKUPS,
): EngineLog {
  const secrets = new Set<string>();
  let reported = false;
  const redact = (text: string): string => {
    let clean = text;
    for (const secret of secrets) clean = clean.replaceAll(secret, "[hidden]");
    return clean.replace(/(\bBearer\s+|\btoken["']?\s*[=:]\s*["']?)[^\s"'&,}]+/gi, "$1[hidden]");
  };
  const append = (file: string, line: string): void => {
    const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    if (size > 0 && size + Buffer.byteLength(line) > maxBytes) {
      for (let i = backups; i > 0; i--) {
        const from = i === 1 ? file : `${file}.${String(i - 1)}`;
        if (statSync(from, { throwIfNoEntry: false }) !== undefined) {
          renameSync(from, `${file}.${String(i)}`);
        }
      }
    }
    appendFileSync(file, line);
  };
  return {
    redact,
    hide: (secret) => {
      if (secret !== "") secrets.add(secret);
    },
    write: (level, logger, message) => {
      if (folder === undefined || folder === "") return;
      const entry = {
        time: new Date().toISOString(),
        level,
        logger,
        message: redact(message).slice(0, LOG_MAX_CHARS),
      };
      try {
        mkdirSync(folder, { recursive: true });
        append(join(folder, SUPERVISOR_LOG), `${JSON.stringify(entry)}\n`);
      } catch (error) {
        if (!reported) console.error("[engine] the supervisor log cannot be written", error);
        reported = true;
      }
    },
  };
}

/** An error and what caused it, in one line (`fetch` hides the reason in `cause`). */
function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause === undefined ? "" : ` (${reasonOf(error.cause)})`;
  return `${error.name}: ${error.message}${cause}`;
}

/** Parse one stdout line; returns the connection for an `engine.listening` event, else null. */
export function parseListeningLine(line: string): EngineConnection | null {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return null; // not the announcement (e.g. a log line)
  }
  if (typeof message !== "object" || message === null) return null;
  const { event, port, token } = message as Record<string, unknown>;
  if (event !== "engine.listening" || typeof port !== "number" || typeof token !== "string") {
    return null;
  }
  return { port, token };
}

/** How to launch the engine process. */
export interface EngineCommand {
  file: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

/** Development: the repository's uv environment (`uv sync` creates `.venv`), dev mode on. */
export function devEngineCommand(
  repoRoot: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): EngineCommand {
  const python =
    platform === "win32"
      ? join(repoRoot, ".venv", "Scripts", "python.exe")
      : join(repoRoot, ".venv", "bin", "python");
  return {
    file: python,
    args: ["-m", "vibechem_engine.api"],
    cwd: repoRoot,
    env: { ...env, VIBECHEM_DEV: "1" },
  };
}

/**
 * Packaged app: `<resources>/engine/vibechem-engine[.exe]` (electron-builder.yml `extraResources`).
 * Dev mode is forced off, so only the app origin passes.
 */
export function packagedEngineCommand(
  resourcesPath: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): EngineCommand {
  const engineDir = join(resourcesPath, "engine");
  const productionEnv = { ...env };
  delete productionEnv["VIBECHEM_DEV"];
  return {
    file: join(engineDir, platform === "win32" ? "vibechem-engine.exe" : "vibechem-engine"),
    args: [],
    cwd: engineDir,
    env: productionEnv,
  };
}

/** A started engine: its connection (once announced) and a way to stop it. */
export interface Engine {
  pid: number | undefined;
  connection: Promise<EngineConnection>;
  /** Resolves when the process has ended, whatever the reason. */
  exited: Promise<void>;
  stop(): void;
  /** Ends the process without asking it: a hung or suspended one ignores `stop()`. */
  kill(): void;
  /** Writes an event about this engine to the supervisor log. */
  log?(level: LogLevel, message: string): void;
}

/** Start the engine; `connection` resolves when it announces port + token. */
export function startEngine(command: EngineCommand): Engine {
  // Step 1: spawn the engine; its stderr goes to the supervisor log and to this process's stderr.
  const log = openEngineLog(command.env["VIBECHEM_LOG_DIR"]);
  const note = (level: LogLevel, message: string): void => {
    log.write(level, "engine.supervisor", message);
  };
  const child: ChildProcess = spawn(command.file, command.args, {
    cwd: command.cwd,
    env: command.env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  if (child.pid !== undefined) note("info", `engine started, process ${String(child.pid)}`);
  if (child.stderr !== null) {
    createInterface({ input: child.stderr }).on("line", (line) => {
      log.write("info", "engine.stderr", line);
      console.error(log.redact(line));
    });
  }

  // Step 2: wait for the one `engine.listening` line, or fail on exit/timeout.
  const connection = new Promise<EngineConnection>((resolve, reject) => {
    const timer = setTimeout(() => {
      note("error", `engine did not start within ${String(START_TIMEOUT_MS / 1000)} s; ending it`);
      child.kill("SIGKILL"); // don't leave a late or hung engine behind
      reject(new Error(`engine did not start within ${START_TIMEOUT_MS / 1000} s`));
    }, START_TIMEOUT_MS);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      const how = signal === null ? `code ${String(code)}` : `signal ${signal}`;
      note(code === 0 ? "info" : "warning", `engine exited with ${how}`);
      // Before the announcement this rejects; after it, the promise is settled and only the log
      // remains (`superviseEngine` decides about a restart).
      console.error(`[engine] exited with code ${String(code)}`);
      reject(new Error(`engine exited with code ${String(code)} before it was ready`));
    });
    if (child.stdout === null) throw new Error("engine stdout is not piped");
    createInterface({ input: child.stdout }).on("line", (line) => {
      const announced = parseListeningLine(line);
      if (announced !== null) {
        clearTimeout(timer);
        log.hide(announced.token);
        note("info", "engine is listening");
        resolve(announced);
      }
    });
  });

  const exited = new Promise<void>((resolve) => {
    // `exit`, not `close`: a worker that outlives a crashed engine keeps stdout open (R104).
    child.once("exit", () => {
      child.stdout?.destroy();
      // Its last words (a traceback) can still be in the pipe, which a worker may keep open too.
      setTimeout(() => child.stderr?.destroy(), STDERR_GRACE_MS).unref();
      resolve();
    });
    child.on("error", (error) => {
      note("error", `engine process: ${reasonOf(error)}`);
      // Only a process that was never spawned has no `exit` to wait for; a failed kill does.
      if (child.pid === undefined) resolve();
      else console.error("[engine]", error);
    });
  });

  return {
    pid: child.pid,
    connection,
    exited,
    stop: () => {
      if (child.exitCode === null) child.kill();
    },
    kill: () => {
      if (child.exitCode === null) child.kill("SIGKILL");
    },
    log: note,
  };
}

/** How the supervisor finds an engine that is alive but no longer answers. */
export interface HealthCheck {
  /** `missed` gets the reason when there is no answer. */
  ping(connection: EngineConnection, missed?: (reason: string) => void): Promise<boolean>;
  intervalMs: number;
  /** The wait after a missed check; without it `intervalMs`. */
  retryMs?: number;
  /** Missed checks in a row before the engine is killed. */
  failures: number;
}

// shortcut: an engine that cannot answer for 30 s (3 × 10 s) while busy is killed too;
// raise `failures` if a long computation ever blocks its API that long (RISKS.md).
// A healthy engine is asked rarely; after a missed check it is asked more often, so that one that
// hangs is still found within 40 s.
const HEALTH_INTERVAL_MS = 15_000;
const HEALTH_RETRY_MS = 5_000;
const HEALTH_TIMEOUT_MS = 5_000;

/** True when `GET /health` gets any answer in time (DATA_MODEL.md §2). */
export async function pingEngine(
  { port, token }: EngineConnection,
  timeoutMs: number = HEALTH_TIMEOUT_MS,
  missed?: (reason: string) => void,
): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${String(port)}/api/v1/health`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    await response.arrayBuffer(); // frees the socket
    return true;
  } catch (error) {
    missed?.(reasonOf(error));
    return false;
  }
}

export const ENGINE_HEALTH: HealthCheck = {
  ping: (connection, missed) => pingEngine(connection, HEALTH_TIMEOUT_MS, missed),
  intervalMs: HEALTH_INTERVAL_MS,
  retryMs: HEALTH_RETRY_MS,
  failures: 3,
};

/** What the supervisor tells the app: a restart began, finished, or was given up. */
export type EngineStatus = "restarting" | "restarted" | "failed";

/** The block that was running when the engine ended. */
export interface EngineCrash {
  crashedNodeId: string;
  crashedBlockName: string;
  crashCountForNode: number;
  /** Do not offer to run it again: it would crash in an endless loop. */
  locked: boolean;
}

/** This many engine crashes while one block runs lock it. */
export const CRASHES_TO_LOCK = 2;

/** An engine that is started again when it ends on its own. */
export interface SupervisedEngine {
  /** Port + token of the engine now (waits for a restart in progress). */
  connection(): Promise<EngineConnection>;
  stop(): void;
  /** Kills the process as a crash would (end-to-end test hook). */
  crash(): void;
  /** Process id of the engine now (end-to-end test hook). */
  pid(): number | undefined;
  /** The block the engine is running now; null when it finished. A crash is blamed on it. */
  reportActiveNode(nodeId: string | null, blockName?: string): void;
}

/** After this many restarts in a row the supervisor gives up. */
export const MAX_RESTARTS = 3;
/** An engine that ran this long before it ended counts as a fresh start, not a crash loop. */
export const STABLE_MS = 30_000;

/**
 * Start the engine and start it again whenever it ends without `stop()`; with `health`, an engine
 * that stops answering is killed, so it is restarted the same way (ARCHITECTURE.md §3.6).
 * `prepare` runs on every new engine before its port is handed out (the saved settings, R79); when
 * it fails, the engine is used as it is.
 */
export function superviseEngine(
  start: () => Engine,
  onStatus: (status: EngineStatus, crash?: EngineCrash) => void,
  maxRestarts: number = MAX_RESTARTS,
  stableMs: number = STABLE_MS,
  health?: HealthCheck,
  prepare?: (connection: EngineConnection) => Promise<void>,
): SupervisedEngine {
  const prepared = async (engine: Engine): Promise<EngineConnection> => {
    const connection = await engine.connection;
    try {
      await prepare?.(connection);
    } catch (error) {
      console.error("[engine] the saved settings were not applied", error);
      engine.log?.("error", `the saved settings were not applied: ${reasonOf(error)}`);
    }
    return connection;
  };
  let stopped = false;
  let gaveUp = false;
  let upSince = 0;
  let silentSince = 0; // first missed health check of the current run of misses
  let restarts = 0;
  let current = start();
  let ready = prepared(current);
  let restarted = false; // the engine now running is a replacement
  let active: { nodeId: string; blockName: string } | null = null;
  let crashed: EngineCrash | undefined; // blamed for the restart in progress
  // shortcut: counted until the app quits. Node ids repeat between pipelines, so the block's name is
  // part of the key; pass a pipeline id too if two same-named blocks ever lock each other.
  const crashes = new Map<string, number>();
  const blame = (): void => {
    if (active === null) return;
    const key = JSON.stringify([active.nodeId, active.blockName]);
    const count = (crashes.get(key) ?? 0) + 1;
    crashes.set(key, count);
    crashed = {
      crashedNodeId: active.nodeId,
      crashedBlockName: active.blockName,
      crashCountForNode: count,
      locked: count >= CRASHES_TO_LOCK,
    };
    active = null;
  };
  const notify = (status: EngineStatus): void => {
    if (crashed === undefined) onStatus(status);
    else onStatus(status, crashed);
  };
  const checkHealth = async (engine: Engine, connection: EngineConnection): Promise<void> => {
    if (health === undefined) return;
    let ended = false;
    void engine.exited.then(() => {
      ended = true;
    });
    const running = () => !stopped && !ended && current === engine;
    let missed = 0;
    while (running()) {
      const wait = missed > 0 ? (health.retryMs ?? health.intervalMs) : health.intervalMs;
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (!running()) return;
      const asked = Date.now();
      let reason = "no reason given";
      const answered = await health.ping(connection, (why) => {
        reason = why;
      });
      if (!running()) return;
      missed = answered ? 0 : missed + 1;
      if (answered) silentSince = 0;
      else {
        if (missed === 1) silentSince = asked;
        const count = `${String(missed)} of ${String(health.failures)}`;
        engine.log?.("warning", `no answer to a health check (${count}): ${reason}`);
      }
      if (missed >= health.failures) {
        console.error(`[engine] no answer to ${String(missed)} health checks; restarting it`);
        engine.log?.("error", "the engine does not answer; ending it");
        engine.kill();
        return;
      }
    }
  };
  const watch = (engine: Engine): void => {
    ready.then(
      (connection) => {
        if (gaveUp || current !== engine) return; // it ended while it was prepared
        upSince = Date.now();
        if (restarted) notify("restarted");
        crashed = undefined;
        void checkHealth(engine, connection);
      },
      () => undefined, // a start that failed also ends the process: `exited` handles it
    );
    void engine.exited.then(() => {
      if (stopped || current !== engine) return;
      // The time a hung engine spent not answering does not count as running.
      if (upSince > 0 && (silentSince || Date.now()) - upSince >= stableMs) restarts = 0;
      upSince = 0;
      silentSince = 0;
      const during = active === null ? "" : ` while block ${active.nodeId} was running`;
      blame();
      restarts += 1;
      if (restarts > maxRestarts) {
        gaveUp = true; // its port is dead: connection() must say so, not hand it out
        engine.log?.("error", `the engine ended${during}; not restarted again`);
        notify("failed");
        return;
      }
      const attempt = `${String(restarts)} of ${String(maxRestarts)}`;
      engine.log?.("warning", `the engine ended${during}; restart ${attempt}`);
      notify("restarting");
      restarted = true;
      current = start();
      ready = prepared(current);
      watch(current);
    });
  };
  watch(current);
  return {
    connection: () =>
      gaveUp ? Promise.reject(new Error("the engine could not be restarted")) : ready,
    stop: () => {
      stopped = true;
      current.log?.("info", "the app stops the engine");
      current.stop();
    },
    crash: () => {
      current.kill();
    },
    pid: () => current.pid,
    reportActiveNode: (nodeId, blockName) => {
      active = nodeId === null ? null : { nodeId, blockName: blockName ?? nodeId };
    },
  };
}
