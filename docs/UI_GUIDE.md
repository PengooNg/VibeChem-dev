# VibeChem — UI Guide (Design System)

> Status: v1.6 · Last updated: 2027-01-02
> Changelog: v1.6 — T7.12 cp8, from Quan (2027-01-02): B3 vibrant section banners + Gold Favorites (`--banner-favorites`), R1 split `Auto | Run` capsule + CPU/RAM micro-meter pill + `SlidersHorizontal` Settings button, notifications centered in the top bar; Right drawer collapsed rail drops Open icon; pop-outs keep `Dock back` only (no duplicate `×`) and Live Preview pops out separately; vertical `CanvasControls` above bottom-left MiniMap sliding down when hidden, Block panel anchored bottom-center with canvas auto-pan; hover-intent `?` tooltips in Settings and Block panel; `Animations` and `Show tooltips` removed from Settings; `Significant figures` shows live example left of selector; 12 curated axis units (IR `cm⁻¹` & NMR `ppm` descending); American English, conventional names (full in menu, abbreviated on canvas), structured method-bullet tooltips, and unified Dataset Node Settings. v1.5 — T7.12 cp6, from Quan (2027-01-02): three text sizes, 12 / 14 / 16 px, by role; this replaces the exception of 2026-12-10 (§3). Day is L1: bars in a neutral grey of their own (`--chrome-bg`), a canvas near white, white cards, and no blue-grey inside content (§1.3, §2.1). The bar art is removed; the menu row and the ribbon share one ground without a line between them, and the menu row is 28 px high (§0 C1, §5). One control for each kind of setting, and how each becomes Tune (§6.3); segmented control S3. Node cards show the full name inside and the settings as short notation outside (§6, §6.2). Pop-out windows have Dock back and ×, and every plot, table and number card has Copy and Pop out (§5). Mistakes that came back are in docs/rules/RECURRING_MISTAKES.md. v1.4 — T7.12 visual V1, locked by Quan from the canvas prototype: Canvas A (a clean paper canvas with crisp dots inside a cool slate L-frame, which now includes the tab strip, §1.3, §2.1); Run B1 (`Auto | Run` is a recessed 8 px tray with a raised card, and Run shows how many nodes wait for it, §5); Font T1 (Inter with a tuned scale, §3); Import data has its own crisp blue, `--import-action` (§2.1, §5). Glyphs D, pale glyphs at 68 % and the height of the Right drawer stay. v1.3 — T7.12 craft, locked by Quan (2027-01-01): Font A (Inter for UI, headings and numbers; the Japanese and serif faces load when needed, §3); Run B (one high-contrast pill `Auto | Run`, §5); Chrome C (Studio frame: a darker canvas well and a strong line at every seam, §1.3, §2.1); Glyphs D (muted jewel tones, one hue per section, the same on the canvas, §2.2); the prism plays once at the start and after a finished run (§5). Font D and the amber groups and validation are retired. v1.2 — T7.12 Modern Flat, from Quan (2026-12-31): the ink borders and hard shadows of v1.0–v1.1 are retired everywhere; the L-frame keeps its line towards the canvas (`--chrome-divider`) and the block menu its coloured section headers (§1.3); cool mineral neutrals (§2.1); soft elevation tokens (§0 C4, §2.1.2). Font D, Config D's compact rows, Tables B, Settings A and Motion A stay. v1.1 — T7.12 Wave P1, locked by Quan: Font D (Space Grotesk headings, IBM Plex Sans for UI and Docs, §3); Config D (ink-framed Block panel, compact setting rows, §5); Drawer C (ink-framed Right drawer, §5); the ink frame covers the floating workbench cards too (§0 C4, C5, §1.3). v1.0 — T7.12 Wave A5 audit review, locked by Quan: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` on enters and exits (§0 C7); base radii 6 / 4 / 2 px with 3–4 px inside the Neo-Brutal TopBar + Block Library L-frame (§0 C2, §3); Neo-Brutal L-frame = TopBar + MenuBar + Block Library, Day ink and Night Style A Midnight Ink `#000` (§1.3, C5); DC-16 allows a quiet floating target micro-tag (`Y: octane`) beneath model cards and a `"Test part"` chip on Split test consumers (§1.3); Sliders Ruler & Diamond on the Import Feature range and Capsule Handle everywhere else, both with Spring Detent motion (§6); Config panel 3B Flat tabs + inline expandable help hint (§5); Validation 4C compact stacked chips (§5); TopBar 5B morphing ribbon pill (§5); RightDrawer 3B shared-indicator tab bar (§5); Plots 4B fixed top-left readout + 4C region brush on region-selection blocks (§0 C15, §2.4); role name `Factor` (dropping the old group suffix) (§5); Learn popover responsive width and 2A origin-aware scale+fade (§7). v0.9 — T7.12 cp5, locked by Quan on prototypes: Neo-Brutal block menu with headers in the class colour (§1.3, exception in C5), Day and Night only in Settings (§1.2), Import data always filled (§5), import table with data types above roles and three coloured roles (§5). v0.8 — T7.12 cp4, from Quan's feedback on cp3: hover and selected tokens (§2.1.1), one slider (§6), plain library headings (§1.3), light beside the menus and Import data always in its colour (§5). v0.7 — "check this result" keeps the done border (no red) and its Run hover; ring grey barely darker than the node border (contrast exception accepted), ring on every node, Run/Stop hover at far zoom (C1 exception accepted); error state: single thin blocked sign over a slightly blurred symbol (§2.3, §6.2); §1.1 Direction: Quan picked A+B (2026-12-06) with revisions recorded in §0 C1 (snap to the visible port), §2.3 (ring states, node borders, selection), §6 (symbol Run/Stop, half-inside ports, port names, far zoom), §6.2 (zoom-out proportions, port scale curve), C7 (slow queued spin), darker ring grey; changes 2–6 accepted the same day: C5 + §2.1 warm neutrals, §2.2 stripe removed and OKLCH class hues, §3 IBM Plex + Source Serif 4, §4.1 Lucide for actions, §8 ready to run. v0.6 — §0 craft rules C1–C16 (revise 261206); §2.3 token fix; §2.4 axis and precision rules; §5 dock, HUD, minimap; §7 Learn popover and panel; §8 shortcuts, quick insert, undo; §10 audit-ui. The visual direction (new §1.1) is chosen by Quan in T4.06r and may reopen anything visual here. v0.5 — T4.04g draft glyph set (70 glyphs) and block widget variants on the dev contact sheet; §4.2 and §6.2 list the choices Quan makes (stroke, widget variant, `Transform` port shape); §4.1 file location follows the code (path data in `canvas/glyphs/`). v0.4 — §4 glyph system marked **draft** with an owner-preferences slot (§4.0) and construction rules; §6 block widget gains semantic zoom, output sparkline, fit marker and container blocks (proposals until the Phase 4 glyph/widget step); design-tool precedence (§10). v0.3 — library choices fixed in TECH_STACK.md (this file only defines look and behaviour). v0.2 — symbols, multi-port blocks, student tooltips, jobs display, block classes.
> Philosophy: **modern, minimalist, data-first** — an instrument on warm paper (§1.1). The interface is monochrome; colour is reserved for *meaning* (block class, run state, data). If a colour does not encode information, it should not be there.

## 0. Craft rules (C1–C16)
Checked by the `audit-ui` skill (machine checks: C1–C5, C7, C9, C10, C13, C16). A rule change here comes first; never change the probe to make a screen pass.

