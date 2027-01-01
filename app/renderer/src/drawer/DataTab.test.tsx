// SPDX-License-Identifier: GPL-3.0-or-later
// Datasets with damaged or missing files in the Data tab: named, with what to do, and deletable.
import i18next from "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EngineRequestError } from "@/api/client";
import { notifyDatasetsChanged, useDatasetsVersion } from "@/data/importData";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY_HUD, useRun } from "@/state/run";
import { useViewState } from "@/state/viewState";

import { DataTab } from "./DataTab";

const engine = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: engine.request,
}));

let damaged: { dataset_id: string; name: string }[] = [];
let refusal: EngineRequestError | null = null;
const deletes = () => engine.request.mock.calls.filter(([, method]) => method === "delete");

beforeEach(() => {
  damaged = [{ dataset_id: "ds_1", name: "Honey" }];
  refusal = null;
  engine.request.mockReset();
  engine.request.mockImplementation((_c: unknown, method: string) => {
    if (method !== "delete") return Promise.resolve({ datasets: [], damaged });
    if (refusal !== null) return Promise.reject(refusal);
    damaged = [];
    return Promise.resolve(undefined);
  });
  useProject.setState({ project: { project_id: "prj" } as never });
});

afterEach(async () => {
  cleanup();
  useProject.setState({ project: null });
  usePipeline.setState({ meta: null, nodes: [], edges: [], groups: [] });
  useRun.setState({ nodes: {}, hud: EMPTY_HUD });
  useViewState.getState().reset();
  await i18next.changeLanguage("en");
});

const show = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DataTab />
    </QueryClientProvider>,
  );
};
const press = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
};

