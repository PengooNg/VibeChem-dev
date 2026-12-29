// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/TestTools.test.tsx — the short labels of the Validation test tools.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TestTools } from "./TestTools";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
  }),
}));

afterEach(cleanup);

describe("TestTools", () => {
  it("offers Add outer and Add inner, and adds inner folds beside the outer test", () => {
    const tests = [{ id: "t1", type: "kfold", params: { k: 5 } }] as const;
    const onChange = vi.fn();
    render(<TestTools tests={tests} edited={tests[0]} chooses={false} onChange={onChange} />);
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
    render(<TestTools tests={tests} edited={outer} chooses={false} onChange={onChange} />);
    const removeInner = screen.getByRole("button", { name: "Remove inner" });
    fireEvent.click(removeInner);
    expect(onChange).toHaveBeenCalledWith([{ id: "t1", type: "kfold", params: { k: 5 } }], "t1");
    const remove = screen.getByRole<HTMLButtonElement>("button", { name: "Remove" });
    expect(remove.disabled).toBe(true);
    expect(remove.title).toBe("Keep at least one test.");
  });
});
