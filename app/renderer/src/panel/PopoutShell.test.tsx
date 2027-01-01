// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/PopoutShell.test.tsx — pop-out header with explicit Dock back & Close controls.
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useViewState } from "@/state/viewState";

import { popoutFocusKey } from "./popoutLink";
import { PopoutShell } from "./PopoutShell";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useViewState.getState().reset();
});

describe("PopoutShell header", () => {
  it("renders title, Dock back and Close window controls and posts dock-back / dismiss cleanly", async () => {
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
      const closeBtn = screen.getByRole("button", { name: "Close window" });
      expect(closeBtn.getAttribute("title")).toBe("Close window");

      fireEvent.click(dockBack);
      await waitFor(() => {
        expect(messages).toContainEqual({ type: "dock-back", kind: "results", nodeId: "nd_2" });
      });
      expect(closeSpy).toHaveBeenCalledTimes(1);

      fireEvent.click(closeBtn);
      await waitFor(() => {
        expect(messages).toContainEqual({ type: "dismiss", kind: "results" });
      });
      expect(closeSpy).toHaveBeenCalledTimes(2);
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
