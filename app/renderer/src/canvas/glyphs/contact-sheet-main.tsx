// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/glyphs/contact-sheet-main.tsx — entry of the dev-only contact sheet (T4.04g).
import "@/index.css";
import "@/i18n";
import "./picker.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { ContactSheet, S3Sheet } from "./ContactSheet";

const params = new URLSearchParams(location.search);
if (params.get("theme") === "dark") document.documentElement.classList.add("dark");

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing in contact-sheet.html");
createRoot(root).render(
  <StrictMode>{params.has("s3") ? <S3Sheet /> : <ContactSheet />}</StrictMode>,
);