- **C1 Hit area ≠ drawn size.** Controls (buttons, library rows, menu items, tabs, inputs): hit area ≥ 32 × 32 px. Primary action (Run): ≥ 32 px high, ≥ 40 px wide. Ports keep §6 (24 × 16 px when stacked). Grow the hit area with padding or a `relative` + `after:absolute after:-inset-*` pseudo-element, never by enlarging the icon (icons 16 px in toolbars, 20 px in the library). Hit areas never overlap; a destructive control sits ≥ 8 px and a 1 px divider away from its neighbour (C1b). A hidden hit area never moves a target: a dragged wire snaps to the **visible** port shape (its centre), measured from the shape, not from the edge or centre of the enlarged hit area (Quan, 2026-12-06). The node symbol of a computing block has a hidden hit radius around it (≥ 32 px in total), at every zoom; it grows in node px as the canvas zooms out, so it stays ≥ 32 screen px tall. *Exception, accepted by Quan 2026-12-06:* at far zoom (50 % and below) the symbol's hit area is ≥ 32 px tall but only as wide as the space between its ports (18–20 px at 50 %), because the ports keep priority for wiring; Run/Stop on hover still works there (Quan, 2026-12-06). *Exception, Quan 2027-01-02:* the names in the menu bar (File, Edit, …) are 28 px high, as in native menus; the entries of an open menu stay 32 px.
- **C2 Concentric radii.** A boxed element inside a padded rounded box uses `R_inner = R_outer − padding` (minimum 2 px). Tokens: `--radius-card` 6 px, `--radius-control` 4 px, `--radius-inner` 2 px. Cards of the block menu, the Block panel and the Right drawer are cards too: 6 px. Never the same radius on parent and child.
- **C3 Numbers.** Every number that changes or is compared uses `tabular-nums`: timers, counters, parameter values, metrics, shapes ("120 × 1,557"), axis read-outs. Timers have a fixed width (`ch`). Units after a thin space (`12 nm`, `1 650 cm⁻¹`); `×` for shapes; minus sign `−`.
- **C4 Surfaces.** Panels and nodes separate by `--surface` steps and 1 px hairlines: `--border` in general, `--chrome-divider` at the seams of the L-frame (§1.3). No line is thicker than 1 px for decoration, and no shadow is hard. Elevation has four tokens (§2.1.2): `--shadow-control` and `--shadow-solid` (buttons, fields), `--shadow-card` (cards on the L-frame), `--shadow-float` only on floating layers: popover, menu, tooltip, drag preview, refusal note, floating bar, Block panel, Right drawer. Rings (0 blur: focus, selection) and inset shadows are not elevation.
- **C5 Neutrals.** Greys come from the active theme's neutral tokens (§2.1 Day & Night ramp; §1.2 lists the two themes). No `#000000` or `#808080`, no greys outside the active theme's ramp. *Accepted by Quan, 2026-12-06 (T4.06r change 2).* Surfaces, hairlines and hover lean toward the teal accent, never toward a warm or muddy grey (Quan, 2026-12-31; this ends the ink exception of 2026-12-30).
- **C6 Colour = meaning.** As §1.2 and §2: hues only for class, state and data; never colour alone (shape, ring style or text too).
- **C7 Motion.** Tokens: `--dur-1` 120 ms (hover, press, focus), `--dur-2` 180 ms (popover, menu, tooltip enter), `--dur-3` 240 ms (panel, dock). Exit = 0.7 × enter. Enter and exit `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` (ease-out on exits too, matching `tokens.css`); on-screen movement `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)`, drawer `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)`. No bounce or overshoot. Buttons press with `active:scale-[0.98]` in `--dur-1` (a split button as one piece; none under reduced motion); never nodes or draggable rows. Chrome transitions ≤ 300 ms; longer motion only in Learn animations (`data-motion="explain"`). Under `prefers-reduced-motion` or the app's Motion: reduced setting (`:root[data-motion="reduced"]`) nothing loops or slides: state shows statically (queued ring still, progress arc still drawn); Learn animations show the end frame with step buttons. Only motion marked `data-motion="essential"` may run. Loops on the canvas are slow and linear: queued-ring dashes one turn per 4.8 s, running-edge dashes 0.6 s per 12 px; both stop under `prefers-reduced-motion`.
- **C8 Hover intent.** Library tooltip and Learn popover open after 400 ms of rest, at once on keyboard focus; close after a 150 ms grace; moving the pointer into the popover keeps it open (Radix hoverable content with its pointer grace area). A fast sweep opens nothing. Dragging an entry closes and suppresses it. `Esc` closes. One transient surface at a time.
- **C9 Cursor = what a drag will do.**
  | Where | Cursor |
  |---|---|
  | empty canvas | `default`: a drag selects (§1.3); `grab` and `grabbing` with the hand tool or Space |
  | block body | `move` |
  | port | `crosshair`; incompatible target while wiring: `not-allowed` |
  | library entry | `grab` |
  | text field | `text` |
  | dock / panel edge | `ew-resize`; drawer edge `ns-resize` |
  | buttons | `default` (desktop convention); links `pointer` |
  | disabled control | `not-allowed` |
- **C10 Layers.** z-index only from `--z-*`: canvas 0 · canvas overlays (minimap, floating bar, HUD) 10 · docked panels 20 · dock overlay 30 · popover/menu 40 · tooltip 50 · toast 60 · modal 70. A tooltip never shows while a modal is open.
- **C11 Non-modal first.** Only a destructive confirm, file dialogs, the Phase 7 Import table editor (§1.4, `plan_phase7.md` §7.1) and the Change data source dialog of a Dataset block may be modal. Learn/Docs, Block panel, Right drawer, and logs never block the canvas.
- **C12 Keyboard.** Shortcut table §8. Every shortcut is ignored while focus is in an editable field or an IME composition is active (`event.isComposing`, JA input).
- **C13 Focus.** Every focusable element shows a 2 px `--focus` ring with 2 px offset on `:focus-visible`. Never `outline: none` without a replacement; in Tailwind 4 `outline-none` also cancels a `focus-visible:outline-2` on the same element (`ui/focusRing.test.ts`).
- **C14 Optical alignment.** Triangle icons (Run, play) shift 1 px right in their box; icons in circles are centred on their visual mass, not their box.
- **C15 Scientific display.** Every axis names quantity and unit; a quantity without a unit shows its name alone (no "(1)", "(index)" or "a.u."; only an intensity in arbitrary units says so). Every chart shows the point under the pointer in a fixed top-left readout (4B), over the drawing: the sample first, then name and value with unit (`ChartReadout`). Spectral x axis: nm and Raman shift ascending; IR wavenumber (cm⁻¹) descending by convention, with "reversed" shown in the axis label; "Reverse X axis" always available. Measured, calibration, CV and test values keep fixed colours + marker shapes (§2.4). Data not from the user's project or a cited dataset is labelled "Illustrative". Show no more significant figures than the data supports (metrics default 3).
- **C16 Honest progress, stable numbers.** Progress shows only what `run.progress` / `node.progress` report; without them an indeterminate bar. No percentage or ETA is ever invented. Updating numbers cause no layout shift (CLS 0).

### 0.1 Responsive layout and scale units
Apply these CSS scale rules from the beginning of every UI step (and enforce them in Phase 7 viewport/scaling stress suites):
- **`px` — fixed hardware primitives only:** 1 px `--border` hairlines, `--radius-*` tokens, fixed action/glyph icon boxes (16 px / 20 px), and minimum hit-target floors (`≥ 32 px`). **Never** hard-code fixed `px` widths or heights on outer panels, toolbars, docks, drawers, cards, or plot canvases (e.g. a 1,200 px fixed chart width).
- **`%` / `fr` / `minmax()` / `clamp()` / `flex-1 min-w-0` + `ResizeObserver`:** containers, docked panels, drawers, and uPlot charts resize fluidly with the viewport across `800×600`, `1024×640`, `1280×800`, `1920×1080`, `2560×1440`, and `125%–200%` zoom with zero overlapping controls (C1b) and zero horizontal clipping. Electron `BrowserWindow` enforces `minWidth` / `minHeight`.
- **`rem` — root-scaling typography and spacing:** text sizes, panel padding, control gaps, and toolbar heights scale cleanly with root font size / 200% zoom (WCAG 1.4.4).
- **`em` / `ch` — component rhythm and `en`-width numeric stability:** `em` governs local icon-to-label gaps, indentation, and line-height relative to component font size; `ch` (`en`-width unit) paired with `tabular-nums` fixes the width of timers, live progress readouts, axis coordinates, and numeric metric columns so changing values and EN/JA/VI labels produce CLS 0.

