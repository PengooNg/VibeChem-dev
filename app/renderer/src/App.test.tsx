// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/App.test.tsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { EngineRequestError } from "./api/client";
import { App } from "./App";
import { LANGUAGES, resources } from "./i18n";
import { useExecution } from "./state/execution";
import { useProject } from "./state/project";

// uPlot needs a real canvas; the e2e tests cover drawing.
vi.mock("./plots/SpectraOutput", () => ({ SpectraOutput: () => null }));

// The block library has its own tests; here the engine lists no blocks.
vi.mock("./api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: (_connection: unknown, _method: unknown, route: string) =>
    Promise.resolve(
      route === "/api/v1/projects/{project_id}/pipelines" ? { pipelines: [] } : { blocks: [] },
    ),
}));

/** All dotted keys of a nested string table, e.g. ["app.name", "toolbar.run"]. */
function keys(table: object, prefix = ""): string[] {
  return Object.entries(table).flatMap(([k, v]) =>
    typeof v === "object" && v !== null ? keys(v as object, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

function renderApp() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  // React Flow measures nodes with ResizeObserver, which jsdom lacks.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  cleanup();
});

describe("App", () => {
  it("starts with an empty canvas and Run disabled until a pipeline is drawn", () => {
    renderApp();
    expect(screen.queryAllByTitle("Not run yet")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Run" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("tab", { name: "Spectra" }).getAttribute("aria-selected")).toBe("true");
  });

  it("shows a failed run start under the app bar until it is dismissed", () => {
    useExecution.setState({ error: new EngineRequestError(500) });
    renderApp();
    expect(screen.getByRole("alert").querySelector("span")?.textContent).toBe(
      "The engine returned an error (HTTP 500).",
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not show an empty-canvas import error in another project", async () => {
    useProject.setState({ project: { project_id: "prj_1" } as never });
    renderApp();

    fireEvent.click(within(screen.getByRole("main")).getByRole("button", { name: "Import data" }));
    await screen.findByRole("alert");

    useProject.setState({ project: { project_id: "prj_2" } as never });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("i18n string files", () => {
  it("have the same keys in en, ja and vi", () => {
    const en = keys(resources.en).sort();
    for (const lng of LANGUAGES) {
      expect(keys(resources[lng]).sort()).toEqual(en);
    }
  });

  it("give every block search aliases (search_key, DATA_MODEL.md §2.3)", () => {
    const en = keys(resources.en);
    const titled = en.filter((k) => /^common\.blocks\.[^.]+\.[^.]+\.title$/.test(k));
    expect(titled.length).toBeGreaterThan(0);
    for (const k of titled) expect(en).toContain(k.replace(/title$/, "search"));
  });
});
