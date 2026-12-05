# VibeChem — UI Guide (Design System)

> Status: v0.5 · Last updated: 2026-12-03
> Changelog: v0.5 — T4.04g draft glyph set (70 glyphs) and block widget variants on the dev contact sheet; §4.2 and §6.2 list the choices Quan makes (stroke, widget variant, `Transform` port shape); §4.1 file location follows the code (path data in `canvas/glyphs/`). v0.4 — §4 glyph system marked **draft** with an owner-preferences slot (§4.0) and construction rules; §6 block widget gains semantic zoom, output sparkline, fit marker and container blocks (proposals until the Phase 4 glyph/widget step); design-tool precedence (§10). v0.3 — library choices fixed in TECH_STACK.md (this file only defines look and behaviour). v0.2 — symbols, multi-port blocks, student tooltips, jobs display, block classes.
> Philosophy: **modern, minimalist, data-first.** The interface is monochrome; colour is reserved for *meaning* (block class, run state, data). If a colour does not encode information, it should not be there.

## 1. Design principles
1. **Data is the hero.** Chrome stays quiet so spectra and results stand out.
2. **Colour = meaning.** Neutral greys for UI; hues only for block classes, run states and plotted data.
3. **Always show where the data is.** Pipeline state (F-02) visible at a glance.
4. **One symbol, one idea.** Every function has a distinct, recognisable symbol; the class is shown by colour, the method by the glyph.
5. **Progressive disclosure.** Defaults visible; advanced parameters behind "Advanced".
6. **Teach quietly.** Student tooltips everywhere (F-08), never blocking the expert; expert mode hides them.
7. **Calm density.** Generous whitespace on the canvas; compact, tabular density in inspectors and result tables.

## 2. Colour palette

### 2.1 Neutrals (UI chrome) — Tailwind *zinc*
| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#FAFAFA` | `#09090B` | App background, canvas |
| `--surface` | `#FFFFFF` | `#18181B` | Panels, blocks, cards |
| `--surface-2` | `#F4F4F5` | `#27272A` | Hover, inputs, table stripes |
| `--border` | `#E4E4E7` | `#3F3F46` | Hairlines (1px) |
| `--text` | `#18181B` | `#FAFAFA` | Primary text |
| `--text-muted` | `#71717A` | `#A1A1AA` | Labels, secondary text |
| `--primary` | `#18181B` | `#FAFAFA` | Primary buttons (monochrome, inverted in dark) |
| `--focus` | `#6366F1` | `#818CF8` | Focus ring, selection outline only |

### 2.2 Block classes (icon tint + 3px stripe — never a block fill)
| Class | Hex | |
|---|---|---|
| Data | `#0EA5E9` | sky |
| Explore & Plot | `#8B5CF6` | violet |
| Preprocess | `#14B8A6` | teal |
| Split & Validate | `#F59E0B` | amber |
| Select | `#EC4899` | pink |
| Model | `#6366F1` | indigo |
| Transfer (calibration/domain) | `#F97316` | orange |
| Statistics | `#84CC16` | lime |
| Imaging (hyperspectral) | `#06B6D4` | cyan |
| Deploy & Report | `#64748B` | slate |

> 10 hues is the upper limit; check them together with a colour-vision-deficiency simulator before freezing. Class is always also shown by the library group and tooltip, never by colour alone. Final class names follow the card-sort study (S2).

### 2.3 Run states (F-02)
The ring around the glyph is the state indicator; it replaces the state dot (decided by Quan, 2026-12-05; colours, fills and borders revised the same day, T4.06c). **No ring is ever filled.** The ring always carries the state's name (accessible name and tooltip), so colour is never the only cue. Grey tokens: `--state-ring` light `#D4D4D8` / dark `#52525B`; `--state-ring-done` light `#71717A` / dark `#A1A1AA` (the stronger-contrast grey in each theme).
| State | Visual |
|---|---|
| `idle`, not connected, no stored data | No ring |
| `idle`, connected or holding stored data | Thin light grey ring (`--state-ring`) |
| `queued` | Light grey ring, pulsing (still under `prefers-reduced-motion`) |
| `running` | Indigo progress arc (% of parallel tasks done) over a light grey track, no pulsing, + animated edge flow |
| `done` | Light grey ring + the node border in `--state-ring-done` (darker grey; no green, no second ring) |
| `stale` | Red `#DC2626` dashed ring + red dashed node border |
| `error` | Red `#DC2626` solid ring + red solid node border; message in inspector |

