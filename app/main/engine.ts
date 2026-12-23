// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/engine.ts — start the engine and read its port + token (DATA_MODEL.md §1).
//
// Development: `python -m vibechem_engine.api` from the repository's uv environment with
// VIBECHEM_DEV=1 (T0.10). Packaged app: the PyInstaller engine bundle that electron-builder
// copies into the app's resources (T0.11). `superviseEngine` restarts it after a crash (F-84, T4.11)
// or when it stops answering (T5.01), and names the block that was running (plan_phase7.md §12.6).
import { type ChildProcess, spawn } from "node:child_process";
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
}

/** Start the engine; `connection` resolves when it announces port + token. */
export function startEngine(command: EngineCommand): Engine {
  // Step 1: spawn the engine; stderr (uvicorn logs) goes to this process's stderr.
  const child: ChildProcess = spawn(command.file, command.args, {
    cwd: command.cwd,
    env: command.env,
    stdio: ["ignore", "pipe", "inherit"],
    windowsHide: true,
  });

  // Step 2: wait for the one `engine.listening` line, or fail on exit/timeout.
  const connection = new Promise<EngineConnection>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL"); // don't leave a late or hung engine behind
      reject(new Error(`engine did not start within ${START_TIMEOUT_MS / 1000} s`));
    }, START_TIMEOUT_MS);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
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
        resolve(announced);
      }
    });
  });

  const exited = new Promise<void>((resolve) => {
    // `exit`, not `close`: a worker that outlives a crashed engine keeps stdout open (R104).
    child.once("exit", () => {
      child.stdout?.destroy();
      resolve();
    });
    child.on("error", (error) => {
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
  };
}

/** How the supervisor finds an engine that is alive but no longer answers. */
export interface HealthCheck {
  ping(connection: EngineConnection): Promise<boolean>;
  intervalMs: number;
  /** Missed checks in a row before the engine is killed. */
  failures: number;
}

// shortcut: an engine that cannot answer for 30 s (3 × 10 s) while busy is killed too;
// raise `failures` if a long computation ever blocks its API that long (RISKS.md).
const HEALTH_INTERVAL_MS = 5_000;
const HEALTH_TIMEOUT_MS = 5_000;

/** True when `GET /health` gets any answer in time (DATA_MODEL.md §2). */
export async function pingEngine(
  { port, token }: EngineConnection,
  timeoutMs: number = HEALTH_TIMEOUT_MS,
): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${String(port)}/api/v1/health`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    await response.arrayBuffer(); // frees the socket
    return true;
  } catch {
    return false;
  }
}

export const ENGINE_HEALTH: HealthCheck = {
  ping: pingEngine,
  intervalMs: HEALTH_INTERVAL_MS,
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
      await new Promise((resolve) => setTimeout(resolve, health.intervalMs));
      if (!running()) return;
      const asked = Date.now();
      const answered = await health.ping(connection);
      if (!running()) return;
      missed = answered ? 0 : missed + 1;
      if (answered) silentSince = 0;
      else if (missed === 1) silentSince = asked;
      if (missed >= health.failures) {
        console.error(`[engine] no answer to ${String(missed)} health checks; restarting it`);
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
      blame();
      restarts += 1;
      if (restarts > maxRestarts) {
        gaveUp = true; // its port is dead: connection() must say so, not hand it out
        notify("failed");
        return;
      }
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
