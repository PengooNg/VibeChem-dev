// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/TestChoice.test.tsx — how the samples of a validation are divided.
import "@/i18n";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FoldSettings, TestSetSettings } from "./TestChoice";

afterEach(cleanup);

describe("settings", () => {
  const TEST_SET = { method: "random", share: 0.25, column: "" } as const;
  const FOLDS = { scheme: "kfold", column: "" } as const;
  const values = (select: HTMLElement) =>
    within(select)
      .getAllByRole<HTMLOptionElement>("option")
      .map((o) => o.value);

  it("offers every way to draw a test set and every fold scheme", () => {
    const [onTestSetChange, onFoldsChange] = [vi.fn(), vi.fn()];
    render(<TestSetSettings choice={TEST_SET} columns={[]} onChange={onTestSetChange} />);
    render(<FoldSettings choice={FOLDS} columns={[]} onChange={onFoldsChange} />);
    const method = screen.getByLabelText("Test set");
    expect(values(method)).toEqual([
      "random",
      "by_group",
      "from_column",
      "kennard_stone",
      "spxy",
      "duplex",
    ]);
    fireEvent.change(method, { target: { value: "spxy" } });
    expect(onTestSetChange).toHaveBeenCalledWith({ ...TEST_SET, method: "spxy" });
    const scheme = screen.getByLabelText("CV scheme");
    expect(values(scheme)).toEqual([
      "kfold",
      "venetian",
      "contiguous",
      "loo",
      "repeated_kfold",
      "group_kfold",
      "monte_carlo",
      "from_column",
    ]);
    // Names, not keys that were not found.
    expect(scheme.textContent).not.toContain("blocks.");
    expect(method.textContent).not.toContain("blocks.");
    fireEvent.change(scheme, { target: { value: "loo" } });
    expect(onFoldsChange).toHaveBeenCalledWith({ ...FOLDS, scheme: "loo" });
  });

  const shareLabel = /Share of samples for the test|Test share/;
  const share = () => screen.getByRole<HTMLInputElement>("textbox", { name: shareLabel });
  const readout = () => screen.getByRole<HTMLButtonElement>("button", { name: "25%" });
  const openShare = () => {
    fireEvent.click(readout());
    return share();
  };

  it("takes an exact share that is typed, snaps it to a whole percent, and marks one that is none", () => {
    const onChange = vi.fn();
    render(<TestSetSettings choice={TEST_SET} columns={[]} onChange={onChange} />);
    expect(screen.getByRole("button", { name: "25%" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    let field = openShare();
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "33" } });
    fireEvent.blur(field);
    expect(onChange.mock.calls).toEqual([[{ ...TEST_SET, share: 0.33 }]]);
    expect(screen.queryByRole("textbox")).toBeNull();
    field = openShare();
    fireEvent.change(field, { target: { value: "33.6" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith({ ...TEST_SET, share: 0.34 });
    field = openShare();
    fireEvent.change(field, { target: { value: "120" } });
    fireEvent.blur(field);
    expect(share().value).toBe("120");
    expect(screen.getByRole("alert").textContent).toContain("too high");
    fireEvent.change(share(), { target: { value: "0" } });
    fireEvent.blur(share());
    expect(share().value).toBe("0");
    expect(screen.getByRole("alert").textContent).toContain("too low");
    expect(onChange).toHaveBeenCalledTimes(2);
    fireEvent.change(share(), { target: { value: "7" } });
    fireEvent.blur(share());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onChange).toHaveBeenLastCalledWith({ ...TEST_SET, share: 0.07 });
    field = openShare();
    fireEvent.change(field, { target: { value: "40" } });
    expect(fireEvent.keyDown(field, { key: "Escape" })).toBe(false);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(readout());
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it("closes cleanly when untouched or invalid text is blurred, bouncing back to previous share", () => {
    const onChange = vi.fn();
    render(<TestSetSettings choice={TEST_SET} columns={[]} onChange={onChange} />);
    // Untouched Enter closes cleanly and returns focus to readout.
    let field = openShare();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(readout());
    expect(onChange).not.toHaveBeenCalled();

    // Untouched blur closes cleanly.
    field = openShare();
    fireEvent.blur(field);
    expect(screen.queryByRole("textbox")).toBeNull();

    // Invalid text bounces back on blur without getting stuck open.
    field = openShare();
    fireEvent.change(field, { target: { value: "5e" } });
    fireEvent.blur(field);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(readout().textContent).toBe("25%");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("changes the share once, when the slider is let go", () => {
    const onTestSetChange = vi.fn();
    render(<TestSetSettings choice={TEST_SET} columns={[]} onChange={onTestSetChange} />);
    const slider = screen.getByRole<HTMLInputElement>("slider", { name: shareLabel });
    expect([slider.min, slider.max, slider.step]).toEqual(["5", "80", "1"]);
    fireEvent.change(slider, { target: { value: "30" } });
    fireEvent.change(slider, { target: { value: "35" } });
    expect(screen.getByRole("button", { name: "35%" })).toBeTruthy();
    expect(onTestSetChange).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider);
    fireEvent.blur(slider);
    expect(onTestSetChange.mock.calls).toEqual([[{ ...TEST_SET, share: 0.35 }]]);
  });

  it("steps the share with minus and plus by one percent, stopping at the slider ends", () => {
    const onChange = vi.fn();
    render(<TestSetSettings choice={TEST_SET} columns={[]} onChange={onChange} />);
    const decrease = () =>
      screen.getByRole<HTMLButtonElement>("button", { name: "Decrease Test share" });
    const increase = () =>
      screen.getByRole<HTMLButtonElement>("button", { name: "Increase Test share" });
    const ended = () => [decrease(), increase()].map((b) => b.getAttribute("aria-disabled"));
    expect(ended()).toEqual(["false", "false"]);
    fireEvent.click(increase());
    expect(onChange).toHaveBeenLastCalledWith({ ...TEST_SET, share: 0.26 });
    fireEvent.click(decrease());
    expect(onChange).toHaveBeenLastCalledWith({ ...TEST_SET, share: 0.24 });
    cleanup();
    render(
      <TestSetSettings choice={{ ...TEST_SET, share: 0.05 }} columns={[]} onChange={onChange} />,
    );
    expect(ended()).toEqual(["true", "false"]);
    cleanup();
    render(
      <TestSetSettings choice={{ ...TEST_SET, share: 0.8 }} columns={[]} onChange={onChange} />,
    );
    expect(ended()).toEqual(["false", "true"]);
    onChange.mockClear();
    fireEvent.click(increase());
    expect(onChange).not.toHaveBeenCalled();
  });

  it("asks which column names the groups, beside the share", () => {
    const onChange = vi.fn();
    const byGroup = { ...TEST_SET, method: "by_group" } as const;
    render(<TestSetSettings choice={byGroup} columns={["Farm"]} onChange={onChange} />);
    const column = screen.getByLabelText<HTMLSelectElement>("Group column");
    expect([column.value, column.selectedOptions[0]?.textContent]).toEqual(["", "Replicate"]);
    expect(screen.getByRole("slider")).toBeDefined();
    fireEvent.change(column, { target: { value: "Farm" } });
    expect(onChange).toHaveBeenCalledWith({ ...byGroup, group_column: "Farm" });
    cleanup();
    render(<TestSetSettings choice={TEST_SET} columns={["Farm"]} onChange={onChange} />);
    expect(screen.queryByLabelText("Group column")).toBeNull();
  });

  it("asks for the column instead of a share, and keeps one the data lost", () => {
    const onTestSetChange = vi.fn();
    const testSet = { method: "from_column", share: 0.25, column: "gone" } as const;
    render(
      <TestSetSettings choice={testSet} columns={["set", "batch"]} onChange={onTestSetChange} />,
    );
    expect(screen.queryByRole("slider")).toBeNull();
    const column = screen.getByLabelText<HTMLSelectElement>("Column");
    expect(column.value).toBe("gone");
    fireEvent.change(column, { target: { value: "set" } });
    expect(onTestSetChange).toHaveBeenCalledWith({ ...testSet, column: "set" });
  });
});
