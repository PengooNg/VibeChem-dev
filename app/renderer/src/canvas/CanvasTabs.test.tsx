// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/CanvasTabs.test.tsx — the tab bar above the canvas (plan_phase7.md §2.3).
//
// jsdom has no layout, so `motion.div` is replaced by a plain div that shows where it is sent and
// with which transition.
import "@/i18n";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import { useTabs } from "@/state/tabs";
import { INSTANT_TRANSITION } from "@/ui/motion";

import { CanvasTabs } from "./CanvasTabs";

const spies = vi.hoisted(() => ({
  reduced: false,
  empty: new Set<string>(),
  activate: vi.fn(),
  close: vi.fn(),
  rename: vi.fn(),
  saveAsTemplate: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: spies.toast } }));

vi.mock("motion/react", () => ({
  useReducedMotion: () => spies.reduced,
  MotionGlobalConfig: {}, // settings/appSettings.ts sets it
  motion: {
    div: ({
      initial,
      animate,
      transition,
      ...rest
    }: ComponentProps<"div"> & {
      initial: boolean;
      animate: { x: string };
      transition: object;
    }) => (
      <div
        {...rest}
        data-initial={String(initial)}
        data-x={animate.x}
        data-transition={JSON.stringify(transition)}
      />
    ),
  },
}));

vi.mock("@/state/tabs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/state/tabs")>();
  return {
    ...actual,
    isTabEmpty: (id: string) => spies.empty.has(id),
    saveAsTemplate: spies.saveAsTemplate,
    activate: (id: string) => {
      spies.activate(id);
      actual.useTabs.setState({ active: id });
      return Promise.resolve();
    },
    close: (id: string) => {
      spies.close(id);
      actual.useTabs.setState((s) => ({
        all: s.all.filter((t) => t.pipeline_id !== id),
        open: s.open.filter((x) => x !== id),
        active: s.active === id ? (s.open.find((x) => x !== id) ?? null) : s.active,
      }));
      return Promise.resolve();
    },
    rename: (id: string, name: string) => {
      spies.rename(id, name);
      return Promise.resolve();
    },
  };
});

/** Width the bar reports; `resize` changes it. */
let barWidth = 1000;
let resize: (width: number) => void = () => undefined;
class FakeResizeObserver {
  constructor(private readonly report: (entries: { contentRect: { width: number } }[]) => void) {}
  observe(element: Element) {
    if (element.querySelector('[role="tablist"]') === null) return; // Radix measures too
    resize = (width) => {
      this.report([{ contentRect: { width } }]);
    };
    resize(barWidth);
  }
  unobserve() {}
  disconnect() {}
}

function show(count: number, active = "ppl_1") {
  const all = Array.from({ length: count }, (_, i) => ({
    pipeline_id: `ppl_${String(i + 1)}`,
    name: `Tab ${String(i + 1)}`,
  }));
  useProject.setState({ project: { project_id: "prj_1", name: "p" } as never });
  useTabs.setState({ all, open: all.map((t) => t.pipeline_id), active });
  return render(<CanvasTabs />);
}

const tab = (name: string) => screen.getByRole("tab", { name });
const names = () => screen.getAllByRole("tab").map((x) => x.textContent);
const shell = (name: string) => tab(name).closest<HTMLElement>('[data-testid="canvas-tab"]');
const notch = () => screen.getByTestId("tab-notch").parentElement;
const instant = (element: HTMLElement | null) =>
  element?.dataset["transition"] === JSON.stringify(INSTANT_TRANSITION);
const middleClick = (element: Element) =>
  fireEvent(element, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
const MESSAGE = "The pipeline goes to the recycle bin. Its unsaved results are lost.";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  barWidth = 1000;
});

/** A closed dialog gives the focus back a tick later, which would close a menu opened in it. */
const settle = () => act(() => new Promise<void>((done) => setTimeout(done)));

afterEach(async () => {
  cleanup();
  await settle();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  spies.reduced = false;
  spies.empty.clear();
  useTabs.setState(useTabs.getInitialState());
  useProject.setState({ project: null });
});

