// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/glyphs/contact-sheet-main.tsx — entry of the dev-only contact sheet (T4.04g).
import "@/index.css";
import "@/i18n";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { THEMES } from "@/settings/theme";

import { ContactSheet, S3Sheet, StressSheet } from "./ContactSheet";
import { DirectionMock } from "./directions/DirectionMock";
import { directionFrom } from "./directions/directions";
import { DirectionSheet } from "./directions/DirectionSheet";

const params = new URLSearchParams(location.search);
// `?theme=<name>` (UI_GUIDE §1.2); `dark` stays an alias of campfire for older links and audit-ui.
const asked = params.get("theme");
const theme = asked === "dark" ? "campfire" : asked;
if (theme !== null) {
  // An unknown name would silently audit the default palette.
  if (!(THEMES as readonly string[]).includes(theme)) throw new Error(`unknown theme ${theme}`);
  document.documentElement.dataset["theme"] = theme;
}

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing in contact-sheet.html");
// T4.06r design directions: `?direction=a|b|ab` (sheet variant), `&mock` (app mock screen), `?stress` (Phase 7 stress sheet).
const page = params.has("stress") ? (
  <StressSheet />
) : params.has("s3") ? (
  <S3Sheet />
) : params.has("mock") ? (
  <DirectionMock direction={directionFrom(params)} />
) : params.has("direction") ? (
  <DirectionSheet direction={directionFrom(params)} />
) : (
  <ContactSheet />
);
createRoot(root).render(<StrictMode>{page}</StrictMode>);