## 1. Design principles
1. **Data is the hero.** Chrome stays quiet so spectra and results stand out.
2. **Colour = meaning.** Neutral greys for UI; hues only for block classes, run states and plotted data.
3. **Always show where the data is.** Pipeline state (F-02) visible at a glance.
4. **One symbol, one idea.** Every function has a distinct, recognisable symbol; the class is shown by colour, the method by the glyph.
5. **Progressive disclosure.** Defaults visible; advanced parameters behind "Advanced".
6. **Teach quietly.** Student tooltips everywhere (F-08), never blocking the expert; expert mode hides them.
7. **Calm density.** Generous whitespace on the canvas; compact, tabular density in inspectors and result tables.

### 1.1 Direction — A+B, *decided by Quan, 2026-12-06* (T4.06r)
**Pick: A+B · Instrument on warm paper** — A's grid, radii and density with B's warm palette and serif reading layer, "ok but needs revision"; Quan's revisions (2026-12-06) are applied on the A+B prototype and recorded in §0 C1, §2.3 and §6 below. Q2: the state ring and the near-zoom sparkline stay (Quan refines the ring). Changes 2–6 of the T4.06r PR **accepted by Quan, 2026-12-06**: C5 neutrals per direction (§0, §2.1), class stripe removed (§2.2), stale becomes ready to run (§2.3, §8), Lucide for UI action icons with block glyphs staying authored (§4.1), fonts bundled (§3, TECH_STACK §11).

The three directions compared, drawn on the dev contact sheet (`contact-sheet.html?direction=a|b|ab`, `&mock` for the app screen, `&theme=dark`). T4.06d builds the pick.

| | A · Swiss instrument | B · Lab notebook | A+B · Instrument on warm paper |
|---|---|---|---|
| Surfaces | cool near-white `#F7F8FA` / `#FFFFFF`, hairlines `#DCDFE4`; dark `#0E1013` / `#15181C` | warm paper `#FAF8F3` / `#FFFDF8`, `#E6E0D4`; dark "desk lamp" `#191714` / `#221F1B` | B's surfaces |
| Primary | ink `#111418` (dark `#E8EBEF`) | ink blue `#24427A` (dark `#8FA8D8`) | B's |
| Radii · density | 4 / 3 / 2 px; node padding 8, port row 20 | 6 / 4 / 2 px; node padding 12, port row 24 | 6 / 4 / 2 px; node padding 8, port row 20 |
| Type | IBM Plex Sans + Plex Mono (data only) | Plex Sans/Mono + Source Serif 4 (Noto Serif JP) on reading surfaces only | B's |
| Notebook habits | — | margin notes, dated run entries, footnoted references | B's |

A+B tokens (light / dark; prototype `directions.css`): `--bg` `#FAF8F3` / `#191714` · `--surface` `#FFFDF8` / `#221F1B` · `--surface-2` `#F3EFE6` / `#2C2823` · `--border` `#E6E0D4` / `#3B362F` · `--node-border` `#D6CEBF` / `#4E483F` · `--node-border-done` `#C9C0B0` / `#5A5348` · `--node-border-selected` `#6E675C` / `#A89F90` · `--state-ring` `#BCB3A2` / `#625B50` (2.0:1 / 2.4:1 on `--surface`, 1.3:1 / 1.4:1 against `--node-border`: barely darker than the border, Quan 2026-12-06; contrast exception §2.3) · `--text` `#1F1D1A` / `#EEE9DF` · `--text-muted` `#6E675C` / `#A89F90` · `--primary` and `--focus` `#24427A` / `#8FA8D8` · `--state-error` `#B8322A` / `#E0675D` · `--state-warning` `#A86F12` / `#E0A548` · radii 6 / 4 / 2 px (`--radius-card` / `-control` / `-inner`) · node padding 8 px, port row 20 px.

Shared by all three: no class stripe (class = glyph tint, 10 hues at equal OKLCH lightness: L 0.55 / C 0.125 light, L 0.76 / C 0.115 dark); mono only for numbers and identifiers; drawn action icons (no Unicode ▶ ■ !); glass only on canvas overlays (minimap, progress pill, selection bar), without drop shadow; ring states as §2.3 (revised by Quan, 2026-12-06); stale is never red. New fonts need a TECH_STACK §11 row.

## 2. Colour palette

### 1.2 Themes — *decided by Quan, 2026-12-06; two themes since Phase 7 (§1.3)*
Two themes, Day and Night, with the same token names, chosen in Settings only (or with View → theme in the menu; Quan, 2026-12-30); first start follows the OS (T4.06h).
| Theme | Light/dark | Shown as |
|---|---|---|
| daylight | light | Day |
| moonlight | dark | Night |
Components read tokens only. Contrast is checked per theme (`app/renderer/src/ui/tokens.test.ts`).
*Built:* `data-theme="daylight|moonlight"` on the root; values in `app/renderer/src/ui/tokens.css`. The retired names `golden-hour` and `campfire` are read as `daylight` and `moonlight`. The choice is kept on this machine (renderer storage) and the window chrome follows it.

