// SPDX-License-Identifier: GPL-3.0-or-later
// Datasets with damaged or missing files in the Data tab: named, with what to do, and deletable.
import i18next from "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EngineRequestError } from "@/api/client";
import { useDatasetsVersion } from "@/data/importData";
import { useProject } from "@/state/project";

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