describe("notch", () => {
  it("opens the cool strip of the L-frame into the canvas, with a line round it", () => {
    show(2);
    expect(screen.getByRole("tablist").closest(".bg-chrome-bg")).not.toBeNull();
    const [fill, line] = screen.getByTestId("tab-notch").querySelectorAll("path");
    expect(fill?.classList).toContain("fill-background");
    expect(line?.classList).toContain("stroke-(--chrome-divider)");
  });

  it("sits under the active tab and glides when another is clicked", () => {
    show(3);
    expect(notch()?.dataset["x"]).toBe("0%");
    expect(notch()?.style.width).toBe("176px");
    fireEvent.pointerDown(tab("Tab 3"), { button: 0, clientX: 0 });
    fireEvent.pointerUp(tab("Tab 3"), { clientX: 0 });
    fireEvent.click(tab("Tab 3"), { detail: 1 });
    expect(spies.activate).toHaveBeenCalledWith("ppl_3");
    expect(tab("Tab 3").getAttribute("aria-selected")).toBe("true");
    expect(notch()?.dataset["x"]).toBe("200%");
    expect(instant(notch())).toBe(false);
  });

  it("does not animate a switch made with the keyboard", () => {
    show(3);
    fireEvent.keyDown(document.body, { key: "Tab", ctrlKey: true });
    act(() => {
      useTabs.setState({ active: "ppl_2" });
    });
    expect(notch()?.dataset["x"]).toBe("100%");
    expect(instant(notch())).toBe(true);
  });

  it("does not animate under reduced motion", () => {
    spies.reduced = true;
    show(2);
    expect(instant(notch())).toBe(true);
    expect(instant(shell("Tab 2"))).toBe(true);
  });
});

describe("width and overflow (U03)", () => {
  it("shrinks tabs from 176 px as the bar fills", () => {
    show(6);
    expect(shell("Tab 1")?.style.width).toBe("154px"); // (1000 - 72) / 6
    act(() => {
      resize(1400);
    });
    expect(shell("Tab 1")?.style.width).toBe("176px");
  });

  it("keeps 12 tabs readable at 800 px and lists the rest in a menu", async () => {
    barWidth = 800;
    show(12);
    const shown = screen.getAllByTestId("canvas-tab");
    expect(shown).toHaveLength(7);
    for (const element of shown) expect(parseInt(element.style.width)).toBeGreaterThanOrEqual(96);
    // Tabs, overflow button and the new-pipeline pair all fit the bar.
    expect(shown.length * parseInt(shown[0]?.style.width ?? "") + 56 + 72).toBeLessThanOrEqual(800);

    const more = screen.getByRole("button", { name: "More pipelines: 5" });
    expect(more.textContent).toBe("+5");
    fireEvent.pointerDown(more, { button: 0 });
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem", { name: /^Tab/ })
        .map((x) => x.textContent),
    ).toEqual(
      ["Tab 8", "Tab 9", "Tab 10", "Tab 11", "Tab 12"], // prettier-ignore
    );
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Tab 11" }));
    expect(spies.activate).toHaveBeenCalledWith("ppl_11");
    expect(tab("Tab 11").getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByTestId("canvas-tab")).toHaveLength(7);
    expect(notch()?.dataset["x"]).toBe("600%");
  });

  it("renames and closes a tab from the menu of those that do not fit", async () => {
    barWidth = 800;
    show(12);
    const openMenu = async () => {
      const more = screen.getByRole("button", { name: /^More pipelines/ });
      fireEvent.pointerDown(more, { button: 0 });
      return within(await screen.findByRole("menu"));
    };
    fireEvent.click((await openMenu()).getByRole("menuitem", { name: "Close Tab 12" }));
    expect(await screen.findByText(MESSAGE)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await settle();
    expect(spies.activate).not.toHaveBeenCalled();
    fireEvent.click((await openMenu()).getByRole("menuitem", { name: "Rename Tab 11" }));
    const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "Rename" });
    expect(input.value).toBe("Tab 11");
    expect(spies.activate).toHaveBeenCalledWith("ppl_11");
  });

  it("cuts the tab, not the buttons after it, in a bar too narrow for one tab", () => {
    const widthOf = () => {
      const width = parseFloat(shell("Tab 1")?.style.width ?? "");
      cleanup();
      return width;
    };
    barWidth = 200; // 72 px for + and ▾, 56 px for the list of the others
    show(3);
    expect(widthOf()).toBe(72);
    show(1); // no others: no list
    expect(widthOf()).toBe(128);
    barWidth = 100;
    show(3);
    expect(widthOf()).toBe(48);
  });

  it("cuts the text of a numbered name, never its number (R149 (h))", () => {
    show(3);
    const text = within(tab("Tab 2")).getByText("Tab");
    expect(text.className).toContain("truncate");
    expect(text.style.maxWidth).toBe("calc(100% - 1.5ch)"); // a digit, and a space of half its width
    expect(text.nextSibling?.textContent).toBe(" 2");
  });

  it("has no overflow menu while every tab fits, and gives the full name on hover", () => {
    show(3);
    expect(screen.queryByRole("button", { name: /More pipelines/ })).toBeNull();
    expect(tab("Tab 2").title).toBe("Tab 2");
  });

  it("uses a translucent hover for inactive tabs and their close buttons", () => {
    show(3);
    for (const control of [tab("Tab 2"), screen.getByRole("button", { name: "Close Tab 2" })]) {
      expect(control.classList).toContain("hover:bg-hover");
      expect(control.classList).not.toContain("hover:bg-surface-2");
    }
  });
});