### 1.3 Phase 7 Color Principle & Visual Reset Criteria
*Added 2026-12-20; finalized 2026-12-22 (`plan_phase7.md` §1–§11, §14.2).* Apply these rules across Stages 0 and 3–10:
- **Two themes (Day and Night):** Built from Daylight and Moonlight (retiring Golden Hour and Campfire). Circular theme transition (250 ms via `document.startViewTransition`, redrawing canvas plots first; 150 ms fade under `prefers-reduced-motion`).
- **60-30-10 balance & WCAG AA:** 60% calm neutral canvas (`--bg`), 30% distinctly stepped surfaces (`--surface`, `--surface-2`), 10% restrained brand accent. Text `>= 4.5:1`; hover, pressed, selected, focus, and UI controls `>= 3.0:1` (retiring the v0.7 `2.0:1` ring contrast waiver).
- **Phase 7 Window & Canvas layout (superseding §5, §6, §8 in Stages 3–8):**
  - Full menu bar + simplified top bar (`Import data`, `Open`, `Save`, Project name, one `Auto | Run` control (`Run` turns into `Stop`), `Export`, `CPU · RAM`, `Settings`, which has Day and Night), morphing pipeline tabs (beUI MIT reference), left Block menu (search on top; every section is a flat card with its own Lucide icon, name, count and fold chevron in the header; every row the 20 px glyph of the block in its class tint; Groups is such a section, after Model, because a group holds preprocessing, selection or model blocks; Quan, 2026-12-25), floating Right drawer (`Data`, `Results` + `Compare models`, `Docs`, `Problems`, `Suggestions`), bottom-centre side-by-side **Block panel** (settings beside live preview/result), and free canvas **Notes** (text box + arrow). Guided mode, Predict mode, and bottom drawer are retired.
  - **L-frame (Canvas A, by day L1) — TopBar + MenuBar + Block Library + tab strip** *(Quan, 2027-01-01 and 2027-01-02)*: the frame has a neutral fill of its own, `--chrome-bg`, round a clean paper canvas (`--bg`), so two whites never touch. `--chrome-bg` is for bars only and never lies inside content: panels, drawers, windows and tables are white, and lines and small steps part them. The white (Night: charcoal) cards stand out by their `--node-border`; the dots of the canvas are `--canvas-dot` (16 px apart, at least 1.6:1). A 1 px `--chrome-divider` (≥ 3:1 on every surface) parts the ribbon from the tabs, the block menu from the canvas, and the tabs from the canvas, where it runs round the notch of the active tab. There is no line between the menu row and the ribbon: they share one ground.
    - Buttons and the search field: `--surface`, 1 px `--border`, 4 px corners, `--shadow-control`; `--hover` and a `--node-border` line under the pointer. Import data is filled with `--import-action`, with `--shadow-solid`; `Auto | Run` is a tray let into the bar (§5). Menu names, CPU and RAM are flat text until `--hover`.
    - Section: a card (6 px corners, `--border`, `--shadow-card`) under a header filled with its `--banner-*` colour: white icon, name and chevron, count in a translucent dark pill; white on every `--banner-*` is ≥ 4.5:1 (`ui/tokens.test.ts`). The header darkens by 12 % under the pointer; its focus ring is white and inside. A folded card is its header alone.
    - Row: no lines between rows. Under the pointer or with the keyboard focus it has the `--hover` tint, 4 px corners, inside the 4 px padding of the card. Rows are dragged, so they have no press (C7).
  - **Floating cards — Block panel + Right drawer** *(Quan, 2026-12-31; keeps the compact rows of Config D)*: the open cards and the closed icon strip of the drawer are `--surface` with a 1 px `--border`, 6 px corners and `--shadow-float`; the header of the panel and the tab bar of the drawer are one step back (`--surface-2` at 75 %) above a 1 px `--border`. A pop-out window has the frame of the system and none of this.
  - **Canvas interaction:** Left-drag selects; pan with middle button, Space+drag, hand tool, or trackpad two-finger; pinch zooms.
  - **Node card & one arc:** `136 × 68 px` card (`15 px` corner radius, pills `8 px` radius, superseding §0 C2 `4 px` block radius), 24 px icon + centred full name inside, flat 1 px border, zero icon ring. One smooth arc (`6 px` outside card, `24 px` hit width at every zoom) per side with centred `7.8 px` dots and solid `1.6 px` wires that pass behind block cards (Quan, 2026-12-25; retiring `PortShape.tsx` shapes). Hovering the icon turns it into Play; clicking the card folds/opens pills. **DC-16 update (v1.0):** a quiet floating target micro-tag (`Y: octane`) may sit beneath model cards, and Split test consumers carry a `"Test part"` chip; stacked pills stay only on Validation and nodes inside Best of groups.
  - **Four status states (superseding §2.3 icon rings):** `Running` (3 px clockwise filling node outline on manual runs only; auto-run dims the logo quietly), `Wait for Run` (blue play badge), `Warning` (amber triangle badge), `Locked` (red lock badge with actionable text). Finished/normal nodes have no mark; never-run nodes have a pale icon.
  - **Motion:** Chrome transitions `<= 300 ms`, no bounce/overshoot, zero animation on keyboard-initiated actions, curves `cubic-bezier(0.23,1,0.32,1)` (ease-out, enters and exits), `cubic-bezier(0.32,0.72,0,1)` (drawer), `cubic-bezier(0.77,0,0.175,1)` (on-screen movement).
- **Prototype gate (`plan_phase7.md` §14.2):** All visible UI changes go into one single interactive `app-prototype.html` and receive Quan's explicit approval before Stage 3–10 `ui/` code begins.

### 2.1 Neutrals (UI chrome) — Phase 7 Day & Night
*Supersedes the A+B warm ramp (Quan, 2026-12-20; `plan_phase7.md` §1–§11; `app/renderer/src/ui/tokens.css`).* Same token names in both themes; contrast checked per theme (`ui/tokens.test.ts`).
| Token | Day (`daylight`) | Night (`moonlight`) | Use |
|---|---|---|---|
| `--chrome-bg` | `#F3F4F6` | `#16181E` | The bars of the L-frame (§1.3), never inside content |
| `--bg` | `#FBFCFD` | `#0C0D10` | App background, canvas, the active tab |
| `--surface` | `#FFFFFF` | `#1A1D23` | Panels, blocks, cards, controls |
| `--surface-2` | `#F8F9FA` | `#16181E` | Resting fills inside content: table headings, help boxes |
| `--stripe` | `#FAFBFC` | `#1D1D21` | Every other row of a table or list |
| `--hover` | `#E6F2F4` | `#212A2E` | Pointer hover (§2.1.1) |
| `--selected` | `#DFF0F2` | `#1A3338` | Chosen or open item (§2.1.1) |
| `--border` | `#D2D7DE` | `#353B46` | Hairlines (1 px) |
| `--chrome-divider` | `#64748B` | `#64748B` | The seams of the L-frame (§1.3) |
| `--canvas-dot` | `#C2C9D1` | `#353A43` | Dots of the canvas |
| `--node-border` | `#BCC4CE` | `#434B58` | Block node border (§2.3 for state and selection borders) |
| `--text` | `#18181B` | `#F4F4F5` | Primary text |
| `--text-muted` | `#52525B` | `#A1A1AA` | Labels, secondary text |
| `--primary` | `#0F6E7A` | `#3FB2BE` | Primary buttons, running arc (teal accent) |
| `--import-action`, `-fg` | `#0369A1`, `#FFFFFF` | `#38BDF8`, `#09090B` | Import data as a filled button (§5), brighter than the Data class (§2.2) |
| `--run-tray`, `-border` | `#ECEFF2`, `#8A99A3` | `#111318`, `#525A68` | Tray of `Auto \| Run` (§5) |
| `--run-card`, `-border` | `#FFFFFF`, `#C3CED5` | `#252832`, `#4A5162` | Raised card in the tray |
| `--run-active-fg` | `#0F6E7A` | `#4FD1DF` | Text and icon on that card |
| `--segment-track`, `-pill`, `-line` | `#F3F4F6`, `#FFFFFF`, `#D4D4D8` | `#111318`, `#2C313C`, `#353B46` | Segmented control (§6.3): track, raised pill, line between two choices |
| `--run-badge` | black 24 % | black 20 % | Ground of the number of waiting nodes |
| `--focus` | `#0F6E7A` | `#3FB2BE` | Focus ring only (selection uses `--node-border-selected`, §2.3) |

#### 2.1.1 Hover and selected
*Added 2026-12-29 (T7.12 cp4).* What lies under the pointer uses `--hover`, what is chosen or open uses `--selected`: a breath of the accent, never a grey on white. `--surface-2` is only a resting fill (table headings, help boxes). Both keep `--text`, `--text-muted`, `--primary` and `--state-error` at ≥ 4.5:1 (`ui/tokens.test.ts`). An outline button also darkens its hairline; a filled button mixes 12 % of `--text` into its colour instead of fading. In a menu the entry under the pointer has the tint alone; the focus ring is for the keyboard.

#### 2.1.2 Elevation
*Added 2026-12-31 (Modern Flat).* Shadows are soft, small and neutral-blue by day; at night a thin light edge does most of the work. Values in `ui/tokens.css`.
| Token | On |
|---|---|
| `--shadow-control` | outline buttons, the search field, the progress pill: 1 px lift and a light top edge |
| `--shadow-solid` | filled buttons (Import data): the same lift, a fainter top edge that does not wash out the colour |
| `--shadow-card` | section cards of the block menu |
| `--shadow-float` | everything that floats (C4) |