**Check this result** (display rule, not a node state): a node whose run sent warnings the user should verify (§3 `log` events, level `warning`, with its `node_id`) looks like a connected block (light grey ring, normal border, also when `done`) plus a small exclamation mark (`!` on amber `#D97706`) at the node's top right, clear of the fit marker. The mark has the accessible name and tooltip "Check this result" (`canvas.check_result`); the warning text goes in the inspector and the tooltip. A `stale` or `error` look wins over this; the mark stays. No new state, API field or accept action (decided by Quan, 2026-12-05; wired in T4.06b).

**Data position marker:** pill "● Data here · 120 × 1,557" under the furthest `done` block on each branch.

### 2.4 Data visualisation
- Continuous Y: sequential perceptually-uniform map (viridis-family). Classes: ≤ 8 colourblind-safe categorical colours.
- Calibration / CV / test sets: fixed semantic colours plus distinct marker shapes across all plots.
- Plots inherit `--surface` background and `--border` gridlines; no chart junk.
- Many spectra: above 500 lines the viewer switches to density mode (DATA_MODEL.md §2.8) and shows mean ± SD plus selected spectra.
- Publication export presets (single/double column width, vector, 300/600 DPI).

## 3. Typography
| Role | Font | Size / weight |
|---|---|---|
| UI text | **Inter** | 13–14px / 400–500 |
| Headings | Inter | 16 / 600, 20 / 600 |
| Numbers, tables, parameters | **JetBrains Mono** (tabular figures) | 12–13px / 400 |
| Block titles | Inter | 13 / 600 |
| Japanese / Vietnamese | **Noto Sans JP** fallback for Japanese; Inter covers Vietnamese diacritics | same scale |

Spacing unit 4px. Radius 8px (blocks, cards), 6px (inputs, buttons). One soft shadow level for floating elements.

## 4. Symbol (glyph) system — *draft*
> **Draft** until Quan fills §4.0 and approves the glyph set in the Phase 4 glyph-set step (TASKS.md T4.04g, 👤). Until then Claude Code uses these rules for placeholders only and does not freeze glyphs.

### 4.0 Owner preferences (Quan)
<!-- Quan adds his taste here: style references, likes/dislikes, stroke weight, level of detail, metaphors to use or avoid. Example sketch shown in planning chat 2026-11-23: SNV, Savitzky–Golay, PLS, Kennard–Stone, PDS as 24 px outline glyphs. -->
- (not yet given)

### 4.1 Construction rules (default until §4.0 says otherwise)
- **Grid:** 24 × 24 px, 2 px padding, 1.5 px stroke, round caps and joins, outline only (fills only for small data dots). Matches **Lucide**, which is used for generic actions, so base and custom glyphs read as one set.
- **Shape kit:** spectrum curve · axis pair · matrix grid · scatter dots · bracket/window · arrow · σ · two latent axes · instrument box · cube. A glyph = base shape + modifier, so families are visible (all baselines share curve + floor line; all splits share dot cluster + divider; derivatives add 1–2 ticks).
- **Show the transformation, not the name:** SNV = offset spectra collapsing into one band; Savitzky–Golay = curve with a window bracket; PLS = two linked latent axes; Kennard–Stone = spread points with extremes circled; PDS = two instruments with an arrow through a window.
- **No words as the main mark** (they fail in JA/VI); small numerals for variants are allowed.
- **Glyph = method; tint = class.** Two methods in the same class must be distinguishable in greyscale at 16 px.
- Each glyph has an accessible text label; never icon-only without a tooltip.
- One glyph per FUNCTION_CATALOG.md row; recognition tested in study S3 (20 glyphs, no labels).
- **Files:** path data per glyph in `app/renderer/src/canvas/glyphs/glyphs.ts`, drawn inline in `currentColor` by `Glyph.tsx` (class tint and stroke weight without extra files; T4.04g, replaces "one SVG per glyph in `ui/glyphs/`"). Contact sheet: `app/renderer/contact-sheet.html` (dev server only, not shipped) — all glyphs at 48/24/16 px plus 16 px greyscale, light (`?theme=dark` for dark), stroke variant `?stroke=2`, S3 sheet `?s3`; reviewed via Playwright CLI screenshots.

