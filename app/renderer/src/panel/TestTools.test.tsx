// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/TestTools.test.tsx — the stack of Validation tests and the short labels of its tools.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TestTools } from "./TestTools";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) => {
      const text = options[options["count"] === 1 ? "defaultValue_one" : "defaultValue_other"];
      return String(text ?? options["defaultValue"] ?? key).replace(
        /\{\{(\w+)[^}]*\}\}/g,
        (_, name: string) => String(options[name]),
      );
    },
  }),
}));

afterEach(cleanup);

describe("TestTools", () => {
  it("offers Add outer and Add inner, and adds inner folds beside the outer test", () => {
    const tests = [{ id: "t1", type: "kfold", params: { k: 5 } }] as const;
    const onChange = vi.fn();
    render(
      <TestTools
        tests={tests}
        edited={tests[0]}
        chooses={false}
        onSelect={vi.fn()}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("button", { name: /Add outer/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove inner" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add inner" }));
    expect(onChange).toHaveBeenCalledOnce();
    const [next, shown] = onChange.mock.calls[0] as [{ inner?: unknown }[], string];
    expect(shown).toBe("t1");
    expect(next[0]?.inner).toMatchObject({ id: "t2", type: "kfold", params: { k: 5 } });
  });

  it("offers Remove inner and says to keep a test in a short title", () => {
    const outer = {
      id: "t1",
      type: "kfold",
      params: { k: 5 },
      inner: { id: "t2", type: "kfold", params: { k: 5 } },
    };
    const tests = [outer];
    const onChange = vi.fn();
    render(
      <TestTools
        tests={tests}
        edited={outer}
        chooses={false}
        onSelect={vi.fn()}
        onChange={onChange}
      />,
    );
    const removeInner = screen.getByRole("button", { name: "Remove inner" });
    fireEvent.click(removeInner);
    expect(onChange).toHaveBeenCalledWith([{ id: "t1", type: "kfold", params: { k: 5 } }], "t1");
    const remove = screen.getByRole<HTMLButtonElement>("button", { name: "Remove" });
    expect(remove.disabled).toBe(true);
    expect(remove.title).toBe("Keep at least one test.");
  });

  it("stacks the tests, the inner one under its outer, with their folds, and shows one on a click", () => {
    const outer = {
      id: "t1",
      type: "repeated_kfold",
      params: { k: 4, repeats: 3 },
      inner: { id: "t2", type: "kfold", params: { k: 1 } },
    };
    const tests = [
      outer,
      { id: "t3", type: "test_set", params: {} },
      { id: "t4", type: "loo", params: {} },
    ];
    const onSelect = vi.fn();
    const props = { tests, chooses: false, onSelect, onChange: vi.fn() };
    const { rerender } = render(<TestTools {...props} edited={outer} testShare={0.25} />);
    const chips = () => within(screen.getByRole("list", { name: "Tests" })).getAllByRole("button");
    expect(chips().map((c) => c.textContent)).toEqual([
      "repeated_kfold 12 folds",
      "kfold (inner) 1 fold",
      "test_set 25%",
      "loo ", // as many folds as the data have samples
    ]);
    expect(chips().map((c) => c.ariaPressed)).toEqual(["true", "false", "false", "false"]);
    fireEvent.click(chips()[1] as HTMLElement);
    expect(onSelect.mock.calls).toEqual([["t2"]]);
    rerender(<TestTools {...props} edited={outer.inner} testShare={null} />);
    expect(chips().map((c) => c.ariaPressed)).toEqual(["false", "true", "false", "false"]);
    expect(chips()[2]?.textContent).toBe("test_set "); // a column says how many
  });
});