describe("damaged datasets", () => {
  it("names each one and says what to do, and does not call the project empty", async () => {
    show();
    expect(await screen.findByText(/^The files of “Honey” are damaged or missing\./)).toBeTruthy();
    expect(screen.getByText(/Import the original data again/)).toBeTruthy();
    expect(screen.queryByText(/No data yet/)).toBeNull();
  });

  it("does not show the ID of a dataset whose name is lost", async () => {
    damaged = [{ dataset_id: "ds_1", name: "ds_1" }];
    show();
    expect(
      await screen.findByText(/^The files of a dataset are damaged or missing\./),
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain("ds_1");
  });

  it("deletes one after a second click, also when a pipeline uses it", async () => {
    show();
    await screen.findByText(/Honey/);
    press("Delete dataset");
    expect(deletes()).toHaveLength(0);
    press("Cancel");
    press("Delete dataset");
    const { version } = useDatasetsVersion.getState();
    press("Delete dataset");
    await waitFor(() => {
      expect(screen.queryByText(/Honey/)).toBeNull();
    });
    expect(deletes()).toHaveLength(1);
    expect(deletes()[0]?.[3]).toEqual({
      path: { project_id: "prj", dataset_id: "ds_1" },
      query: { force: true },
    });
    expect(useDatasetsVersion.getState().version).toBe(version + 1);
  });

  it("says why it could not delete one, and keeps it", async () => {
    refusal = new EngineRequestError(0);
    show();
    await screen.findByText(/Honey/);
    press("Delete dataset");
    press("Delete dataset");
    expect((await screen.findByRole("alert")).textContent).toMatch(/not responding/);
    expect(screen.getByText(/Honey/)).toBeTruthy();
  });

  it.each(["ja", "vi", "zh"])("has its texts in %s", async (language) => {
    await i18next.changeLanguage(language);
    for (const key of ["damaged", "damaged_unnamed", "delete_dataset", "delete_note"]) {
      expect(i18next.exists(`right_drawer.data.${key}`, { lng: language, fallbackLng: [] })).toBe(
        true,
      );
    }
  });
});

describe("searching a long list", () => {
  const dataset = (i: number) => ({
    dataset_id: `ds_${String(i)}`,
    name: `Sample ${String(i)}`,
    n_samples: 10,
    n_variables: 5,
    result_key: `rk_${String(i)}`,
    axis: { min: 900, max: 1700, unit: "nm" },
    signal_unit: "absorbance",
  });
  const list = (count: number) => Array.from({ length: count }, (_, i) => dataset(i));
  let current = list(10);

  beforeEach(() => {
    current = list(10);
    engine.request.mockImplementation((_c: unknown, method: string) => {
      if (method === "delete") return Promise.resolve(undefined);
      return Promise.resolve({ datasets: current, damaged: [] });
    });
  });

  it("keeps the search visible when the list drops to eight items or fewer", async () => {
    show();
    const search = await screen.findByRole<HTMLInputElement>("searchbox", { name: "Search data" });
    fireEvent.change(search, { target: { value: "Sample 1" } });
    expect(screen.getByText("Sample 1")).toBeTruthy();
    const before = engine.request.mock.calls.length;
    current = list(3);
    await act(async () => {
      notifyDatasetsChanged();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(engine.request.mock.calls.length).toBeGreaterThan(before);
    });
    const stillThere = screen.getByRole<HTMLInputElement>("searchbox", { name: "Search data" });
    expect(stillThere.value).toBe("Sample 1");
    expect(screen.getByText("Sample 1")).toBeTruthy();
    fireEvent.change(stillThere, { target: { value: "" } });
    expect(screen.getByText("Sample 2")).toBeTruthy();
    expect(screen.queryByText("Sample 3")).toBeNull();
  });

  it("clears the filter when the list becomes empty", async () => {
    show();
    const search = await screen.findByRole<HTMLInputElement>("searchbox", { name: "Search data" });
    fireEvent.change(search, { target: { value: "Sample" } });
    current = [];
    await act(async () => {
      notifyDatasetsChanged();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByRole("searchbox", { name: "Search data" })).toBeNull();
    });
    expect(screen.getByText(/No data yet/)).toBeTruthy();
  });

  it("offers sorting by missing values", async () => {
    show();
    const sort = await screen.findByRole<HTMLSelectElement>("combobox", { name: "Sort by" });
    expect([...sort.options].map((option) => option.textContent)).toContain("Missing values");
  });

  it("skips data.dataset nodes under Outputs so datasets never appear twice", async () => {
    usePipeline.setState({
      meta: { pipeline_id: "ppl_1" } as never,
      nodes: [
        {
          id: "nd_ds",
          type: "library",
          position: { x: 0, y: 0 },
          data: { blockId: "data.dataset", label: "Dataset A" },
        },
        {
          id: "nd_snv",
          type: "library",
          position: { x: 200, y: 0 },
          data: { blockId: "preprocess.snv", label: "SNV 1" },
        },
      ],
      edges: [],
      groups: [],
    });
    useRun.setState({
      nodes: {
        nd_ds: { state: "done", warning: false, stored: true },
        nd_snv: { state: "done", warning: false, stored: true },
      },
      hud: EMPTY_HUD,
    });
    engine.request.mockImplementation((_c: unknown, method: string, route: string) => {
      if (method === "delete") return Promise.resolve(undefined);
      if (route.endsWith("/datasets")) return Promise.resolve({ datasets: list(1), damaged: [] });
      return Promise.resolve({
        outputs: [
          {
            port_id: "spectra",
            port_type: "Spectra",
            result_key: "rk_out",
            summary: { shape: [10, 5], axis: { min: 900, max: 1700, unit: "nm" } },
          },
        ],
      });
    });

    show();
    expect(await screen.findByText("SNV 1")).toBeTruthy();
    expect(screen.queryByText("Dataset A")).toBeNull();
  });

  it("preserves filter and sort state across unmount and remount via useViewState", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={client}>
        <DataTab />
      </QueryClientProvider>,
    );
    const search = await screen.findByRole<HTMLInputElement>("searchbox", { name: "Search data" });
    fireEvent.change(search, { target: { value: "Sample 2" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), {
      target: { value: "size" },
    });
    unmount();

    render(
      <QueryClientProvider client={client}>
        <DataTab />
      </QueryClientProvider>,
    );
    expect(
      (await screen.findByRole<HTMLInputElement>("searchbox", { name: "Search data" })).value,
    ).toBe("Sample 2");
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Sort by" }).value).toBe("size");
  });
});