describe("reorder", () => {
  const press = (name: string) => fireEvent.pointerDown(tab(name), { button: 0, clientX: 100 });
  const move = (clientX: number) => fireEvent.pointerMove(window, { clientX });
  const release = (clientX: number) => fireEvent.pointerUp(window, { clientX });

  it("follows the pointer, moves the others aside and keeps the order on release", () => {
    show(3);
    press("Tab 1");
    move(100 + 176);
    expect(shell("Tab 1")?.dataset["x"]).toBe("100%");
    expect(instant(shell("Tab 1"))).toBe(true);
    expect(notch()?.dataset["x"]).toBe("100%"); // the active tab takes its notch along
    expect(shell("Tab 2")?.dataset["x"]).toBe("0%");
    expect(instant(shell("Tab 2"))).toBe(false);
    expect(useTabs.getState().open).toEqual(["ppl_1", "ppl_2", "ppl_3"]);
    release(100 + 176);
    fireEvent.click(tab("Tab 1"), { detail: 1 });
    expect(useTabs.getState().open).toEqual(["ppl_2", "ppl_1", "ppl_3"]);
    expect(names()).toEqual(["Tab 2", "Tab 1", "Tab 3"]);
    expect(spies.activate).not.toHaveBeenCalled(); // the click that ends a drag
  });

  it("takes less than 5 px as a click", () => {
    show(3);
    press("Tab 2");
    move(104);
    expect(shell("Tab 2")?.dataset["x"]).toBe("100%");
    release(104);
    fireEvent.click(tab("Tab 2"), { detail: 1 });
    expect(spies.activate).toHaveBeenCalledWith("ppl_2");
    expect(useTabs.getState().open).toEqual(["ppl_1", "ppl_2", "ppl_3"]);
  });

  it("puts the tab back when the drag is cancelled", () => {
    show(3);
    press("Tab 1");
    move(400);
    fireEvent.pointerCancel(window);
    move(500);
    expect(shell("Tab 1")?.dataset["x"]).toBe("0%");
    expect(useTabs.getState().open).toEqual(["ppl_1", "ppl_2", "ppl_3"]);
  });

  it("stacks tabs so a dragged tab is never transparent over its neighbours", () => {
    show(3);
    const closeWrapper = (name: string) =>
      screen.getByRole("button", { name: `Close ${name}` }).parentElement;
    expect(notch()?.classList).toContain("z-[2]");
    expect(shell("Tab 1")?.classList).toContain("z-[3]");
    expect(shell("Tab 2")?.classList).toContain("z-[1]");
    expect(closeWrapper("Tab 1")?.classList).toContain("z-[4]");
    expect(closeWrapper("Tab 2")?.classList).toContain("z-[2]");

    press("Tab 2");
    move(276);
    expect([...(shell("Tab 2")?.classList ?? [])]).toEqual(
      expect.arrayContaining([
        "z-[4]",
        "bg-surface",
        "rounded-md",
        "border",
        "border-border",
        "shadow-float",
      ]),
    );
    expect(closeWrapper("Tab 2")?.classList).toContain("z-[7]");
    expect(notch()?.classList).toContain("z-[2]");
    expect(shell("Tab 1")?.classList).toContain("z-[3]");
    expect(shell("Tab 3")?.classList).toContain("z-[1]");
    release(276);

    press("Tab 1");
    move(276);
    expect(notch()?.classList).toContain("z-[5]");
    expect(shell("Tab 1")?.classList).toContain("z-[6]");
    expect(closeWrapper("Tab 1")?.classList).toContain("z-[7]");
    expect(shell("Tab 2")?.classList).toContain("z-[1]");
    expect(shell("Tab 3")?.classList).toContain("z-[1]");
    release(276);
  });

  it("moves the focused tab with Alt+arrow and stops at the ends", () => {
    show(3);
    tab("Tab 2").focus();
    fireEvent.keyDown(tab("Tab 2"), { key: "ArrowRight", altKey: true });
    expect(useTabs.getState().open).toEqual(["ppl_1", "ppl_3", "ppl_2"]);
    expect(document.activeElement).toBe(tab("Tab 2"));
    fireEvent.keyDown(tab("Tab 2"), { key: "ArrowRight", altKey: true });
    expect(useTabs.getState().open).toEqual(["ppl_1", "ppl_3", "ppl_2"]);
    fireEvent.keyDown(tab("Tab 2"), { key: "ArrowLeft", altKey: true });
    expect(useTabs.getState().open).toEqual(["ppl_1", "ppl_2", "ppl_3"]);
    fireEvent.keyDown(tab("Tab 2"), { key: "ArrowLeft" });
    expect(useTabs.getState().open).toEqual(["ppl_1", "ppl_2", "ppl_3"]);
  });
});

