// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/PopoutShell.test.tsx — the pop-out header with Dock back, and the window of a live
// preview, which holds nothing else.
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { usePipeline } from "@/state/pipeline";
import { useViewState } from "@/state/viewState";

import { usePanel } from "./panelState";
import { popoutFocusKey } from "./popoutLink";
import { PopoutShell } from "./PopoutShell";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete window.vibechem;
  usePanel.setState({ open: false, nodeId: null, draft: null });
  usePipeline.setState({ meta: null, nodes: [], edges: [] });
  useViewState.getState().reset();
});

describe("PopoutShell header", () => {
  it("has its title and Dock back, and leaves closing to the frame of the window", async () => {
    const closeSpy = vi.spyOn(window, "close").mockImplementation(() => undefined);
    const peer = new BroadcastChannel("vibechem.popout");
    const messages: unknown[] = [];
    peer.onmessage = ({ data }: MessageEvent<unknown>) => {
      messages.push(data);
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      render(
        <QueryClientProvider client={client}>
          <PopoutShell target={{ kind: "results", projectId: "prj_1", nodeId: "nd_2" }} />
        </QueryClientProvider>,
      );

      expect(screen.getByRole("heading", { name: "Results" })).toBeTruthy();
      const dockBack = screen.getByRole("button", { name: "Dock back" });
      expect(dockBack.getAttribute("title")).toBe("Return to the main window");
      expect(screen.getAllByRole("button")).toEqual([dockBack]);

      fireEvent.click(dockBack);
      await waitFor(() => {
        expect(messages).toContainEqual({ type: "dock-back", kind: "results", nodeId: "nd_2" });
      });
      expect(closeSpy).toHaveBeenCalledTimes(1);
    } finally {
      peer.close();
    }
  });

  it("scrolls to the element it was opened for, also when that loads later", async () => {
    const shown: unknown[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      shown.push(this.getAttribute("data-element-key"));
    };
    const host = new BroadcastChannel("vibechem.popout");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    useViewState.getState().setView(popoutFocusKey("data"), { elementKey: "viewer:rk_1" });
    try {
      const { container } = render(
        <QueryClientProvider client={client}>
          <PopoutShell target={{ kind: "data", projectId: "prj_1", nodeId: null }} />
        </QueryClientProvider>,
      );
      host.postMessage({
        type: "state",
        ack: 0,
        shared: {
          project: { project_id: "prj_1" },
          checked: null,
          meta: null,
          nodes: [],
          edges: [],
          groups: [],
          execGroups: [],
          runs: {},
          hud: { kind: "idle" },
          panelNodeId: null,
          datasetsVersion: 0,
          engine: 0,
        },
      });
      await waitFor(() => {
        expect(screen.queryByText("Waiting for the main window…")).toBeNull();
      });
      expect(shown).toEqual([]);
      const late = document.createElement("div");
      late.dataset["elementKey"] = "viewer:rk_1";
      container.querySelector("main > div")?.append(late);
      await waitFor(() => {
        expect(shown).toContain("viewer:rk_1");
      });
    } finally {
      host.close();
    }
  });

  it("holds only the live preview of its block, and follows the settings", async () => {
    const asked: { params?: Record<string, unknown> }[] = [];
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.includes("/blocks/")) {
          return Promise.resolve(
            json({
              block_id: "preprocess.snv",
              title_key: "blocks.preprocess.snv.title",
              inputs: [{ port_id: "spectra", port_type: "Spectra" }],
              outputs: [],
              params: [
                { param_id: "ddof", label_key: "x", tooltip_key: "y", type: "int", default: 1 },
              ],
            }),
          );
        }
        if (!url.endsWith("/preview")) return Promise.resolve(json({ datasets: [] }));
        asked.push(JSON.parse(String(init?.body)) as (typeof asked)[number]);
        return Promise.resolve(
          json({
            kind: "spectra_before_after",
            axis: [1, 2],
            axis_unit: "nm",
            before: [[1, 2]],
            after: [[3, 4]],
            n_shown_rows: 1,
            n_total_rows: 1,
            warnings: [],
          }),
        );
      }),
    );
    window.vibechem = {
      engine: () => Promise.resolve({ port: 1, token: "t" }),
    } as unknown as typeof window.vibechem;
    const host = new BroadcastChannel("vibechem.popout");
    host.onmessage = ({ data }: MessageEvent<{ type: string; id?: string }>) => {
      if (data.type === "flush") host.postMessage({ type: "flushed", id: data.id });
    };
    const send = (ddof: number, panelDraft: object | null = null) => {
      host.postMessage({
        type: "state",
        ack: 0,
        shared: {
          project: { project_id: "prj_1" },
          checked: null,
          meta: { pipeline_id: "ppl_1" },
          nodes: [
            { id: "nd_0", data: { blockId: "data.dataset" } },
            { id: "nd_1", data: { blockId: "preprocess.snv", label: "My SNV", params: { ddof } } },
          ],
          edges: [{ id: "e", source: "nd_0", target: "nd_1" }],
          groups: [],
          execGroups: [],
          runs: {},
          hud: { kind: "idle" },
          panelNodeId: "nd_0",
          panelDraft,
          datasetsVersion: 0,
          engine: 0,
        },
      });
    };
    try {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <PopoutShell target={{ kind: "preview", projectId: "prj_1", nodeId: "nd_1" }} />
        </QueryClientProvider>,
      );
      send(1);
      await screen.findByTestId("live-preview");
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Live preview: My SNV");
      expect(screen.queryByRole("heading", { name: "Settings" })).toBeNull();
      expect(document.querySelector("[data-param-id]")).toBeNull();
      send(0); // changed in the main window
      await waitFor(() => {
        expect(asked.at(-1)?.params).toEqual({ ddof: 0 });
      });
      send(0, { nodeId: "nd_1", paramId: "ddof", value: 2 }); // and while a slider moves there
      await waitFor(() => {
        expect(asked.at(-1)).toMatchObject({ params: { ddof: 2 }, max_rows: 20 });
      });
    } finally {
      host.close();
    }
  });

  it("shows focused element title when opened for a specific element", () => {
    useViewState.getState().setView(popoutFocusKey("data"), {
      elementKey: "viewer:rk_1",
      title: "Honey spectra",
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <PopoutShell target={{ kind: "data", projectId: "prj_1", nodeId: null }} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("heading", { name: "Data: Honey spectra" })).toBeTruthy();
  });
});