### 2.2 Block classes (glyph tint only — never a stripe or a block fill)
*Glyphs D, locked by Quan, 2027-01-01 (replaces the brighter tints of 2026-12-06; `app/renderer/src/ui/tokens.css`).* There is no class stripe; class = the glyph's tint. The tints are muted jewel tones, one hue for each section of the block menu, so a section and its blocks on the canvas have the same colour: by day `--banner-*` and `--block-*` are one value, at night the glyph is the same hue, lifted for charcoal. Glyphs are ≥ 5:1 on `--surface`, and ≥ 3:1 while pale (never run).
| Class | Day (`--block-*` = `--banner-*`) | Night glyph (`--block-*`) | Night header (`--banner-*`) |
|---|---|---|---|
| Data | `#204E70` | `#78A4C7` | `#24435B` |
| Explore | `#50416D` | `#A495C4` | `#443959` |
| Preprocess | `#1A573E` | `#76AC92` | `#214937` |
| Split | `#644216` | `#BB976E` | `#523A1D` |
| Validate (`-validation`) | `#025461` | `#69AAB8` | `#144751` |
| Select | `#69384F` | `#C18DA4` | `#563343` |
| Model | `#3D4773` | `#909CCB` | `#363E5D` |
| Groups | `#444B53` | `#979FA8` | `#3B4046` |
| Statistics | `#375429` | `#8BA97D` | `#324629` |
| Plot | `#6C3B2A` | `#C5907E` | `#593529` |
| Transfer (reserved) | `#744332` | `#C99684` | `#5E382B` |
| Imaging (reserved) | `#185461` | `#6BAAB7` | `#174852` |
| Deploy & Report (reserved) | `#4A5058` | `#9CA3AC` | `#3E434A` |

> No more hues than these. Equal lightness makes some pairs collapse under colour-vision deficiency (R92 a), so class is always also shown by the glyph, the library group and the tooltip, never by colour alone. Final class names follow the card-sort study (S2). Block-menu section headers use their `--banner-*` colour with white text (§1.3).

### 2.3 Run states (F-02)
*Since Phase 7 (§1.3, `plan_phase7.md` §6.2, §6.4; `app/renderer/src/canvas/BlockWidget.tsx`). This replaces the state ring of T4.06r: the symbol has no ring.* A state is never carried by colour alone: it has a shape (outline, badge icon) and a text (C6).
| State | On the block card | Symbol on hover |
|---|---|---|
| never run, no result | pale symbol | Run |
| done | no mark | Run |
| running (manual run) | 3 px outline filling clockwise in `--focus`; queued shows only the pale track. An auto-run dims the symbol quietly, with no outline | Stop |
| waits for Run | blue play badge, which runs the block | Run |
| check this result | amber triangle badge | Run |
| locked (cannot run, or the run failed) | red lock badge whose text says why and what to do | — |

At most one badge: Locked, else Wait for Run, else Warning; none while running. Stale is never red. Selected: a thicker border in `--node-border-selected`, no `--focus` colour; a click on the empty canvas returns it to normal. Only computing blocks get the hover action (not Dataset).

**Check this result** (display rule, not a node state): a node whose run sent warnings the user should verify (§3 `log` events, level `warning`, with its `node_id`) shows the warning badge with the name "Check this result" (`canvas.check_result`). No new state, API field or accept action (decided by Quan, 2026-12-05; wired in T4.06b).

### 2.4 Data visualisation
- Continuous Y: sequential perceptually-uniform map (viridis-family). Classes: ≤ 8 colourblind-safe categorical colours.
- Calibration / CV / test sets: fixed semantic colours plus distinct marker shapes across all plots.
- A plot that colours by a variable offers its palettes beside "Colour by"; a continuous variable offers only colour ramps. Only palettes that are safe for colour-blind readers may say so (Tableau 10 is not).
- Plots inherit `--surface` background and `--border` gridlines; no chart junk.
- Readout: **4B** fixed top-left readout (`ChartReadout`, §0 C15).
- Region-selection blocks use the **4C region brush** on the plot; other plot strips and spectrum edges keep their bars.
- Many spectra: above 500 lines the viewer switches to density mode (DATA_MODEL.md §2.8) and shows mean ± SD plus selected spectra.
- Publication export presets (single/double column width, vector, 300/600 DPI).
- Axes, units, spectral axis direction, "Illustrative" labels and significant figures: §0 C15.
- Peek sparkline: mean output, decimated to ≤ 120 points; per-type peeks (explained variance bars, predicted vs reference) are added with each block in Phase 6.

## 3. Typography
*Three sizes, locked by Quan, 2027-01-02 (replaces the 11–20 px scale of Font T1 and its exception of 2026-12-10).* Sizes 1 px apart look like a mistake. A size goes with a role, never with the room that is left; weight and colour do the rest. `ui/recurringMistakes.test.ts` refuses any other size.
| Size | Tailwind | For |
|---|---|---|
| **12 px** | `text-xs` | Controls and details: buttons, menus, the block menu, tabs, segments, node names and their notation, units, badges, tooltips, cells of tables |
| **14 px** | `text-sm` | Names and text to read: names of settings, search, text and number fields, section titles, titles of small windows, Learn and Docs |
| **16 px** | `text-base` | Titles: the Block panel, the start screen, a page of Docs; the one number a number card is about |

Not in this scale: text inside a figure, which has the size set for print, and formulas.

*Font T1 (Quan, 2027-01-01): Inter everywhere.* Fonts bundled locally (TECH_STACK §1.5; no web fonts). Inter and IBM Plex Mono load at the start; IBM Plex Sans JP only in Japanese (`i18n/index.ts`), Source Serif 4 with the first figure that uses it (`plots/figureStyle.ts`).
| Role | Font | Weight and setting |
|---|---|---|
| UI text, node names | **Inter** (variable, `--font-ui`) | 400–500; what is chosen or heads a group 600 |
| Headings (`h1`–`h3` above 12 px, `.font-display`) | **Inter** (`--font-display`) | 600, letter spacing −0.015 em; never negative at 12 px |
| Numbers in tables, parameters, read-outs | **Inter** with `tabular-nums` (`--font-numbers`; `.font-numbers`, or `font-mono` with `tabular-nums`), so columns line up | 400 |
| Paths, file and column names, code | **IBM Plex Mono** (`font-mono`); never for prose | 400 |
| Reading surfaces (Learn, Docs) | **Inter** (`font-read`), so a tab never jumps from sans to serif | 400, line height 1.55–1.6 |
| The "Serif" font of figures only | **Source Serif 4** (`--font-read`) | as set in the figure |
| Japanese / Vietnamese / Chinese | **IBM Plex Sans JP** behind Inter; Vietnamese from Inter's own subset; Chinese the face of the system | same scale |

Density: Compact is the default Quan chose (2026-12-30; `settings/appSettings.ts` defaults to `compact`, with `comfortable` selectable in Settings → Appearance).

Spacing unit 4px. Radius 6 px (cards), 4 px (controls), 2 px inner (§0 C2). Elevation: §0 C4 and §2.1.2. Numbers: §0 C3.

## 4. Symbol (glyph) system — *draft*
> **Draft** until Quan fills §4.0 and approves the glyph set in the Phase 4 glyph-set step (TASKS.md T4.04g, 👤). Until then Claude Code uses these rules for placeholders only and does not freeze glyphs.

### 4.0 Owner preferences (Quan)
<!-- Quan adds his taste here: style references, likes/dislikes, stroke weight, level of detail, metaphors to use or avoid. Example sketch shown in planning chat 2026-11-23: SNV, Savitzky–Golay, PLS, Kennard–Stone, PDS as 24 px outline glyphs. -->
- (not yet given)