describe("keyboard", () => {
  it("has one tab stop, which the arrows, Home and End move without showing a pipeline", () => {
    show(3);
    const stops = () =>
      screen.getAllByRole("tab").flatMap((x) => (x.tabIndex === 0 ? [x.textContent] : []));
    expect(stops()).toEqual(["Tab 1"]);
    act(() => {
      tab("Tab 1").focus();
    });
    const press = (key: string) => {
      fireEvent.keyDown(document.activeElement as Element, { key });
      return document.activeElement?.textContent;
    };
    expect(press("ArrowRight")).toBe("Tab 2");
    expect(stops()).toEqual(["Tab 2"]);
    expect(press("End")).toBe("Tab 3");
    expect(press("ArrowRight")).toBe("Tab 1"); // round the ends
    expect(press("ArrowLeft")).toBe("Tab 3");
    expect(press("Home")).toBe("Tab 1");
    expect(press("End")).toBe("Tab 3");
    expect(spies.activate).not.toHaveBeenCalled();
    act(() => {
      tab("Tab 3").blur();
    });
    expect(stops()).toEqual(["Tab 1"]); // the active one again
  });

  it("keeps the arrows from the canvas", () => {
    const canvas = vi.fn();
    window.addEventListener("keydown", canvas);
    show(2);
    fireEvent.keyDown(tab("Tab 1"), { key: "ArrowRight" });
    fireEvent.keyDown(tab("Tab 1"), { key: "F2" });
    window.removeEventListener("keydown", canvas);
    expect(canvas).not.toHaveBeenCalled();
  });

  it("renames with F2 and gives the tab its focus back", () => {
    show(2);
    act(() => {
      tab("Tab 2").focus();
    });
    fireEvent.keyDown(tab("Tab 2"), { key: "F2" });
    const input = screen.getByRole("textbox", { name: "Rename" });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "Honey" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(spies.rename).toHaveBeenCalledWith("ppl_2", "Honey");
    expect(document.activeElement).toBe(tab("Tab 2"));
  });
});

