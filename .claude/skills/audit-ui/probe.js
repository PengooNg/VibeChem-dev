// SPDX-License-Identifier: GPL-3.0-or-later
// .claude/skills/audit-ui/probe.js — machine checks of the UI_GUIDE.md §0 craft rules.
//
// Run on the page that is open in playwright-cli:
//   pnpm --dir app exec playwright-cli --raw run-code --filename=.claude/skills/audit-ui/probe.js
// Returns one JSON string: { url, viewport, theme, summary, results: [{ rule, status, note, items }] }.
// status: "pass" | "warn" | "fail". Heuristic checks say "warn"; only clear breaks say "fail".
// The probe never clicks, types into fields or changes app data. It presses Tab/Escape (C13)
// and switches the emulated reduced-motion setting back after C7.
async (page) => {
  // Step 1: static DOM checks inside the page.
  const dom = await page.evaluate(() => {
    const MAX_ITEMS = 15;
    const out = {};
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      if (r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false;
      const s = getComputedStyle(el);
      return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0;
    };
    const describe = (el) => {
      const id = el.id ? `#${el.id}` : "";
      const label = el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "";
      const cls = typeof el.className === "string" ? el.className.split(/\s+/).slice(0, 3).join(".") : "";
      return `${el.tagName.toLowerCase()}${id}${cls ? "." + cls : ""} "${label.trim().slice(0, 40)}"`;
    };
    const push = (list, item) => {
      if (list.length < MAX_ITEMS) list.push(item);
    };
    const inViewport = (el) => el.closest(".react-flow__viewport") !== null;

    // C1 — effective hit area (what the pointer actually hits), not the drawn size.
    const CONTROL =
      'button, a[href], [role="button"], [role="menuitem"], [role="tab"], [role="option"], ' +
      'input:not([type="hidden"]), select, textarea, [draggable="true"]';
    const reach = (el, cx, cy, dx, dy) => {
      let n = 0;
      for (let i = 1; i <= 24; i += 1) {
        const hit = document.elementFromPoint(cx + dx * i, cy + dy * i);
        if (hit === null || !(hit === el || el.contains(hit))) break;
        n = i;
      }
      return n;
    };
    const hitBox = (el) => {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const centre = document.elementFromPoint(cx, cy);
      if (centre === null || !(centre === el || el.contains(centre))) return null; // covered
      return {
        w: reach(el, cx, cy, -1, 0) + reach(el, cx, cy, 1, 0) + 1,
        h: reach(el, cx, cy, 0, -1) + reach(el, cx, cy, 0, 1) + 1,
      };
    };
    const small = [];
    const controls = [...document.querySelectorAll(CONTROL)].filter(
      (el) => visible(el) && !el.disabled && !inViewport(el),
    );
    for (const el of controls) {
      const box = hitBox(el);
      if (box === null) continue;
      // Hit areas wider than 48 px are full rows: only their height matters.
      if (box.h < 32 || (box.w < 32 && box.w < 48)) {
        push(small, `${describe(el)} hit ${box.w}×${box.h} (need ≥ 32×32)`);
      }
    }
    const handles = [...document.querySelectorAll(".react-flow__handle")].filter(visible);
    for (const el of handles) {
      const box = hitBox(el);
      if (box !== null && (box.w < 24 || box.h < 16)) {
        push(small, `port ${describe(el)} hit ${box.w}×${box.h} (need ≥ 24×16)`);
      }
    }
    out.C1 = {
      status: small.length ? "fail" : "pass",
      note: `${controls.length} controls, ${handles.length} ports checked`,
      items: small,
    };

    // C1b — two controls whose drawn boxes overlap make the click ambiguous.
    const overlaps = [];
    const rects = controls.map((el) => [el, el.getBoundingClientRect()]);
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        const [a, ra] = rects[i];
        const [b, rb] = rects[j];
        if (a.contains(b) || b.contains(a)) continue;
        const x = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const y = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (x > 1 && y > 1) push(overlaps, `${describe(a)} overlaps ${describe(b)}`);
      }
    }
    out.C1b = { status: overlaps.length ? "fail" : "pass", note: "overlapping controls", items: overlaps };

    // C2 — concentric radii: a boxed child sitting in its parent's padded corner uses
    // R_inner = R_outer − padding (±2 px), never the same radius as the parent.
    const radius = (el) => parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    const boxed = (el) => {
      const s = getComputedStyle(el);
      const bg = s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent";
      return bg || parseFloat(s.borderTopWidth) > 0;
    };
    const radii = [];
    for (const parent of document.querySelectorAll("body *")) {
      const ro = radius(parent);
      if (ro < 4 || !visible(parent) || inViewport(parent)) continue;
      const ps = getComputedStyle(parent);
      const pad = parseFloat(ps.paddingLeft);
      const pr = parent.getBoundingClientRect();
      const inset = pad + (parseFloat(ps.borderLeftWidth) || 0);
      for (const child of parent.children) {
        if (!visible(child) || !boxed(child)) continue;
        const cr = child.getBoundingClientRect();
        const atCorner =
          Math.abs(cr.left - pr.left - inset) <= 1 && Math.abs(cr.top - pr.top - inset) <= 1;
        if (!atCorner || pad < 2) continue;
        const ri = radius(child);
        const want = Math.max(ro - pad, 0);
        if (Math.abs(ri - want) > 2) {
          push(radii, `${describe(child)} radius ${ri}px in ${describe(parent)} (${ro}px, pad ${pad}px) → want ${want}px`);
        }
      }
    }
    out.C2 = { status: radii.length ? "warn" : "pass", note: "nested corners", items: radii };

    // C3 — changing numbers use tabular figures (or the mono font).
    const NUMERIC = /^[\s(]*[-−+]?[\d][\d\s.,:×/%−+]*\s*(%|s|ms|nm|cm⁻¹|cm-1|µm|[a-zA-Z]{0,3})?[\s)]*$/;
    const numbers = [];
    let numericCount = 0;
    for (const el of document.querySelectorAll("body *")) {
      if (el.children.length > 0 || !visible(el)) continue;
      const text = (el.textContent || "").trim();
      const live =
        el.closest('[role="status"], [role="timer"], [aria-live], [data-numeric], td, output') !== null;
      if (!/\d/.test(text) || !(live || NUMERIC.test(text))) continue;
      numericCount += 1;
      const s = getComputedStyle(el);
      if (!s.fontVariantNumeric.includes("tabular-nums") && !/mono/i.test(s.fontFamily)) {
        push(numbers, `${describe(el)} font "${s.fontFamily.split(",")[0]}" without tabular-nums`);
      }
    }
    for (const el of document.querySelectorAll('input[type="number"], input[type="range"]')) {
      const s = getComputedStyle(el);
      if (visible(el) && !s.fontVariantNumeric.includes("tabular-nums") && !/mono/i.test(s.fontFamily)) {
        push(numbers, `${describe(el)} numeric input without tabular-nums`);
      }
    }
    out.C3 = {
      status: numbers.length ? "warn" : "pass",
      note: `${numericCount} numeric texts checked (heuristic)`,
      items: numbers,
    };

    // C4 — outer (elevation) shadows only on floating layers; inset shadows and
    // 0-blur rings (focus, selection, class edge) are allowed everywhere.
    const FLOAT =
      '[role="tooltip"], [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], ' +
      '[data-radix-popper-content-wrapper], [data-layer="float"], [data-layer="drag-preview"]';
    const outerBlurred = (shadow) =>
      shadow
        .split(/,(?![^(]*\))/)
        .some((part) => {
          if (/inset/.test(part)) return false;
          const px = part.replace(/(rgba?|oklch|oklab|hsla?|color)\([^)]*\)/g, "").match(/-?[\d.]+px/g) || [];
          return px.length >= 3 && parseFloat(px[2]) > 0; // x y blur [spread]
        });
    const shadows = [];
    for (const el of document.querySelectorAll("body *")) {
      const s = getComputedStyle(el).boxShadow;
      if (s === "none" || !visible(el) || el.closest(FLOAT) !== null) continue;
      if (outerBlurred(s)) push(shadows, `${describe(el)} box-shadow ${s.slice(0, 60)}`);
    }
    out.C4 = { status: shadows.length ? "fail" : "pass", note: "elevation outside floating layers", items: shadows };

    // C5 — no pure black or mid grey; neutrals come from the zinc tokens.
    const BANNED = ["rgb(0, 0, 0)", "rgb(128, 128, 128)"];
    const colours = [];
    for (const el of document.querySelectorAll("body *")) {
      if (!visible(el)) continue;
      const s = getComputedStyle(el);
      for (const prop of ["color", "backgroundColor", "borderTopColor"]) {
        if (prop === "borderTopColor" && parseFloat(s.borderTopWidth) === 0) continue;
        if (BANNED.includes(s[prop])) push(colours, `${describe(el)} ${prop} ${s[prop]}`);
      }
    }
    out.C5 = { status: colours.length ? "fail" : "pass", note: "pure #000 / #808080", items: colours };

    // C7a — UI chrome transitions stay short; long ones belong to [data-motion="explain"].
    const slow = [];
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest('[data-motion="explain"]') !== null) continue;
      const s = getComputedStyle(el);
      const ms = s.transitionDuration.split(",").map((d) => parseFloat(d) * (d.includes("ms") ? 1 : 1000));
      const longest = Math.max(...ms);
      if (longest > 300) push(slow, `${describe(el)} transition ${longest} ms`);
    }
    out.C7a = { status: slow.length ? "warn" : "pass", note: "transitions > 300 ms", items: slow };

    // C9 — cursor says what a drag will do.
    const cursorRules = [
      [".react-flow__pane", ["grab"], "empty canvas"],
      [".react-flow__node", ["grab"], "block"],
      [".react-flow__handle", ["crosshair"], "port"],
      ['[draggable="true"]', ["grab"], "library entry"],
      ['input[type="text"], input[type="search"], input:not([type]), textarea', ["text", "auto"], "text field"],
      ['[data-resize="ew"]', ["ew-resize", "col-resize"], "panel edge"],
      ['[data-resize="ns"]', ["ns-resize", "row-resize"], "panel edge"],
      ['[data-resize="nwse"]', ["nwse-resize"], "window corner"],
    ];
    const cursors = [];
    let cursorChecked = 0;
    for (const [sel, ok, what] of cursorRules) {
      for (const el of [...document.querySelectorAll(sel)].filter(visible).slice(0, 5)) {
        cursorChecked += 1;
        const c = getComputedStyle(el).cursor;
        if (!ok.includes(c)) push(cursors, `${what} ${describe(el)} cursor "${c}" (want ${ok.join(" | ")})`);
      }
    }
    out.C9 = { status: cursors.length ? "fail" : "pass", note: `${cursorChecked} elements`, items: cursors };

    // C10 — z-index only from the layer scale (canvas internals excluded).
    const LAYERS = new Set(["0", "10", "20", "30", "40", "50", "60", "70"]);
    const layers = [];
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest(".react-flow__renderer") !== null) continue;
      const z = getComputedStyle(el).zIndex;
      if (z !== "auto" && !LAYERS.has(z) && visible(el)) push(layers, `${describe(el)} z-index ${z}`);
    }
    out.C10 = { status: layers.length ? "warn" : "pass", note: "z-index off the layer scale", items: layers };

    return out;
  });

  // Step 2: C7b — under prefers-reduced-motion nothing loops except marked essential motion.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(300);
  const looping = await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => {
        const el = a.effect && a.effect.target;
        const timing = a.effect ? a.effect.getComputedTiming() : {};
        const essential = el instanceof Element && el.closest('[data-motion="essential"]') !== null;
        return a.playState === "running" && !essential && (timing.iterations === Infinity || timing.duration > 0);
      })
      .slice(0, 15)
      .map((a) => {
        const el = a.effect && a.effect.target;
        const name = a.animationName || a.transitionProperty || "animation";
        return `${el instanceof Element ? el.tagName.toLowerCase() + "." + String(el.className).split(" ")[0] : "?"} ${name}`;
      }),
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // Step 3: C13 — every Tab stop shows a visible focus indicator.
  const focus = [];
  let tabStops = 0;
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  const seen = new Set();
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (el === null || el === document.body) return null;
      const s = getComputedStyle(el);
      const outline = s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0;
      const ring = s.boxShadow !== "none";
      const label = el.getAttribute("aria-label") || el.textContent || "";
      const key = `${el.tagName}|${label.trim().slice(0, 30)}|${Math.round(el.getBoundingClientRect().left)}`;
      return { key, shown: outline || ring, text: `${el.tagName.toLowerCase()} "${label.trim().slice(0, 40)}"` };
    });
    if (info === null || seen.has(info.key)) break;
    seen.add(info.key);
    tabStops += 1;
    if (!info.shown && focus.length < 15) focus.push(`${info.text} has no outline or ring on focus`);
  }
  await page.keyboard.press("Escape");

  // Step 4: CLS while numbers update (run the probe during a run to make this meaningful).
  const cls = await page.evaluate(
    () =>
      new Promise((resolve) => {
        let total = 0;
        const obs = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) if (!e.hadRecentInput) total += e.value;
        });
        obs.observe({ type: "layout-shift", buffered: false });
        setTimeout(() => {
          obs.disconnect();
          resolve(total);
        }, 2500);
      }),
  );

  const results = [
    ["C1", "Hit areas ≥ 32×32 (controls), ≥ 24×16 (ports)", dom.C1],
    ["C1b", "No overlapping controls", dom.C1b],
    ["C2", "Concentric radii", dom.C2],
    ["C3", "Tabular figures on numbers", dom.C3],
    ["C4", "Elevation only on floating layers", dom.C4],
    ["C5", "No pure black / mid grey", dom.C5],
    ["C7a", "Chrome transitions ≤ 300 ms", dom.C7a],
    [
      "C7b",
      "Reduced motion stops looping motion",
      { status: looping.length ? "fail" : "pass", note: "running animations under reduce", items: looping },
    ],
    ["C9", "Cursor map", dom.C9],
    ["C10", "Layer scale", dom.C10],
    [
      "C13",
      "Visible focus on every Tab stop",
      { status: focus.length ? "fail" : "pass", note: `${tabStops} tab stops`, items: focus },
    ],
    [
      "C16",
      "No layout shift while numbers update",
      { status: cls > 0.01 ? "fail" : "pass", note: `CLS over 2.5 s = ${cls.toFixed(4)}`, items: [] },
    ],
  ].map(([rule, title, r]) => ({ rule, title, ...r }));

  const count = (s) => results.filter((r) => r.status === s).length;
  return JSON.stringify(
    {
      url: page.url(),
      viewport: page.viewportSize(),
      theme: await page.evaluate(() => (document.documentElement.classList.contains("dark") ? "dark" : "light")),
      summary: { fail: count("fail"), warn: count("warn"), pass: count("pass") },
      results,
    },
    null,
    2,
  );
}