### 4.2 Draft glyph set (T4.04g) — choices for Quan *(proposed)*
- 70 glyphs: every registered block (23, keyed by `block_id`) plus one per remaining FUNCTION_CATALOG P0 block row (keyed by a *provisional* glyph name, renamed when the block lands). App-feature rows (spectra viewer, publication presets, §17 platform) get none; PCA (§3 and §11) has one.
- **Stroke:** 1.5 px (§4.1 default, Lucide). *Decided by Quan, 2026-12-05.* The contact sheet keeps `?stroke=2` for comparison only.
- **Redraw list:** Quan marks glyphs that fail. Known weak spots (self-critique): `preprocess.msc` vs `preprocess.emsc` (same layout, differ by the floor curve only), `validate.kfold` vs `validate.venetian_blinds` at 16 px, `preprocess.baseline` vs `preprocess.snip`, `preprocess.smooth` vs `preprocess.pca_denoise`.
- **S3:** 20 glyphs (`S3_GLYPHS` in `glyphs.ts`), protocol and answer key in `docs/research/s3-glyph-recognition.md`. A glyph recognised by fewer than half of the participants is redrawn.

## 5. Layout

```
┌───────────────────────────────────────────────────────────────┐
│ Top bar: project · pipeline · Run ▶ · Save · Cores: 7/8 · View│
├──────────┬───────────────────────────────────┬────────────────┤
│ Block    │                                   │ Inspector      │
│ library  │        Pipeline canvas (DAG)      │ (selected      │
│ (search, │   [Import]→[SNV]→[SG]─┬→[Nested CV]│  block):       │
│ grouped  │                       └→[PCA]     │ params, help,  │
│ by class)│   [Slave]──────────→[PDS]→[PLS]   │ output preview │
│          │   ● Data here · 120 × 1,557       │                │
├──────────┴───────────────────────────────────┴────────────────┤
│ Bottom drawer: data view / plots / results / jobs / log       │
└───────────────────────────────────────────────────────────────┘
```
- **Canvas mode** (default) and **Guided mode** (same pipeline as a vertical stepper).
- Collapsible panels; zoom, pan, minimap, snap-to-grid, auto-layout.
- Empty state: "Start from a template" cards + "Import data".
- **Jobs tab:** running/queued parallel jobs with progress, ETA, cores used, cancel.

## 6. Components (libraries and versions: TECH_STACK.md §1.5)
- **Block anatomy:** class stripe · glyph in its state ring (§2.3) · title · 1-line parameter summary ("SG · w=15 · d=1") · named ports.
- **Ports (F-07):** small shapes on left (inputs) and right (outputs), wholly outside the node: an input shape's right edge touches the node's left border, an output shape's left edge touches the right border, at every zoom level (decided by Quan, 2026-12-05), so the class stripe and state colours never overlap a port. Shape encodes port type (● spectra/table, ◆ model, ◇ transform (`diamond_outline`), ▲ split/folds, ■ results, ⬢ image cube). The shape is the connection handle; its hit area reaches 7 px past the shape to each side (3 px above and below when a side has several ports, 7 px when it has one), and a connection snaps to the nearest compatible handle within 32 px (T4.06c). The drawn shape size is unchanged. Hover shows port name and type. Required inputs that are unconnected show a hollow red ring.
- **Edges:** 1.5px neutral lines; label with the port name when a block has more than one output.
- **Inspector:** generated from the block's parameter schema (DATA_MODEL.md §5); defaults; "Advanced" collapsible; "Reset to default"; inline validation; "Learn more" link; optional custom panel for special blocks (ARCHITECTURE.md ADR-005).
- **Leakage-safe badge (F-42):** green-outline chip on validation blocks; amber with explanation if unsafe.

### 6.1 Block widget proposals (decided in the Phase 4 glyph/widget step, 👤)
- **Semantic zoom, three levels** *(variants decided by Quan, 2026-12-05)*: far (canvas zoom 50 % and below, 25 % included) = **Chip circle** (56 px) with glyph + state ring · middle (75 %) = **Chip pill** with glyph + title · near (100 %) = **Stripe** with + parameter summary, port labels and sparkline. Switch points: zoom ≥ 0.875 near, ≥ 0.625 middle, below far. Keeps a 200-block canvas readable.
- **Output sparkline:** at near zoom or on hover, a 2-line mini-plot of the mean output spectrum (or score/metric for non-spectral outputs).
- **Fit marker:** a small corner notch on blocks with `fitted = true` (MSC, scaling, PLS …), explained by its tooltip — teaches which steps are refitted per fold.
- **State by the ring around the glyph (§2.3) + border, never by a node fill;** running = progress arc on the ring.
- **Container blocks:** nested CV / grid search drawn as a framed group around its sub-pipeline, fold count on the frame. Port-type decision made (DATA_MODEL.md §4.7 point 2: no container nodes, format v1 without frames), so the frame is a drawing only; not built in T4.06.
- Fixed node width (proposal 176 px); height grows with port count.

