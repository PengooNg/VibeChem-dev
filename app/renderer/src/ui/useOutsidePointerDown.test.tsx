// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/useOutsidePointerDown.test.tsx — capture-phase outside pointer dismissal.
import { cleanup, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useOutsidePointerDown } from "./useOutsidePointerDown";

afterEach(cleanup);

function Panel({
  open,
  onClose,
  extra,
}: {
  open: boolean;
  onClose: () => void;
  extra?: HTMLElement | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  useOutsidePointerDown(open, [box, extra ?? null], onClose);
  return (
    <>
      <div ref={box} data-testid="inside">
        <button type="button">Inside</button>
      </div>
      <div data-testid="outside">Outside</div>
    </>
  );
}

describe("useOutsidePointerDown", () => {
  it("closes on a pointer down outside, in the capture phase", () => {
    const onClose = vi.fn();
    const { getByTestId } = render(<Panel open onClose={onClose} />);
    const outside = getByTestId("outside");
    // Even when the target stops the event in the bubble phase (React Flow's drag/zoom pane).
    outside.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
    });
    fireEvent.pointerDown(outside);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("ignores a pointer down inside any watched element", () => {
    const onClose = vi.fn();
    const { getByTestId, getByRole } = render(<Panel open onClose={onClose} />);
    fireEvent.pointerDown(getByTestId("inside"));
    fireEvent.pointerDown(getByRole("button", { name: "Inside" }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("watches a detached element such as portalled content", () => {
    const onClose = vi.fn();
    const portalled = document.createElement("div");
    document.body.append(portalled);
    try {
      render(<Panel open onClose={onClose} extra={portalled} />);
      fireEvent.pointerDown(portalled);
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.pointerDown(document.body);
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      portalled.remove();
    }
  });

  it("listens only while open and cleans up when closed or unmounted", () => {
    const onClose = vi.fn();
    const { getByTestId, rerender, unmount } = render(<Panel open={false} onClose={onClose} />);
    fireEvent.pointerDown(getByTestId("outside"));
    expect(onClose).not.toHaveBeenCalled();

    rerender(<Panel open onClose={onClose} />);
    fireEvent.pointerDown(getByTestId("outside"));
    expect(onClose).toHaveBeenCalledOnce();

    rerender(<Panel open={false} onClose={onClose} />);
    fireEvent.pointerDown(getByTestId("outside"));
    expect(onClose).toHaveBeenCalledOnce();

    rerender(<Panel open onClose={onClose} />);
    unmount();
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledOnce();
  });
});
