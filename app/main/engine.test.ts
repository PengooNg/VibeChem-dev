// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/engine.test.ts
// @vitest-environment node
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  devEngineCommand,
  type Engine,
  type EngineStatus,
  packagedEngineCommand,
  parseListeningLine,
  superviseEngine,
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

  it("runs the bundled engine with the bundled testdata and dev mode forced off", () => {
    expect(packagedEngineCommand("res", "darwin", { PATH: "p", VIBECHEM_DEV: "1" })).toEqual({
      file: join("res", "engine", "vibechem-engine"),
      args: ["--testdata-dir", join("res", "testdata")],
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
  const engine: Engine = { connection, exited, stop };
  const crash = () => {
    fail();
    die();
  };
  return { engine, up, die: crash, stop };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(maxRestarts?: number) {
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

  it("counts restarts again after a successful start", async () => {
    const { made, seen } = setup(1);
    made[0]?.die();
    await tick();
    made[1]?.up();
    await tick();
    made[1]?.die();
    await tick();
    expect(seen).toEqual(["restarting", "restarted", "restarting"]);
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
