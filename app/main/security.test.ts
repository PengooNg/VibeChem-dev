// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/security.test.ts
// @vitest-environment node
import type { Session, WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";

import { denyPermissions, lockNavigation } from "./security";

describe("denyPermissions", () => {
  it("refuses every permission request, check and device", () => {
    const handlers: Record<string, (...args: unknown[]) => unknown> = {};
    const set = (name: string) => (handler: (...args: unknown[]) => unknown) => {
      handlers[name] = handler;
    };
    denyPermissions({
      setPermissionRequestHandler: set("request"),
      setPermissionCheckHandler: set("check"),
      setDevicePermissionHandler: set("device"),
    } as unknown as Session);

    const answer = vi.fn();
    handlers["request"]?.(null, "geolocation", answer);
    expect(answer).toHaveBeenCalledWith(false);
    expect(handlers["check"]?.(null, "clipboard-read", "app://vibechem")).toBe(false);
    expect(handlers["device"]?.({})).toBe(false);
  });
});

describe("lockNavigation", () => {
  it("blocks navigation, redirects, webviews and new windows", () => {
    const events: Record<string, (event: { preventDefault(): void }) => void> = {};
    let open: (() => unknown) | undefined;
    lockNavigation({
      on: (name: string, handler: (event: { preventDefault(): void }) => void) => {
        events[name] = handler;
      },
      setWindowOpenHandler: (handler: () => unknown) => {
        open = handler;
      },
    } as unknown as WebContents);

    for (const name of ["will-navigate", "will-redirect", "will-attach-webview"]) {
      const preventDefault = vi.fn();
      events[name]?.({ preventDefault });
      expect(preventDefault, name).toHaveBeenCalled();
    }
    expect(open?.()).toEqual({ action: "deny" });
  });
});