### 4.1 Construction rules (default until §4.0 says otherwise)
- **Grid:** 24 × 24 px, 2 px padding, 1.5 px stroke, round caps and joins, outline only (fills only for small data dots). Matches **Lucide** (`lucide-react`), used for every UI action icon (Run, Stop, toolbar, menus; accepted by Quan, 2026-12-06, T4.06r change 5), so base and custom glyphs read as one set. Block glyphs stay authored. No Unicode characters as icons.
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
│ Title bar: logo · project name · save state · window buttons  │
│ File  Edit  View  Node  Run  Window  Help                     │
│ [Import data] [Open] [Save & Export]  ● progress  [Auto|Run]  CPU RAM  ⚙ │
├───────────┬───────────────────────────────────────────────────┤
│ Search    │ [Pipeline 1] [Transfer] [+] [⌄]                   │
│ Block     ├───────────────────────────────────┬───────────────┤
│ menu,     │  Canvas                           │ Right drawer: │
│ grouped   │  [Data]→[SNV]→[PLS]→[Validation]  │ Data, Results,│
│ by class  │                                   │ Docs, Problems│
│           │  ┌─ Block panel ──────────────┐   └───────────────┤
│           │  │ settings │ preview, result │                   │
│           │  └──────────┴─────────────────┘                   │
│           │ [zoom, fit, tidy, hand, notes]          [minimap] │
└───────────┴───────────────────────────────────────────────────┘
```
- **Title bar, menu bar, ribbon** (Quan, 2026-12-25), from the top: (1) the accent bar is the window's own title bar: logo and app name left, project name and save state in the middle, the system's own window buttons right (macOS: left); it drags the window; pop-out windows keep the system frame. (2) File, Edit, View, Node, Run, Window, Help, drawn by the page from the one menu in `main/menu.ts` (macOS: the menu at the top of the screen). (3) The ribbon: Import data, Open, Save & Export; the progress pill; `Auto | Run`, CPU and RAM, Settings. Rows 2 and 3 share the ground `--chrome-bg`, with no line between them and nothing drawn behind them: the beam and the prism are gone (Quan, 2027-01-02). The ribbon wraps to a second row in a narrow window; it never cuts a button off. The same action has the same name in a menu, the ribbon and a context menu. Import data is always filled with `--import-action`, a crisp blue of its own, as on the start screen (Quan, 2027-01-01). **Run B1** (Quan, 2027-01-01; `jobs/ExecutionToolbar.tsx`): Auto (`RefreshCw`) and Run are two segments in a recessed tray: 32 px high, 8 px corners, `--run-tray` with a `--run-tray-border` line, 2 px padding and gap, no line between them; segments have 6 px corners and 600 text in every state. Auto is a raised card (`--run-card`, `--run-active-fg`) while Auto-run is on, else flat. Run is solid `--primary` with a number while nodes wait for it: never run or out of date, not locked, and left by Auto-run. With none waiting it is the raised card while Auto-run is off, and flat while it is on. While something runs, Run is Stop, filled with ink (`--text`), never red: red is for errors, and Auto-run shows Stop after every edit (2026-12-28). When stopped, the ribbon uses the **5B morphing ribbon pill** ("Stopped · Auto-run off") in place so nothing moves or covers the canvas; 1 px `--border` lines part its buttons. A click on the project name renames it or shows its folder.
- **CPU and RAM** are quiet text without a border; only memory above 90 % stands out. A click shows the details, the CPU cores to use and the runs.
- **Block panel** (Stage 6.1, `plan_phase7.md` §8): double-click or Enter opens one bottom-centre panel showing settings and live result/preview side by side (in a narrow, low window one at a time, with a header button to the other); follows the selected node while open; primary (`essential`) settings above "More settings"; a setting whose values are in the data (sample, group, value, column, position, range) is picked from the data at the input, never typed (`panel/pickers/`; only the user's own words are typed); the right half has one title, "Live preview" or "Last result"; "?" opens Docs; Expand enlarges or pops out into a separate window; the edges and corners of the panel and the line between its halves can be dragged. Configuration panel: **3B** Flat tabs with an inline expandable help hint and compact rows (**Config D**, Quan, 2026-12-30), on the floating card of §1.3.
- **Setting row** (Quan, 2026-12-25; compact rows of Config D, 2026-12-30; `panel/FieldRow.tsx`, `panel/NumberControls.tsx`): one line with the name, "?" (opens the hint in place, below the line), the "Tune" chip (24 px drawn, 32 px to hit) and one control, aligned right (§6.3). The name keeps 8 rem; a control that does not fit beside it (long VI or JA names) wraps below. Reset is one button for the whole panel. A slider spans the usual values for the data at the input (`panel/numberRanges.ts`; factors where values spread over decades), with its two ends below. A typed value beyond the slider is kept; what the data cannot give is said under the control.
- **Right drawer** (Stage 6.2 & 6.4, `plan_phase7.md` §9): floating card on the right edge with a **3B** shared-indicator tab bar for **Data | Results | Docs | Problems** (closed = short icon strip; default height 55–85 % of canvas, draggable between 25 % and 85 %; never moves the blocks). The card and the closed strip are floating cards of §1.3 (Quan, 2026-12-31). Opening it over the selected block pans the view just enough to clear that block (instant under reduced motion). Data and Results tabs can pop out into separate windows; closing a pop-out window puts its tab back. Its button to open and close is `ui/SidebarToggle`, for every drawer and sidebar (2027-01-02).
- **Pop-out windows** (Quan, 2027-01-02; `panel/PopoutShell.tsx`): the header has **Dock back**, in words, which returns the content to the main window, and **×**, which closes the window. Search, sort, zoom, colours and open rows are the same after a pop-out, a Dock back and a change of tab (`state/viewState.ts`).
- **Copy and Pop out** (Quan, 2027-01-02; `viewers/ElementActions.tsx`): every figure, plot, table and number card has the same two buttons. Copy gives a picture at twice the size, or the columns of a table.
- **Canvas tabs** above the canvas, one per pipeline of the project (T4.06g).
- **Node menu** (Quan, 2027-01-02; `library/BlockLibrary.tsx`): 252 px wide, so that "Baseline correction" and 77 of the 86 English names take one line; below a window of 1,050 px it shrinks to 208 px. A longer name takes two lines of equal length.
- Canvas controls (zoom, fit, tidy up, hand tool, minimap, notes) bottom left, minimap bottom right (layer §0 C10).
- Empty state: the start card with Import data, the example datasets and recent projects. A first start shows no recent projects, and a deleted folder leaves the list (`state/recents.ts`).
- **Import data** (Stage 5, `plan_phase7.md` §7.1–§7.4; modal exception in §0 C11): a centred, fluid modal window inside the canvas (leaving the block menu visible at `>= 1,000 px`, Esc closes and returns focus to opener). Shows file list with reading progress/Cancel/Retry/Remove, summary line, reading-rule guesses (orientation, decimal, delimiter, encoding), multi-sheet Excel selection, Stack/Join toggle, overlapping spectral ranges, each one line that reads as the axis does (first value with − and +, slider, last value with − and +, unit; no number twice, so an automatic name stays a placeholder), and a table-is-the-editor preview (first 10–20 rows, folded spectral sparklines, no unit/signal-type question). Each column heading has a 2 px line on top, its name, its **data type** and below that its **role** (Quan, 2026-12-30). Data types have a monochrome glyph and no colour: Numerical, Ordinal, Categorical (yes/no too), Text, Date / Time; a small `Auto` stands beside the name while the type is the detected one, and just goes away when the user picks another. Roles have a 24 × 19 px chip: only Feature `X`, Target `Y` and Factor, a 2 × 2 grid, have a hue; Replicate `×n`, Sample ID `ID`, Metadata `i` and Skip `—` are greys, Skip the lightest (`--role-*`). Glyph and chip share one 24 px slot, so type and role text start at the same pixel. A skipped column is grey from its line to its last cell. Import fills empty Dataset blocks or adds Dataset block(s) in a column.
- **Validation metrics** (T5.05c): the result viewer (Results tab, Block panel) lists the metrics of a `Results` output, prediction error first, with the significant figures of the settings (default 4) and their trailing zeros (`0.2000` beside `0.2024`), the Y unit where the value has one, and a note when the numbers may be out of date.
- **Validation block (v1.0):** **4C** compact stacked chips.
- **Refused action** (T5.05c): why Run (or a tab action) was refused is shown in full in a bar under the top bar, with Dismiss; for a pipeline problem it names the block and the input.
- **Runs** (under CPU and RAM): name, then "Done in 5 s", "Failed" with the reason, or "5 of 10, about 41 s left" with a bar and Stop.

## 6. Components (libraries and versions: TECH_STACK.md §1.5)
- **Slider** (`ui/Slider.tsx`, the only one; 2026-12-29; v1.0 variants): 4 px track filled up to the thumb, 32 px to hit, − and + at its sides on the line of the track; the value is shown once, its ends below. **Ruler & Diamond** on the Import Feature range; **Capsule Handle** everywhere else; both use **Spring Detent** motion (thumb grows 10 % on hover and 15 % while held). The strip under a plot (`PlotRangeSlider`) and the spectrum pickers share the capsule thumb and spring settle; region-selection blocks use the **4C region brush** (§2.4).
- **Block card anatomy (v1.5, §1.3):** `136 × 68 px` card (`15 px` radius, flat 1 px border), 24 px glyph in its class tint and the full name below it, which wraps inside the card. "Baseline" for Baseline correction says nothing, so only acronyms that every chemometrician knows (PLS, SNV, VIP) stand for a name (Quan, 2027-01-02).
- **Short notation** (Quan, 2027-01-02; `canvas/cardSummary.ts`): at most three settings as symbols (`ALS, λ = 10⁶, p = 0.01`) in 12 px, outside the card: below it, or above it when the node has pills below. No defaults that nobody cares about.
- **Look of a card:** No class stripe and no state ring; `fitted = true` keeps the quiet tooltip note "refits on training rows". The symbol of a computing block is a button: on hover it becomes Run, or Stop while running (§2.3). Clicking the card folds/opens its pills; double-click or Enter opens the Block panel.
- **Pills and tags:** parameter and test pills sit under the card and open by hover intent or a click (PillNodeShell); DC-16 allows a quiet floating target micro-tag (`Y: octane`) beneath model cards and a `"Test part"` chip on Split test consumers (§1.3).
- **Port names:** the `port_id` has general words where the block is not spectral-specific: model inputs, splits and CV use `x` and `y`; data sources `x`, `y` or `data`; only spectral preprocessing keeps `spectra` (Quan, 2026-12-06). What the user reads (tip of a wire, Edit links, port picker) says what this node takes or gives: Spectra, Features & target, Grouped samples, Predictions, Model (Quan, 2027-01-02; `portLabel` in `canvas/connection.ts`).
- **Ports and arcs (v1.0, supersedes port shapes):** one smooth arc per side (`6 px` outside the card, `24 px` grab width up to `38` canvas px) with centred `7.8 px` dots (radius `3.9 px`). Each dot is the connection handle; its hit zone stays ≥ 24 × 16 screen px at every zoom and never overlaps a neighbour (§0 C1). The handle snaps to the nearest compatible dot. Wired dots are filled (`--text-muted`, or `--focus` while a compatible target is hovered); unwired dots are outlined. Hover shows the port name and type. Required inputs that are missing are reported by the Locked state with actionable text (§2.3).
- **Edges:** solid `1.6 px` wires in neutral tint, drawn behind cards; hover shows the port name when a block has more than one output; a refused drop explains why at the pointer.
- **Block panel (Stage 6.1):** bottom-centre panel with settings beside the live preview/last result (one at a time in a narrow, low window); follows the selected node; primary (`essential`) settings above "More settings"; settings whose values are in the data are picked from the data at the input; 3B flat tabs with an inline expandable help hint; "?" opens Docs; Expand enlarges or pops out; optional custom panel for special blocks (ARCHITECTURE.md ADR-005).
- **Leakage-safe badge (F-42):** green-outline chip on validation blocks; amber with explanation if unsafe.

### 6.1 Semantic zoom and card states (v1.0, §1.3)
- **Zoom tiers** (`app/renderer/src/canvas/cardLook.ts`): the glyph, the full name and the badge show at every zoom; the short notation beside the card from `0.55` on. The older Chip circle / Chip pill / Stripe proposal is retired.
- **Status by badge, never by ring or fill** (§2.3): Running arc on manual runs, Wait for Run play badge, Warning triangle, Locked red lock with text; finished and never-run nodes carry no badge. Progress always comes from `run.progress` / `node.progress` (C16).
- **Groups and notes** (§1.3, pipeline format v3): executable groups (`best_of`, `one_of`, `all_of`) and visual frames are real pipeline structures; free canvas notes (text and arrow) are edited in place. The old preview-only frame and fitted-notch/sparkline sketch are retired.

### 6.2 Block card geometry (v1.0, `app/renderer/src/canvas/nodeGeometry.ts`)
- **Card:** `136 × 68 px` with `15 px` corner radius; flat 1 px border (`--node-border`, `--node-border-done` on done, `--node-border-selected` when selected). The card outline doubles as the manual-run progress arc; no class edge.
- **Arcs and dots:** arcs sit `6 px` outside the card corners and sides; dots have radius `3.9 px` (`7.8 px` diameter) spaced `14 px` at most along the arc, staying within the central 76 % of the arc. Dots glide to new positions when ports fold (180 ms `--ease-out`, none under reduced motion).
- **Wires:** solid `1.6 px` paths behind cards; the last/first `14 px` at each dot is not clickable so the dot starts a new wire. Hover/label behaviour follows §6.
- **Zoom:** every part scales with the canvas; the four status badges, port dots and angles stay proportional at every zoom.

### 6.3 Which control a setting gets
*Rule of 6, locked by Quan, 2027-01-02 (`panel/numberRanges.ts`, `panel/NumberControls.tsx`).* A setting has one control, never two for the same number. Tune changes that control in place (`validation/TryValuesEditor.tsx`).
| Setting | Control | With Tune on |
|---|---|---|
| Yes or no | Switch | Off and On to tick |
| 2–4 choices | Segmented control, or a dropdown where they do not fit on one line | Choices to tick |
| 5 choices or more | Dropdown (`ui/Select`) | Choices to tick |
| Small whole number (folds, neighbours, polynomial degree) | Stepper `− value +` | Numbers to tick, and a box for one more |
| Number with a usual range | Slider with − and +; a click on the value lets you type it | Two thumbs, with From, To and Step; a range by factors stops at powers of ten; a list of your own values instead |
| Number without a usual range (random seed, offset) | Number box | From, To and Step; the seed is not tuned |

- **Segmented control S3:** a track without a border and a raised pill that glides to the choice in 180 ms (at once with the keyboard and with reduced motion); thin lines part the other choices and fade beside the pill. It never wraps.
- **Tune starts empty.** Nothing is ticked for the user. A method that is ticked shows its own settings as a group, in the order of the list. Tune off and on again, or a method unticked and ticked again, brings the values back; only Clear forgets them.
- **Number box:** Enter or a click elsewhere takes the value; Esc or a wrong text brings the old one back. − and + repeat while they are held (`ui/useHoldRepeat.ts`), and the whole hold is one undo step.
- A setting whose values are in the data (columns, samples, ranges of the axis) is picked from the data instead (§5).

## 7. Student tooltips (F-08)
- Trigger: hover or keyboard focus, 400 ms delay; never on touch-and-hold of the canvas.
- Content: ≤ 2 sentences — *what it does* + *when to use it*; optional typical value ("Window 11–21 points is common for NIR").
- "Learn more" opens the **Learn popover → Docs tab** (below).
- Style: `--surface` card, `--border`, 12px Inter, max width 280px, no colour except a class-tinted glyph.
- Settings → "Show tooltips" (default on); "All settings…" hides them in expert use.
- All tooltip text in EN/JA/VI/ZH; stored as i18n keys referenced by the block definition, not hard-coded in components. EN source text is edited with ux-copy and Humanizer.
- **Learn popover** (blocks with Learn content; others keep the plain tooltip): opens by hover intent (§0 C8); width `min(20rem, calc(100vw - 1rem))`; 2A origin-aware scale+fade at 180 ms `--ease-out`, instant on keyboard focus and reduced motion. Content order: title · class · one sentence · *animation slot (Quan's design; hidden while empty)* · one practical use · "Learn more".
- **Docs tab** in the Right drawer (§5) is a documentation browser: an index of all pages grouped by family with search across EN/JA/VI/ZH, family "which one should I use?" pages, one page per method, Back/Forward (also Alt+Left/Right) and All pages. A method page's sections, in this order, **unnumbered** (Taste Skill bans decorative section numbers): *Animation* (*Quan's design; hidden while empty*) → *What it does* → *When to use it* → *What each setting changes* (the visible label, the effect, and the default, bounds and unit from the schema) → *Watch out* → *Formula* (KaTeX, every symbol defined) → *References* (from the block's `references` only, F-75; never invented), the last two folded away. The effect text is also the tooltip of the setting's label in the block panel (`params.<id>.tip`): at most 2 sentences. There is no Intuition section. Opening it never changes viewport, zoom or selection (§0 C11).
- Learn content lives in the renderer (`app/renderer/src/learn/`), i18n namespace `learn`; it loads lazily per block.

### 7.1 Learn animations — reserved for Quan
Style reference: 3Blue1Brown. The contract is `LearnAnimation` in `app/renderer/src/learn/types.ts` (T4.10b). Nothing is drawn until Quan supplies a design: no placeholder art, no stock motion, no empty box. When animations exist, they run inside `data-motion="explain"` (§0 C7) and any demo takes its numbers from the real `vibechem_core` blocks (fixture script), never from maths re-implemented in TypeScript. Data not from the user's project or a cited dataset is labelled "Illustrative".

## 8. Interaction patterns
- Drag from library → canvas; drop on an edge to insert between blocks. A click or Enter on a library entry also adds the block (no dragging needed, T4.05).
- Drag from an output port to start a connection; compatible input ports highlight, incompatible ones dim.
- Invalid connections refused with a tooltip explaining why.
- Parameter edits mark downstream blocks `stale` (F-04); light blocks re-run at once, heavy blocks show the calm **ready to run** look (§2.3), never red. Run recomputes only stale blocks, running independent branches in parallel. *Accepted by Quan, 2026-12-06 (T4.06r change 4).*
- Long jobs show progress on the block, in the Jobs tab and in the top-bar core indicator; cancellable.
- Engine restart (F-84): non-blocking banner "Engine restarted — your project is safe".
- Selection (React Flow defaults, T4.06c): click selects a block · `Ctrl` (macOS `⌘`)+click adds or removes one · `Shift`+drag on the empty canvas selects the blocks wholly inside the box · dragging a selected block moves all of them · `Enter` selects a focused block, arrow keys move the selection, `Esc` unselects the focused block.
- Keyboard (§0 C12: ignored in editable fields and during IME composition):

  | Keys | Action |
  |---|---|
  | `/` | focus library search |
  | `Ctrl/⌘+K` | command palette (add block, run, fit, open Learn) |
  | double-click empty canvas · drop a wire on empty canvas | quick insert, filtered to blocks with a compatible port; the new block is connected |
  | `F` · `Shift+F` | fit all · fit selection |
  | `Space`+drag | pan |
  | `Ctrl/⌘+Z` · `Ctrl/⌘+Shift+Z` (`Ctrl+Y`) | undo · redo (add, delete, connect, move, parameter) |
  | `Ctrl/⌘+A` · `Ctrl/⌘+D` | select all · duplicate |
  | `Del` / `Backspace` | delete selection (with its edges) |
  | `Esc` | cancel wire / close the top transient surface / clear selection |
  | `Ctrl/⌘+S` | save |
  | `Ctrl/⌘+Enter` · `Ctrl/⌘+Shift+Enter` | run all · run to selected |
  | `Ctrl/⌘+T` · `Ctrl/⌘+Tab` (`+Shift`: back) | new pipeline tab · next (previous) tab |
  | `?` | shortcut sheet |

- Double-click a block: open the Block panel (§5). Right-click: block menu (Run to here, Duplicate, Delete, Learn) / canvas menu (Add block…, Fit). Double-click no longer zooms.
- **Quick insert and palette:** one block picker serves quick insert and `Ctrl/⌘+K`; compatibility comes from `/port-types`, never from rules re-written in TypeScript.
- **Selection bar:** with ≥ 2 blocks selected, a floating bar fixed at the bottom centre of the canvas: Align left/top, Distribute h/v, Duplicate, Group, Frame, Delete.
- **Groups, frames, notes (T4.13b, ADR-012):** `Ctrl/⌘+G` groups the selected blocks that are in no group yet (two or more); `Ctrl/⌘+Shift+G` dissolves the selected group, or the group of the selected blocks. An expanded group and a frame are drawn as a labelled region behind their blocks (dashed for a group, solid for a frame; a frame can take a block-class colour); the label chip selects it (Inspector), runs it (`targets` = its blocks) and, for a group, collapses it. A collapsed group is one block: its outer ports are the ends of the wires that cross it, its state is the worst or busiest of its blocks, its promoted parameters are edited in the Inspector (pin a parameter on a grouped block's own Inspector), and a double-click enters it (breadcrumb "Pipeline › <group>" top left, `Esc` leaves). Wires are drawn after expanding the group. Notes: a text field on the block Inspector and on a frame (≤ 2,000 characters). Everything is part of undo.
- **Execution (hybrid auto-run, Quan 2026-12-06):** light blocks recompute on connect/edit on full data; heavy blocks (training, CV/search loops, permutations) wait for an explicit run. Auto-run is a toolbar toggle (default on). A heavy block waiting to run shows the calm "ready to run" look chosen in T4.06r, never the error red. **Run from the block:** hovering the node symbol of a computing block turns it into Run (Stop while it runs; §2.3, revised 2026-12-06); one click runs it (with its stale upstream) or cancels it. A press that moves > 3 px is a node drag; clicking the symbol does not change the selection. Right-click → "Auto-run this block" / "Wait for Run". "Run next block" = the first stale block in topological order.
- **Progress pill** (ribbon centre): one fact in words, "Running PLSR, 3 of 8", from real `run.progress` / `node.progress` events only (§0 C16), with the block's own bar; hover shows the time left. A click centres the running block, a second click opens the runs; "Done in 5 s" stays 4 s, "Stopped at PLSR" goes to that block.
- Motion: §0 C7.

## 9. Accessibility
- WCAG AA contrast; state never by colour alone (dot + label/tooltip, port shapes).
- Full keyboard navigation of library, canvas and inspector.
- Respect `prefers-reduced-motion` and the app's Motion: reduced setting (`:root[data-motion="reduced"]`): hints, modals, library and hover cards stay static.
- Non-text UI states (focus, primary, selection border, error, warning, done, and banner handles under white) meet WCAG 1.4.11 ≥ 3:1 in both Day and Night (`ui/tokens.test.ts`).

## 10. Design tools and precedence
This file is the **only** design specification. **Emil Kowalski's 4 skills** (`break-ui`, `review-animations`, `animation-performance`, `prototype`), **Taste Skill** (`.claude/skills/taste-skill/SKILL.md`), and **`audit-ui`** (`.claude/skills/audit-ui/` `probe.js` + `@axe-core/playwright`) help critique and verify it (TOOLS.md). When a skill disagrees with this file, this file wins and the disagreement becomes a proposed change here for Quan. No separate PRODUCT.md or DESIGN.md files are created. When multiple UI component sources overlap, ask Quan before locking the final choice.
