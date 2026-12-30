// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/HintPopup.test.tsx — the popup: one sentence, 8 s, paused by the pointer
// or focus; a plain bar under reduced motion (plan_phase7.md §3.4).
import "@/i18n";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAppPrefs } from "@/settings/appSettings";

import { HintPopup } from "./HintPopup";
import { bindHints, showHint, useHints } from "./hintsState";

const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("motion/react", () => ({
  useReducedMotion: () => motion.reduced,
  MotionGlobalConfig: {}, // settings/appSettings.ts sets it
}));

const TEXT = "To connect two blocks, drag from the dot of one to the other.";

let anchor: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers();
  motion.reduced = false;
  localStorage.clear();
  bindHints(null);
  anchor = document.body.appendChild(document.createElement("button"));
  render(<HintPopup />);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useAppPrefs.setState({ motion: "system" });
  document.body.replaceChildren();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const open = () => act(() => void showHint("drag_from_port", anchor));
const popup = () => screen.getByRole("group", { name: "Hint" });
const ignored = () => useHints.getState().ignoredCount["drag_from_port"] ?? 0;

describe("HintPopup", () => {
  it("shows the sentence and goes after 8 s, counted as ignored", () => {
    expect(screen.queryAllByText(TEXT)).toHaveLength(0);
    open();
    // What is announced is the sentence alone, without the button.
    expect(screen.getByRole("status").textContent).toBe(TEXT);
    expect(within(screen.getByRole("status")).queryByRole("button")).toBeNull();
    expect(popup().textContent).toBe(TEXT);
    wait(7999);
    expect(screen.queryAllByText(TEXT)).not.toHaveLength(0);
    wait(1);
    expect(screen.queryAllByText(TEXT)).toHaveLength(0);
    expect(ignored()).toBe(1);
  });

  it("stops its countdown under the pointer and goes on from there", () => {
    open();
    wait(5000);
    fireEvent.pointerEnter(popup());
    expect(document.querySelector<SVGElement>(".hint-outline")?.style.animationPlayState).toBe(
      "paused",
    );
    wait(60_000);
    expect(ignored()).toBe(0);
    fireEvent.pointerLeave(popup());
    wait(2999);
    expect(ignored()).toBe(0);
    wait(1);
    expect(ignored()).toBe(1);
  });

  it("stops its countdown while it has the focus", () => {
    open();
    const dismiss = screen.getByRole("button", { name: "Close hint" });
    fireEvent.focus(dismiss);
    wait(60_000);
    expect(ignored()).toBe(0);
    fireEvent.blur(dismiss, { relatedTarget: anchor });
    wait(8000);
    expect(ignored()).toBe(1);
  });

  it("is hidden and waits while the user drags or types", () => {
    open();
    wait(1000);
    act(() => useHints.setState({ typing: true }));
    expect(screen.queryByRole("group", { name: "Hint" })).toBeNull(); // visibility: hidden
    wait(60_000);
    expect(ignored()).toBe(0);
    act(() => useHints.setState({ typing: false }));
    wait(7000);
    expect(ignored()).toBe(1);
  });

  it("moves off a control that opens under it, but not while it is read, and never takes the focus", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(288);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(56);
    const box = (left: number, top: number, width: number, height: number) => () =>
      new DOMRect(left, top, width, height);
    anchor.getBoundingClientRect = box(300, 300, 32, 32);
    anchor.focus();
    open();
    expect(popup().style).toMatchObject({ left: "300px", top: "340px" });
    fireEvent.pointerEnter(popup());
    const added = document.body.appendChild(document.createElement("button"));
    added.getBoundingClientRect = box(300, 340, 288, 56);
    wait(1000);
    expect(popup().style.top).toBe("340px");
    fireEvent.pointerLeave(popup());
    wait(1000);
    expect(popup().style.top).not.toBe("340px");
    expect(document.activeElement).toBe(anchor);
    vi.restoreAllMocks();
  });

  it("becomes narrower when only a narrow place is free", () => {
    const narrow = (e: HTMLElement) => e.style.maxWidth.includes("12rem");
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return narrow(this) ? 192 : 288;
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(90);
    anchor.getBoundingClientRect = () => new DOMRect(0, 0, window.innerWidth - 220, 768);
    open();
    expect(narrow(popup())).toBe(true);
    expect(Number.parseFloat(popup().style.left)).toBeGreaterThanOrEqual(window.innerWidth - 212);
    vi.restoreAllMocks();
  });

  it("waits, without counting down, while every place covers a control", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(288);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(56);
    const cover = document.body.appendChild(document.createElement("button"));
    cover.getBoundingClientRect = () => new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    open();
    expect(screen.queryByRole("group", { name: "Hint" })).toBeNull(); // visibility: hidden
    wait(60_000);
    expect(ignored()).toBe(0);
    cover.remove();
    wait(250);
    expect(popup()).toBeTruthy();
    wait(8000);
    expect(ignored()).toBe(1);
    vi.restoreAllMocks();
  });

  it("goes when its anchor leaves the page while it waits for room", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(288);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(56);
    const cover = document.body.appendChild(document.createElement("button"));
    cover.getBoundingClientRect = () => new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    open();
    wait(1000);
    expect(useHints.getState().activeHint).toBe("drag_from_port");
    anchor.remove();
    wait(250);
    expect(useHints.getState().activeHint).toBeNull(); // the next hint can come
    expect(ignored()).toBe(0);
    vi.restoreAllMocks();
  });

  it("looks for room less often when a look takes long", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(288);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(56);
    const cover = document.body.appendChild(document.createElement("button"));
    cover.getBoundingClientRect = () => new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    // Many blocks: each of the two searches of a look takes 20 ms.
    let spent = 0;
    vi.spyOn(performance, "now").mockImplementation(() => Date.now() + spent);
    const all = document.querySelectorAll.bind(document);
    const search = vi.spyOn(document, "querySelectorAll").mockImplementation((selector: string) => {
      spent += 20;
      return all(selector);
    });
    open();
    wait(60_000);
    expect(search.mock.calls.length * 20).toBeLessThan(0.03 * 60_000);
    cover.remove();
    wait(2000);
    expect(popup()).toBeTruthy(); // it still comes
    vi.restoreAllMocks();
  });

  it("goes on a press anywhere else, without counting it, and stays on a press on itself", () => {
    open();
    fireEvent.pointerDown(popup());
    expect(useHints.getState().activeHint).toBe("drag_from_port");
    fireEvent.pointerDown(document.body);
    expect(useHints.getState().activeHint).toBeNull();
    expect(ignored()).toBe(0);
    open(); // not again before the next start
    expect(useHints.getState().activeHint).toBeNull();
  });

  it("goes on Esc, which counts as a dismiss and still does its other work", () => {
    open();
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true); // not prevented
    expect(useHints.getState().activeHint).toBeNull();
    expect(ignored()).toBe(1);
  });

  it("is not taken away while it is hidden", () => {
    open();
    act(() => useHints.setState({ dragging: true }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useHints.getState().activeHint).toBe("drag_from_port");
  });

  it("counts a dismiss as ignored", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Close hint" }));
    expect(screen.queryByText(TEXT)).toBeNull();
    expect(ignored()).toBe(1);
    wait(8000);
    expect(ignored()).toBe(1);
  });

  it("does not count a hint whose anchor left the page", () => {
    open();
    anchor.remove();
    wait(8000);
    expect(screen.queryByText(TEXT)).toBeNull();
    expect(ignored()).toBe(0);
  });

  it("draws the countdown as an outline", () => {
    open();
    expect(document.querySelector("svg rect.hint-outline")).not.toBeNull();
    expect(document.querySelector(".hint-bar")).toBeNull();
  });

  it("draws a plain static bar instead under reduced motion", () => {
    motion.reduced = true;
    open();
    expect(document.querySelector("svg rect.hint-outline")).toBeNull();
    const bar = document.querySelector<HTMLElement>(".hint-bar");
    expect(bar).not.toBeNull();
    expect(bar?.style.animation).toBe("");
  });

  it("uses the plain bar when the app's Motion setting is reduced", () => {
    useAppPrefs.setState({ motion: "reduced" });
    expect(document.documentElement.dataset.motion).toBe("reduced");
    open();
    expect(document.querySelector("svg rect.hint-outline")).toBeNull();
    expect(document.querySelector(".hint-bar")).not.toBeNull();
  });

  it("guards the bar animation in CSS for both OS and app reduced motion", () => {
    const css = readFileSync(resolve(import.meta.dirname, "hints.css"), "utf8");
    const media = css.indexOf("@media (prefers-reduced-motion: no-preference)");
    expect(media).toBeGreaterThan(0);
    expect(css.indexOf("animation: hint-bar-countdown")).toBeGreaterThan(media);
    expect(css).toMatch(/:root:not\(\[data-motion="reduced"\]\) \.hint-bar/);
    expect(css).toMatch(/:root:not\(\[data-motion="reduced"\]\) \.hint-outline/);
  });
});
