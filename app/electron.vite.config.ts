// SPDX-License-Identifier: GPL-3.0-or-later
// app/electron.vite.config.ts — build config for the Electron main process, preload and React renderer.
import { resolve } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import type { Plugin } from "vite";

// Fontsource and KaTeX CSS list `.woff`, and KaTeX `.ttf`, after `.woff2` for old browsers; Chromium
// reads only `.woff2`, and the `.woff` copies add ~14 MB to the installer (plan_phase7.md §12.5).
const OLD_FORMATS =
  /,\s*url\([^)]*\.(?:woff|ttf)(?:\?[^)]*)?["']?\)\s*format\((["'])(?:woff|truetype)\1\)/g;
// Noto Serif JP is dropped from the installer (~8 MB); Japanese reading text uses the bundled
// IBM Plex Sans JP, so map its serif stack references to that face.
const NOTO_IMPORT = /^@import\s+["']@fontsource\/noto-serif-jp\/[^"']+["'];?[ \t]*\r?\n/gm;
const NOTO_STACK = /\bNoto Serif JP\b/g;

function trimFonts(): Plugin {
  return {
    name: "vibechem-trim-fonts",
    enforce: "pre",
    transform(code, id) {
      if (!id.replace(/\?.*$/, "").endsWith(".css")) return null;
      const transformed = code.replace(NOTO_IMPORT, "").replace(NOTO_STACK, "IBM Plex Sans JP");
      return transformed === code ? null : { code: transformed, map: null };
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        for (const [fileName, output] of Object.entries(bundle)) {
          if (fileName.endsWith(".woff") || fileName.endsWith(".ttf")) {
            Reflect.deleteProperty(bundle, fileName);
            continue;
          }
          if (!fileName.endsWith(".css") || output.type !== "asset") continue;
          const source =
            typeof output.source === "string"
              ? output.source
              : new TextDecoder().decode(output.source);
          const trimmed = source.replace(OLD_FORMATS, "").replace(NOTO_STACK, "IBM Plex Sans JP");
          if (trimmed !== source) output.source = trimmed;
        }
      },
    },
  };
}

export default defineConfig({
  main: {
    build: {
      minify: true,
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, "main/index.ts") },
      },
    },
  },
  preload: {
    build: {
      minify: true,
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, "main/preload.ts") },
        // A sandboxed preload cannot be an ES module: bundle it as CommonJS (out/preload/index.cjs).
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    root: resolve(import.meta.dirname, "renderer"),
    resolve: {
      alias: { "@": resolve(import.meta.dirname, "renderer/src") },
    },
    plugins: [trimFonts(), react(), tailwindcss()],
    build: {
      minify: true,
      // Ship every asset (fonts included) as a file: the CSP allows `font-src 'self'`, not data: URIs.
      assetsInlineLimit: 0,
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, "renderer/index.html") },
      },
    },
  },
});
