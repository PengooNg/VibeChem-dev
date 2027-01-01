// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/ElementActions.test.tsx — uniform Copy (2× PNG / TSV) + Pop-out / Dock-back bar.
import "@/i18n";

import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { connectPopout, type PopoutLink, popoutFocusKey } from "@/panel/popoutLink";
import { useProject } from "@/state/project";
import { useViewState } from "@/state/viewState";

import { COPIED_MS, ElementActions, PopoutElementContext } from "./ElementActions";

const fakeDataUrl = "data:image/png;base64,iVBORw0KGgo=";

function stubCanvas2d() {
  const ctx = {
    scale: vi.fn(),
    fillStyle: "",
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    translate: vi.fn(),
  };
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ctx as never);
  HTMLCanvasElement.prototype.toDataURL = vi.fn(() => fakeDataUrl);
  return {
    ctx,
    restore: () => {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      HTMLCanvasElement.prototype.toDataURL = origToDataURL;
    },
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete window.vibechem;
  useProject.setState({ project: null });
  useViewState.getState().reset();
});

describe("ElementActions", () => {
  it("copies TSV and shows Copied feedback for 1.5 s", () => {
    vi.useFakeTimers();
    let copied = "";
    document.execCommand = vi.fn(() => {
      const event = Object.assign(new Event("copy", { cancelable: true }), {
        clipboardData: {
          setData: (_type: string, data: string) => {
            copied = data;
          },
        },
      });
      document.dispatchEvent(event);
      return true;
    });

    render(<ElementActions getTsv={() => "a\tb\n1\t2"} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(copied).toBe("a\tb\n1\t2");
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(COPIED_MS);
    });
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
  });

  it("captures a 2× PNG with solid --surface background and copies via window.vibechem.writeClipboardImage", async () => {
    const { ctx, restore } = stubCanvas2d();
    const writeClipboardImage = vi.fn(() => Promise.resolve());
    window.vibechem = { writeClipboardImage } as unknown as NonNullable<Window["vibechem"]>;
    document.documentElement.style.setProperty("--surface", "#fefefe");

    function Host() {
      const ref = useRef<HTMLDivElement>(null);
      return (
        <div>
          <ElementActions targetRef={ref} title="My plot" />
          <div ref={ref}>
            <canvas width={200} height={100} />
          </div>
        </div>
      );
    }

    try {
      render(<Host />);
      fireEvent.click(screen.getByRole("button", { name: "Copy image" }));
      await waitFor(() => {
        expect(writeClipboardImage).toHaveBeenCalledWith(fakeDataUrl);
      });
      expect(ctx.scale).toHaveBeenCalledWith(2, 2);
      expect(ctx.fillStyle).toBe("#fefefe");
      expect(ctx.fillRect).toHaveBeenCalled();
      expect(ctx.drawImage).toHaveBeenCalled();
    } finally {
      document.documentElement.style.removeProperty("--surface");
      restore();
    }
  });

  it("falls back to navigator.clipboard.write when Electron IPC bridge is absent", async () => {
    const { restore } = stubCanvas2d();
    const write = vi.fn(() => Promise.resolve());
    class FakeClipboardItem {
      constructor(public readonly items: Record<string, Blob>) {}
    }
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    Object.defineProperty(navigator, "clipboard", {
      value: { write },
      configurable: true,
    });

    function Host() {
      const ref = useRef<HTMLDivElement>(null);
      return (
        <div>
          <ElementActions targetRef={ref} />
          <div ref={ref}>
            <canvas width={100} height={50} />
          </div>
        </div>
      );
    }

    try {
      render(<Host />);
      fireEvent.click(screen.getByRole("button", { name: "Copy image" }));
      await waitFor(() => {
        expect(write).toHaveBeenCalledOnce();
      });
    } finally {
      vi.unstubAllGlobals();
      restore();
    }
  });

  it("pops out with element focus metadata in the main window and docks back inside a pop-out window", async () => {
    const openPopout = vi.fn(() => Promise.resolve());
    window.vibechem = { openPopout } as unknown as NonNullable<Window["vibechem"]>;
    useProject.setState({ project: { project_id: "prj_1" } as never });

    render(
      <PopoutElementContext value={{ kind: "results", nodeId: "nd_1" }}>
        <ElementActions getTsv={() => "x"} elementKey="viewer:rk_1:table:0" title="Scores table" />
      </PopoutElementContext>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pop out" }));
    await waitFor(() => {
      expect(openPopout).toHaveBeenCalledWith("results", { projectId: "prj_1", nodeId: "nd_1" });
    });
    expect(useViewState.getState().views[popoutFocusKey("results")]).toEqual({
      elementKey: "viewer:rk_1:table:0",
      title: "Scores table",
    });

    cleanup();
    const closeSpy = vi.spyOn(window, "close").mockImplementation(() => undefined);
    const peer = new BroadcastChannel("vibechem.popout");
    const messages: unknown[] = [];
    peer.onmessage = ({ data }: MessageEvent<unknown>) => {
      messages.push(data);
    };
    const link: PopoutLink = connectPopout(
      { kind: "results", projectId: "prj_1", nodeId: "nd_1" },
      new QueryClient(),
      vi.fn(),
    );
    try {
      render(
        <PopoutElementContext value={{ kind: "results", nodeId: "nd_1" }}>
          <ElementActions getTsv={() => "x"} />
        </PopoutElementContext>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Dock back" }));
      await waitFor(() => {
        expect(messages).toContainEqual({ type: "dock-back", kind: "results", nodeId: "nd_1" });
      });
      expect(closeSpy).toHaveBeenCalled();
    } finally {
      link.close();
      peer.close();
    }
  });
});
