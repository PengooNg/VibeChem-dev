// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/MathFormula.tsx — lazy KaTeX renderer (TECH_STACK.md §1.5, UI_GUIDE.md §7).
//
// `katex` and its stylesheet are loaded on demand via dynamic `import()` so neither enters the
// renderer start chunk. TeX strings come strictly from static bundled `LearnContent` modules.
import { useEffect, useState } from "react";

type KatexModule = typeof import("katex");

let katexPromise: Promise<KatexModule> | null = null;

function loadKatex(): Promise<KatexModule> {
  if (katexPromise !== null) return katexPromise;
  katexPromise = Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(
    ([mod]) => mod,
  );
  return katexPromise;
}

export interface MathFormulaProps {
  tex: string;
  display?: boolean;
  className?: string;
}

export function MathFormula({ tex, display = false, className }: MathFormulaProps) {
  const [html, setHtml] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadKatex().then((katex) => {
      if (cancelled) return;
      const rendered = katex.default.renderToString(tex, {
        displayMode: display,
        throwOnError: false,
        strict: "ignore",
      });
      setHtml(rendered);
    });
    return () => {
      cancelled = true;
    };
  }, [tex, display]);

  if (html === null) {
    return (
      <code className={className} data-math-pending="true">
        {tex}
      </code>
    );
  }

  return (
    <span
      className={className}
      data-katex-rendered="true"
      // TeX comes strictly from static bundled LearnContent modules, never user input.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
