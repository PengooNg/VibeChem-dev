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
    const scheme = screen.getByLabelText("Kind of folds");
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

  it("changes the share once, when the slider is let go", () => {
    const onTestSetChange = vi.fn();
    render(<TestSetSettings choice={TEST_SET} columns={[]} onChange={onTestSetChange} />);
    const slider = screen.getByRole("slider", { name: "Share of samples for the test" });
    fireEvent.change(slider, { target: { value: "30" } });
    fireEvent.change(slider, { target: { value: "35" } });
    expect(screen.getByRole("status").textContent).toBe("35\u2009%");
    expect(onTestSetChange).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider);
    fireEvent.blur(slider);
    expect(onTestSetChange.mock.calls).toEqual([[{ ...TEST_SET, share: 0.35 }]]);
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
