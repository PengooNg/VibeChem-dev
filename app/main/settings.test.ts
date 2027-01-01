// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/settings.test.ts — the settings file and its replay to every engine start (R79).
// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type Engine, type EngineConnection, type EngineStatus, superviseEngine } from "./engine";
import { createSettingsStore, replaySettings } from "./settings";

const SAVED = {
  cores_to_use: 4,
  memory_budget_fraction: 0.5,
  cache_cap_bytes: 1_000_000,
  default_seed: 7,
  auto_run_limit: "low",
};
/** Kept on this machine only: the engine has no such fields. */
const PREFS = {
  decimal_sign: "comma",
  sig_figs: 3,
  density: "compact",
  font_size: "large",
  motion: "reduced",
  lowMemoryMode: true,
};
const DEFAULTS = {
  language: "en",
  theme: "daylight",
  show_student_tips: true,
  cores_to_use: 2,
  memory_budget_fraction: 0.7,
  cache_cap_bytes: 5_368_709_120,
  default_seed: 69,
  auto_run_limit: "high",
};

let folder: string;
let file: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "vibechem-settings-"));
  file = join(folder, "user", "settings.json");
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(folder, { recursive: true, force: true });
});

describe("settings file", () => {
  it("keeps the settings for the next start and leaves no temporary file", () => {
    expect(createSettingsStore(file).read()).toEqual({}); // no file yet
    createSettingsStore(file).save(SAVED);
    expect(createSettingsStore(file).read()).toEqual(SAVED);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      schema_version: 1,
      profiles: { default: SAVED },
    });
    expect(readdirSync(join(folder, "user"))).toEqual(["settings.json"]);
  });

  it("changes only the settings it is given, per profile", () => {
    const store = createSettingsStore(file);
    store.save(SAVED);
    store.save({ cores_to_use: 3 });
    store.save({ default_seed: 1 }, "other");
    expect(store.read()).toEqual({ ...SAVED, cores_to_use: 3 });
    expect(store.read("other")).toEqual({ default_seed: 1 });
  });

  it.each([
    ["broken JSON", "{"],
    ["another shape", "null"],
    ["a newer version", JSON.stringify({ schema_version: 2, profiles: { default: SAVED } })],
  ])("starts from the defaults on %s and keeps that file aside", (_name, text) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = createSettingsStore(file);
    store.save(SAVED);
    writeFileSync(file, text);
    expect(store.read()).toEqual({});
    store.save({ cores_to_use: 3 });
    expect(store.read()).toEqual({ cores_to_use: 3 });
    expect(readFileSync(`${file}.bak`, "utf8")).toBe(text);
  });

  it("never moves aside or replaces a file it cannot read", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // A folder in the file's place: reading fails, but not with "not found" (a locked file does so).
    mkdirSync(file, { recursive: true });
    const store = createSettingsStore(file);

    expect(store.read()).toEqual({});
    expect(() => {
      store.save({ cores_to_use: 3 });
    }).toThrow();
    expect(readdirSync(join(folder, "user"))).toEqual(["settings.json"]);
  });

  it("drops values the engine would refuse, and unknown names", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = createSettingsStore(file);
    store.save({
      cores_to_use: 0,
      memory_budget_fraction: 0.95,
      cache_cap_bytes: "1",
      default_seed: 5,
      auto_run_limit: "none",
      autosave_interval_s: 60,
      sig_figs: 40,
      density: "roomy",
      lowMemoryMode: "yes",
      extra: 1,
    });
    expect(store.read()).toEqual({ default_seed: 5 });
    store.save(null);
    expect(store.read()).toEqual({ default_seed: 5 });
  });

  it("keeps the app's own choices too", () => {
    createSettingsStore(file).save(PREFS);
    expect(createSettingsStore(file).read()).toEqual(PREFS);
  });
});