### 6.2 Block widget (T4.04g contact sheet) — decided by Quan, 2026-12-05
Built in `app/renderer/src/canvas/BlockWidget.tsx`; contact sheet `app/renderer/contact-sheet.html` shows it at canvas zoom 50 / 75 / 100 %.
- **Class edge (T4.06c):** one shape with the node border at every level: a uniform 1 px border, tinted on the left and fading into `--border`, with the tint continued 3 px inwards as an inset shadow, so both follow the corner radius. `done` fades into the darker grey instead; `stale` and `error` colour the whole border red (§2.3); the inner class edge stays. Selected nodes get a 2 px `--focus` outline.
- **Near (100 %): Stripe** — §6 anatomy: 3 px left class stripe, glyph in its state ring, title, summary, one row per port with its name, sparkline.
- **Middle (75 %): Chip pill** — class edge on the left, glyph in its state ring, title.
- **Far (50 % and below): Chip circle** — 56 px circle, glyph in its state ring.
- **Ports:** §6 shapes, outside the node; `Transform` = A, `diamond_outline` (DATA_MODEL §4.7 point 1). The Tile variant and the B/C `Transform` candidates are dropped.
- **Known issues:** the fit notch shares the top-right corner with the long-title truncation at middle zoom; a block with more than two ports on one side stacks them past the pill's height at middle zoom.

## 7. Student tooltips (F-08)
- Trigger: hover or keyboard focus, 400 ms delay; never on touch-and-hold of the canvas.
- Content: ≤ 2 sentences — *what it does* + *when to use it*; optional typical value ("Window 11–21 points is common for NIR").
- "Learn more" opens a side panel: short explanation, small figure, method reference (from F-75).
- Style: `--surface` card, `--border`, 12px Inter, max width 280px, no colour except a class-tinted glyph.
- Settings → "Show tips for students" (default on); expert mode hides them.
- All tooltip text in EN/JA/VI; stored as i18n keys referenced by the block definition, not hard-coded in components. EN source text is edited with ux-copy and Humanizer.

## 8. Interaction patterns
- Drag from library → canvas; drop on an edge to insert between blocks. A click or Enter on a library entry also adds the block (no dragging needed, T4.05).
- Drag from an output port to start a connection; compatible input ports highlight, incompatible ones dim.
- Invalid connections refused with a tooltip explaining why.
- Parameter edits mark downstream blocks `stale` (F-04); Run recomputes only stale blocks, running independent branches in parallel.
- Long jobs show progress on the block, in the Jobs tab and in the top-bar core indicator; cancellable.
- Engine restart (F-84): non-blocking banner "Engine restarted — your project is safe".
- Selection (React Flow defaults, T4.06c): click selects a block · `Ctrl` (macOS `⌘`)+click adds or removes one · `Shift`+drag on the empty canvas selects the blocks wholly inside the box · dragging a selected block moves all of them · `Enter` selects a focused block, arrow keys move the selection, `Esc` unselects the focused block.
- Keyboard: `Space`+drag pan, `Del` or `Backspace` remove (with their edges), `Ctrl/⌘+S` save, `Ctrl/⌘+Enter` run, `?` shortcut sheet.
- Motion: short and functional only (state changes, edge flow); respect `prefers-reduced-motion`.

## 9. Accessibility
- WCAG AA contrast; state never by colour alone (dot + label/tooltip, port shapes).
- Full keyboard navigation of library, canvas and inspector.
- Respect `prefers-reduced-motion`.

## 10. Design tools and precedence
This file is the **only** design specification. Impeccable, ui-ux-pro-max and Emil Kowalski's skills (TOOLS.md) help apply and review it; when they disagree with this file, this file wins and the disagreement becomes a proposed change here. No PRODUCT.md, DESIGN.md or other design docs are created.
