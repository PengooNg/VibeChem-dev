// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/engine.test.ts
// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  devEngineCommand,
  type Engine,
  type EngineCrash,
  type EngineStatus,
  type HealthCheck,
  openEngineLog,
  packagedEngineCommand,
  parseListeningLine,
  pingEngine,
  startEngine,
  superviseEngine,
  SUPERVISOR_LOG,
} from "./engine";

describe("engine commands", () => {
  it("runs the dev engine from the repository .venv with dev mode on", () => {
    expect(devEngineCommand("repo", "linux", { PATH: "p" })).toEqual({
      file: join("repo", ".venv", "bin", "python"),
      args: ["-m", "vibechem_engine.api"],
      cwd: "repo",
      env: { PATH: "p", VIBECHEM_DEV: "1" },
    });
    expect(devEngineCommand("repo", "win32", {}).file).toBe(
      join("repo", ".venv", "Scripts", "python.exe"),
    );
  });

  it("runs the bundled engine with dev mode forced off", () => {
    expect(packagedEngineCommand("res", "darwin", { PATH: "p", VIBECHEM_DEV: "1" })).toEqual({
      file: join("res", "engine", "vibechem-engine"),
      args: [],
      cwd: join("res", "engine"),
      env: { PATH: "p" },
    });
    expect(packagedEngineCommand("res", "win32", {}).file).toBe(
      join("res", "engine", "vibechem-engine.exe"),
    );
  });
});

describe("parseListeningLine", () => {
  it("reads port and token from the engine.listening line (DATA_MODEL.md §1)", () => {
    const line = JSON.stringify({ event: "engine.listening", port: 52114, token: "abc" });
    expect(parseListeningLine(line)).toEqual({ port: 52114, token: "abc" });
  });

  it.each([
    ["a log line", "INFO: Started server process"],
    ["another event", JSON.stringify({ event: "engine.stopping", port: 1, token: "t" })],
    [
      "a port that is not a number",
      JSON.stringify({ event: "engine.listening", port: "1", token: "t" }),
    ],
    ["a missing token", JSON.stringify({ event: "engine.listening", port: 1 })],
    ["JSON that is not an object", "null"],
  ])("ignores %s", (_name, line) => {
    expect(parseListeningLine(line)).toBeNull();
  });
});