describe("close", () => {
  it("warns that closing stops a calculation, also of a tab without blocks", () => {
    show(2);
    spies.empty.add("ppl_2");
    const jobs = { run_1: { runId: "run_1", pipelineId: "ppl_2", status: "running" } };
    act(() => {
      useRun.setState({ jobs: jobs as never });
    });
    fireEvent.click(screen.getByRole("button", { name: "Close Tab 2" }));
    expect(screen.getByRole("dialog").textContent).toContain("Closing stops it.");
    expect(spies.close).not.toHaveBeenCalled();
    act(() => {
      useRun.setState({ jobs: {} });
    });
  });

  it("closes an empty tab at once and hands a lost focus to the active tab", async () => {
    show(3);
    spies.empty.add("ppl_2");
    const button = screen.getByRole("button", { name: "Close Tab 2" });
    button.focus();
    fireEvent.click(button);
    expect(spies.close).toHaveBeenCalledWith("ppl_2");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(tab("Tab 1"));
    });
  });

  it("asks before closing a tab with blocks; Cancel and Esc keep it", async () => {
    show(3);
    fireEvent.click(screen.getByRole("button", { name: "Close Tab 2" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(MESSAGE)).toBeTruthy();
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(tab("Tab 2"));
    });

    fireEvent.click(screen.getByRole("button", { name: "Close Tab 2" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(spies.close).not.toHaveBeenCalled();
  });

  it("closes after the confirmation", async () => {
    show(3, "ppl_2");
    fireEvent.click(screen.getByRole("button", { name: "Close Tab 2" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Close pipeline" }),
    );
    expect(spies.close).toHaveBeenCalledWith("ppl_2");
    expect(names()).toEqual(["Tab 1", "Tab 3"]);
    await waitFor(() => {
      expect(document.activeElement).toBe(tab("Tab 1"));
    });
  });

  it("closes on a middle click the same way as ×", () => {
    show(3);
    spies.empty.add("ppl_3");
    middleClick(tab("Tab 3"));
    expect(spies.close).toHaveBeenCalledWith("ppl_3");
    middleClick(tab("Tab 2"));
    expect(screen.getByText(MESSAGE)).toBeTruthy();
    expect(spies.close).toHaveBeenCalledTimes(1);
  });

  it("closes from the tab's own menu", async () => {
    show(3);
    fireEvent.contextMenu(tab("Tab 2"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Close pipeline" }));
    expect(await screen.findByText(MESSAGE)).toBeTruthy();
  });

  it("never closes the last tab", () => {
    show(1);
    spies.empty.add("ppl_1");
    expect(screen.queryByRole("button", { name: /^Close/ })).toBeNull();
    middleClick(tab("Tab 1"));
    expect(spies.close).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("save as template", () => {
  const save = async () => {
    show(1);
    fireEvent.contextMenu(tab("Tab 1"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Save as template" }));
    await act(() => Promise.resolve());
  };

  it("says so when it is saved, and only then", async () => {
    spies.saveAsTemplate.mockResolvedValue(false);
    await save();
    expect(spies.saveAsTemplate).toHaveBeenCalledWith("ppl_1");
    expect(spies.toast).not.toHaveBeenCalled();
    cleanup();
    spies.saveAsTemplate.mockResolvedValue(true);
    await save();
    expect(spies.toast).toHaveBeenCalledExactlyOnceWith("“Tab 1” is saved as a template.");
  });
});

describe("rename", () => {
  it("renames on double click: Enter commits, Esc and an open composition do not", () => {
    show(2);
    fireEvent.doubleClick(tab("Tab 1"));
    const input = screen.getByRole("textbox", { name: "Rename" });
    fireEvent.change(input, { target: { value: "新" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(spies.rename).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(spies.rename).toHaveBeenLastCalledWith("ppl_1", "新");

    fireEvent.doubleClick(tab("Tab 1"));
    const again = screen.getByRole("textbox", { name: "Rename" });
    fireEvent.change(again, { target: { value: "other" } });
    fireEvent.keyDown(again, { key: "Escape" });
    expect(spies.rename).toHaveBeenLastCalledWith("ppl_1", "Tab 1");
  });
});

it("puts the templates button right after +", () => {
  show(1);
  const plus = screen.getByRole("button", { name: "New pipeline" });
  expect(plus.nextElementSibling).toBe(screen.getByRole("button", { name: "New from template" }));
});
