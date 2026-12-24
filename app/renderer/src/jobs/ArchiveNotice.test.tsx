// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ArchiveNotice.test.tsx — what the user sees while a `.vcz` copy is opened.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { COMMANDS } from "@/state/commands";
import { useArchive } from "@/state/openAt";

import { ArchiveNotice } from "./ArchiveNotice";

afterEach(() => {
  cleanup();
  useArchive.setState({ step: null, unpacked: null });
});

it("says that the copy is unpacked, and no second one can be started meanwhile", () => {
  render(<ArchiveNotice />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(COMMANDS["file.open_archive"].isEnabled()).toBe(true);

  act(() => {
    useArchive.setState({ step: "choosing" }); // the file dialogs speak for themselves
  });
  expect(screen.queryByRole("status")).toBeNull();
  expect(COMMANDS["file.open_archive"].isEnabled()).toBe(false);

  act(() => {
    useArchive.setState({ step: "unpacking" });
  });
  expect(screen.getByRole("status").textContent).toMatch(/^Unpacking the project copy/);
  expect(screen.queryByRole("button")).toBeNull();
});

it("says where a copy is that was not opened, until it is dismissed", () => {
  useArchive.setState({ unpacked: "/data/Honey" });
  render(<ArchiveNotice />);
  expect(screen.getByRole("status").textContent).toContain("/data/Honey");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("status")).toBeNull();
});