/** A fake engine: `up()` announces it, `die()` ends it, `stop()` ends it like the real one. */
function fakeEngine(port: number) {
  let up!: () => void;
  let die!: () => void;
  let fail!: () => void;
  const connection = new Promise<{ port: number; token: string }>((resolve, reject) => {
    up = () => {
      resolve({ port, token: "t" });
    };
    fail = () => {
      reject(new Error("exited"));
    };
  });
  const exited = new Promise<void>((resolve) => {
    die = resolve;
  });
  const stop = vi.fn(() => {
    die();
  });
  const kill = vi.fn(() => {
    die();
  });
  const engine: Engine = { pid: port, connection, exited, stop, kill };
  const crash = () => {
    fail();
    die();
  };
  return { engine, up, die: crash, stop, kill };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(maxRestarts?: number, stableMs?: number, health?: HealthCheck) {
  const made: ReturnType<typeof fakeEngine>[] = [];
  const seen: EngineStatus[] = [];
  const supervised = superviseEngine(
    () => {
      const fake = fakeEngine(made.length + 1);
      made.push(fake);
      return fake.engine;
    },
    (status) => seen.push(status),
    maxRestarts,
    stableMs,
    health,
  );
  return { made, seen, supervised };
}

describe("superviseEngine", () => {
  it("starts a new engine after a crash and reports it", async () => {
    const { made, seen, supervised } = setup();
    made[0]?.up();
    await tick();
    expect(seen).toEqual([]);
    made[0]?.die();
    await tick();
    expect(seen).toEqual(["restarting"]);
    expect(made).toHaveLength(2);
    made[1]?.up();
    await tick();
    expect(seen).toEqual(["restarting", "restarted"]);
    await expect(supervised.connection()).resolves.toEqual({ port: 2, token: "t" });
  });

  it("gives up after too many restarts in a row", async () => {
    const { made, seen } = setup(2);
    for (let i = 0; i < 3; i++) {
      made[i]?.die(); // never announces
      await tick();
    }
    expect(seen).toEqual(["restarting", "restarting", "failed"]);
    expect(made).toHaveLength(3);
  });

  it("counts restarts again after an engine that ran for a while", async () => {
    const { made, seen } = setup(1, 0);
    made[0]?.die();
    await tick();
    made[1]?.up();
    await tick();
    made[1]?.die();
    await tick();
    expect(seen).toEqual(["restarting", "restarted", "restarting"]);
  });

  it("gives up on an engine that starts and dies at once, and stops handing out its port", async () => {
    const { made, seen, supervised } = setup(2);
    for (let i = 0; i < 3; i++) {
      made[i]?.up();
      await tick();
      made[i]?.die();
      await tick();
    }
    expect(seen).toEqual(["restarting", "restarted", "restarting", "restarted", "failed"]);
    await expect(supervised.connection()).rejects.toThrow("could not be restarted");
  });

  it("does not restart after stop()", async () => {
    const { made, seen, supervised } = setup();
    made[0]?.up();
    supervised.stop();
    await tick();
    expect(seen).toEqual([]);
    expect(made).toHaveLength(1);
  });
});

describe("a hung engine (alive, not answering; R100 b)", () => {
  const checking = (answers: boolean[]): HealthCheck => ({
    ping: () => Promise.resolve(answers.shift() ?? true),
    intervalMs: 1,
    failures: 3,
  });

  it("is killed after that many missed health checks and started again", async () => {
    const { made, seen, supervised } = setup(undefined, undefined, checking([false, false, false]));
    made[0]?.up();
    await vi.waitFor(() => expect(made).toHaveLength(2));
    expect(made[0]?.kill).toHaveBeenCalledOnce();
    expect(seen).toEqual(["restarting"]);
    supervised.stop();
  });

  it("is asked again sooner after a missed check", async () => {
    const health = { ...checking([true, false, false, false]), intervalMs: 200, retryMs: 1 };
    const asked: number[] = [];
    const { ping } = health;
    health.ping = (...args) => {
      asked.push(performance.now());
      return ping(...args);
    };
    const { made, supervised } = setup(undefined, undefined, health);
    made[0]?.up();
    await vi.waitFor(() => expect(made).toHaveLength(2));
    const [first = 0, second = 0, , fourth = 0] = asked;
    expect(second - first).toBeGreaterThan(150);
    expect(fourth - second).toBeLessThan(150);
    supervised.stop();
  });

  it("is left alone when it misses a check now and then", async () => {
    const answers = [false, false, true, false, false, true];
    const { made, supervised } = setup(undefined, undefined, checking(answers));
    made[0]?.up();
    await vi.waitFor(() => expect(answers).toHaveLength(0));
    expect(made[0]?.kill).not.toHaveBeenCalled();
    supervised.stop();
  });
});

describe("pingEngine", () => {
  const listen = async (server: Server) => {
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    return { port: (server.address() as AddressInfo).port, token: "t" };
  };

  it("is true when the engine answers and false when it stays silent", async () => {
    let silent = false;
    let asked = "";
    const server = createServer((request, response) => {
      asked = `${request.url ?? ""} ${request.headers.authorization ?? ""}`;
      if (!silent) response.end("{}");
    });
    const connection = await listen(server);
    try {
      await expect(pingEngine(connection, 1000)).resolves.toBe(true);
      expect(asked).toBe("/api/v1/health Bearer t");
      silent = true;
      const missed = vi.fn();
      await expect(pingEngine(connection, 50, missed)).resolves.toBe(false);
      expect(missed).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("TimeoutError"));
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

describe("startEngine", () => {
  // R104: a loky worker that survives an engine crash keeps the stdout pipe open.
  it("reports the exit although a child of the engine still holds its stdout", async () => {
    const orphan = "setTimeout(() => {}, 20000)";
    const parent = [
      'const { spawn } = require("node:child_process");',
      `const c = spawn(process.execPath, ["-e", ${JSON.stringify(orphan)}], { stdio: ["ignore", "inherit", "ignore"], detached: true });`,
      "console.log(JSON.stringify({ event: 'engine.listening', port: c.pid, token: 't' }));",
      "c.unref();",
      "setTimeout(() => process.exit(1), 200);",
    ].join(" ");
    const engine = startEngine({
      file: process.execPath,
      args: ["-e", parent],
      cwd: process.cwd(),
      env: process.env,
    });
    const { port: orphanPid } = await engine.connection;
    try {
      await engine.exited;
    } finally {
      process.kill(orphanPid);
    }
  }, 10_000);
});

describe("an engine that hangs every time it starts", () => {
  // The hang is noticed after longer than `stableMs`, but the engine was not working that long.
  it("is given up on like one that keeps crashing", async () => {
    const health: HealthCheck = { ping: () => Promise.resolve(false), intervalMs: 50, failures: 4 };
    const { made, seen } = setup(1, 150, health);
    made[0]?.up();
    await vi.waitFor(() => expect(made).toHaveLength(2), { timeout: 2000 });
    made[1]?.up();
    await vi.waitFor(() => expect(seen).toContain("failed"), { timeout: 2000 });
    expect(made).toHaveLength(2);
  });
});

describe("the block that was running when the engine crashed (plan_phase7.md §12.6)", () => {
  function watch(maxRestarts?: number) {
    const made: ReturnType<typeof fakeEngine>[] = [];
    const seen: [EngineStatus, EngineCrash?][] = [];
    const supervised = superviseEngine(
      () => {
        const fake = fakeEngine(made.length + 1);
        made.push(fake);
        return fake.engine;
      },
      (...event) => seen.push(event),
      maxRestarts,
    );
    const crash = async () => {
      made.at(-1)?.die();
      await tick();
    };
    const restart = async () => {
      made.at(-1)?.up();
      await tick();
    };
    return { made, seen, supervised, crash, restart };
  }
  const pls = (count: number, locked: boolean): EngineCrash => ({
    crashedNodeId: "nd_1",
    crashedBlockName: "PLS",
    crashCountForNode: count,
    locked,
  });

  it("names it, and locks it at its second crash", async () => {
    const { seen, supervised, crash, restart } = watch();
    await restart();
    supervised.reportActiveNode("nd_1", "PLS");
    await crash();
    await restart();
    expect(seen).toEqual([
      ["restarting", pls(1, false)],
      ["restarted", pls(1, false)],
    ]);
    seen.length = 0;
    supervised.reportActiveNode("nd_1", "PLS"); // "Run again"
    await crash();
    await restart();
    expect(seen).toEqual([
      ["restarting", pls(2, true)],
      ["restarted", pls(2, true)],
    ]);
  });

  it("counts each block on its own", async () => {
    const { seen, supervised, crash, restart } = watch();
    await restart();
    supervised.reportActiveNode("nd_1", "PLS");
    await crash();
    await restart();
    supervised.reportActiveNode("nd_2", "PCA");
    await crash();
    expect(seen.at(-1)?.[1]).toEqual({
      crashedNodeId: "nd_2",
      crashedBlockName: "PCA",
      crashCountForNode: 1,
      locked: false,
    });
  });

  it("blames no block when none was running", async () => {
    const { seen, supervised, crash, restart } = watch();
    await restart();
    supervised.reportActiveNode("nd_1", "PLS");
    supervised.reportActiveNode(null); // it finished
    await crash();
    await restart();
    expect(seen).toEqual([["restarting"], ["restarted"]]);
  });

  it("blames a block once, and keeps its name while the new engine fails to start", async () => {
    const { seen, supervised, crash, restart } = watch();
    await restart();
    supervised.reportActiveNode("nd_1", "PLS");
    await crash();
    await crash(); // the replacement never announces
    await restart();
    expect(seen).toEqual([
      ["restarting", pls(1, false)],
      ["restarting", pls(1, false)],
      ["restarted", pls(1, false)],
    ]);
    seen.length = 0;
    await crash(); // idle: nothing to blame any more
    await restart();
    expect(seen).toEqual([["restarting"], ["restarted"]]);
  });

  it("names it too when the supervisor gives up", async () => {
    const { seen, supervised, crash, restart } = watch(0);
    await restart();
    supervised.reportActiveNode("nd_1", "PLS");
    await crash();
    expect(seen).toEqual([["failed", pls(1, false)]]);
  });
});

describe("the supervisor log (R109 c, R124 b)", () => {
  let folder = "";
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "vibechem-log-"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(folder, { recursive: true, force: true });
  });
  const lines = (name = SUPERVISOR_LOG) =>
    readFileSync(join(folder, name), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, string>);

  it("keeps the engine's life and its stderr, without the token", async () => {
    const script = [
      "console.error('starting 光谱');",
      "console.log(JSON.stringify({ event: 'engine.listening', port: 1, token: 'sekret' }));",
      "setTimeout(() => { console.error('last words, sekret'); process.exit(7); }, 200);",
    ].join(" ");
    const engine = startEngine({
      file: process.execPath,
      args: ["-e", script],
      cwd: process.cwd(),
      env: { ...process.env, VIBECHEM_LOG_DIR: folder },
    });
    await engine.connection;
    await engine.exited;
    await vi.waitFor(() => {
      expect(lines().map((line) => line["message"])).toContain("last words, [hidden]");
    });
    const found = lines();
    expect(Object.keys(found[0] ?? {})).toEqual(["time", "level", "logger", "message"]);
    const of = (logger: string) =>
      found.filter((line) => line["logger"] === logger).map((line) => line["message"]);
    expect(of("engine.stderr")).toEqual(["starting 光谱", "last words, [hidden]"]);
    expect(of("engine.supervisor")).toEqual([
      `engine started, process ${String(engine.pid)}`,
      "engine is listening",
      "engine exited with code 7",
    ]);
    expect(readFileSync(join(folder, SUPERVISOR_LOG), "utf8")).not.toContain("sekret");
    // Still on this process's stderr, for a terminal.
    expect(console.error).toHaveBeenCalledWith("last words, [hidden]");
  });

  it("says why an engine that cannot be started did not start", async () => {
    const engine = startEngine({
      file: join(folder, "no-such-engine"),
      args: [],
      cwd: folder,
      env: { VIBECHEM_LOG_DIR: folder },
    });
    await expect(engine.connection).rejects.toThrow("ENOENT");
    await engine.exited;
    expect(lines().at(-1)?.["message"]).toContain("ENOENT");
  });

  it("says why the engine was restarted and when it was given up", async () => {
    const said: string[] = [];
    const made: ReturnType<typeof fakeEngine>[] = [];
    const health: HealthCheck = {
      ping: (_connection, missed) => {
        missed?.("TimeoutError: too slow");
        return Promise.resolve(false);
      },
      intervalMs: 1,
      failures: 2,
    };
    const supervised = superviseEngine(
      () => {
        const fake = fakeEngine(made.length + 1);
        made.push(fake);
        return { ...fake.engine, log: (_level, message) => said.push(message) };
      },
      () => undefined,
      1,
      undefined,
      health,
    );
    supervised.reportActiveNode("nd_1", "PLS");
    made[0]?.up();
    await vi.waitFor(() => expect(made).toHaveLength(2));
    made[1]?.die();
    await tick();
    expect(said).toEqual([
      "no answer to a health check (1 of 2): TimeoutError: too slow",
      "no answer to a health check (2 of 2): TimeoutError: too slow",
      "the engine does not answer; ending it",
      "the engine ended while block nd_1 was running; restart 1 of 1",
      "the engine ended; not restarted again",
    ]);
  });

  it("rotates, and keeps a bounded number of files", () => {
    const log = openEngineLog(folder, 1_000, 2);
    for (let i = 0; i < 60; i++) log.write("info", "engine.stderr", `line ${String(i)}`);
    const files = readdirSync(folder).sort();
    expect(files).toEqual([SUPERVISOR_LOG, `${SUPERVISOR_LOG}.1`, `${SUPERVISOR_LOG}.2`]);
    for (const name of files) expect(statSync(join(folder, name)).size).toBeLessThanOrEqual(1_000);
    expect(lines().at(-1)?.["message"]).toBe("line 59");
    log.write("info", "engine.stderr", "x".repeat(50_000));
    expect(lines().at(-1)?.["message"]).toHaveLength(8_000);
  });

  it.each([
    ["Authorization: Bearer abc.def-1", "Authorization: Bearer [hidden]"],
    ["GET /ws?token=abc&x=1", "GET /ws?token=[hidden]&x=1"],
    [
      '{"event": "engine.listening", "token": "abc"}',
      '{"event": "engine.listening", "token": "[hidden]"}',
    ],
  ])("hides a credential it was not told about: %s", (text, clean) => {
    expect(openEngineLog(undefined).redact(text)).toBe(clean);
  });

  it("goes on without a folder it can write to, and says so once", () => {
    const blocker = join(folder, "file");
    writeFileSync(blocker, "not a folder");
    const log = openEngineLog(join(blocker, "logs"));
    log.write("info", "engine.supervisor", "one");
    log.write("info", "engine.supervisor", "two");
    expect(console.error).toHaveBeenCalledOnce();
  });

  it("reports the exit although a child of the engine still holds its stderr", async () => {
    const orphan = "setTimeout(() => {}, 20000)";
    const parent = [
      'const { spawn } = require("node:child_process");',
      `const c = spawn(process.execPath, ["-e", ${JSON.stringify(orphan)}], { stdio: ["ignore", "ignore", "inherit"], detached: true });`,
      "console.log(JSON.stringify({ event: 'engine.listening', port: c.pid, token: 't0ken' }));",
      "c.unref();",
      "setTimeout(() => process.exit(1), 200);",
    ].join(" ");
    const engine = startEngine({
      file: process.execPath,
      args: ["-e", parent],
      cwd: process.cwd(),
      env: { ...process.env, VIBECHEM_LOG_DIR: folder },
    });
    const { port: orphanPid } = await engine.connection;
    try {
      await engine.exited;
      expect(lines().at(-1)?.["message"]).toBe("engine exited with code 1");
    } finally {
      process.kill(orphanPid);
    }
  }, 10_000);
});
