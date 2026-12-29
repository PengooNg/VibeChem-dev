// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/CrashGuard.test.tsx — a fault stays in its part of the window.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { CrashGuard } from "./CrashGuard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Part({ broken }: { broken: boolean }) {
  if (broken) throw new Error("no metrics");
  return <p>chart</p>;
}

it("shows a message for the part that failed, keeps the rest, and tries again for another block", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const page = (id: string, broken: boolean) => (
    <>
      <p>canvas</p>
      <CrashGuard message="This part cannot be shown." resetKey={id}>
        <Part broken={broken} />
      </CrashGuard>
    </>
  );
  const { rerender } = render(page("nd_1", true));
  expect(screen.getByRole("alert").textContent).toBe("This part cannot be shown.");
  expect(screen.getByText("canvas")).toBeTruthy();
  expect(error).toHaveBeenCalled();

  rerender(page("nd_2", false));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("chart")).toBeTruthy();
});