/** An engine API that starts from the defaults, like a new engine process. */
async function fakeApi(logicalCores = 16) {
  const state = { settings: { ...DEFAULTS } as Record<string, unknown>, puts: 0, auth: "" };
  const server = createServer((request, response) => {
    state.auth = request.headers.authorization ?? "";
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString()));
    request.on("end", () => {
      if (request.url === "/api/v1/system") {
        response.end(JSON.stringify({ cpu_cores_logical: logicalCores }));
        return;
      }
      if (request.method === "PUT") {
        state.puts += 1;
        const next = JSON.parse(body) as Record<string, unknown>;
        if (Number(next["cores_to_use"]) > logicalCores) response.statusCode = 422;
        else state.settings = next;
      }
      response.end(JSON.stringify(state.settings));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const connection = { port: (server.address() as AddressInfo).port, token: "t" };
  const close = () => {
    server.closeAllConnections();
    server.close();
  };
  return { state, connection, close };
}

describe("replaySettings", () => {
  it("sends the saved settings and leaves the others as they are", async () => {
    const api = await fakeApi();
    try {
      await replaySettings(api.connection, SAVED);
      expect(api.state.settings).toEqual({ ...DEFAULTS, ...SAVED });
      expect(api.state.auth).toBe("Bearer t");
    } finally {
      api.close();
    }
  });

  it("asks nothing of the engine when nothing for it is saved", async () => {
    await expect(replaySettings({ port: 1, token: "t" }, {})).resolves.toBeUndefined();
    await expect(replaySettings({ port: 1, token: "t" }, PREFS)).resolves.toBeUndefined();
  });

  it("never sends the app's own choices: the engine refuses unknown fields", async () => {
    const api = await fakeApi();
    try {
      await replaySettings(api.connection, { ...SAVED, ...PREFS });
      expect(api.state.settings).toEqual({ ...DEFAULTS, ...SAVED });
    } finally {
      api.close();
    }
  });

  it("lowers saved cores to what this machine has, so the rest still arrives", async () => {
    const api = await fakeApi(2);
    try {
      await replaySettings(api.connection, SAVED);
      expect(api.state.settings).toEqual({ ...DEFAULTS, ...SAVED, cores_to_use: 2 });
    } finally {
      api.close();
    }
  });

  it("rejects when the engine refuses", async () => {
    const server = createServer((_request, response) => {
      response.statusCode = 500;
      response.end("{}");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    try {
      await expect(replaySettings({ port, token: "t" }, SAVED)).rejects.toThrow("500");
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

function fakeEngine(connection: EngineConnection) {
  let die!: () => void;
  const exited = new Promise<void>((resolve) => {
    die = resolve;
  });
  const engine: Engine = {
    pid: connection.port,
    connection: Promise.resolve(connection),
    exited,
    stop: die,
    kill: die,
  };
  return { engine, die };
}

function supervise(
  engines: ReturnType<typeof fakeEngine>[],
  prepare: (connection: EngineConnection) => Promise<void>,
  maxRestarts?: number,
) {
  const seen: EngineStatus[] = [];
  let next = 0;
  const supervised = superviseEngine(
    () => {
      const made = engines[next++];
      if (made === undefined) throw new Error("no more engines");
      return made.engine;
    },
    (status) => seen.push(status),
    maxRestarts,
    undefined,
    undefined,
    prepare,
  );
  return { seen, supervised };
}

describe("settings across engine restarts", () => {
  it("reach the first engine and the one after a crash, before anyone gets its port", async () => {
    const apis = [await fakeApi(), await fakeApi()] as const;
    const engines = apis.map((api) => fakeEngine(api.connection));
    const store = createSettingsStore(file);
    store.save(SAVED);
    try {
      const { seen, supervised } = supervise(engines, (c) => replaySettings(c, store.read()));
      await supervised.connection();
      expect(apis[0].state.settings).toEqual({ ...DEFAULTS, ...SAVED });

      store.save({ cores_to_use: 5 }); // changed while the app runs
      engines[0]?.die();
      await vi.waitFor(() => expect(seen).toContain("restarted"));
      expect(apis[1].state.settings).toEqual({ ...DEFAULTS, ...SAVED, cores_to_use: 5 });
      await expect(supervised.connection()).resolves.toEqual(apis[1].connection);
      supervised.stop();
    } finally {
      for (const api of apis) api.close();
    }
  });

  it("never keep the app from its engine when they cannot be sent", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const connection = { port: 1, token: "t" };
    const { supervised } = supervise([fakeEngine(connection)], () =>
      Promise.reject(new Error("down")),
    );
    await expect(supervised.connection()).resolves.toEqual(connection);
    expect(logged).toHaveBeenCalled();
    supervised.stop();
  });

  it("do not report a restart for an engine that ended while they were sent", async () => {
    const engines = [1, 2].map((port) => fakeEngine({ port, token: "t" }));
    const release: (() => void)[] = [];
    const { seen } = supervise(
      engines,
      () => new Promise<void>((resolve) => release.push(resolve)),
      1,
    );
    engines[0]?.die();
    await vi.waitFor(() => expect(release).toHaveLength(2));
    engines[1]?.die();
    await vi.waitFor(() => expect(seen).toContain("failed"));
    for (const go of release) go();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(seen).toEqual(["restarting", "failed"]);
  });
});
