# Mistakes that keep coming back

> v2 · 2027-01-02 · Quan: "remember when some problems just keep reappearing … do not make the same thing again and again."
> Read this before any work on the interface or on a node. When Quan reports something a second time, add it here in the same commit as the fix: the mistake, how a user sees it, the rule, and what catches it. Keep it under 80 lines.

"Guard" below is `app/renderer/src/ui/recurringMistakes.test.ts`. It reads the source, so it finds new cases too. Where it says "look", no test can see the mistake: build the app and look, in Day and in Night.

## How it looks
| Mistake | What a user sees | Rule | Caught by |
|---|---|---|---|
| White ring or box | A white edge around a slider thumb, or a white box behind a button on a gray bar | Nothing is cut out with the surface color. A control without a fill is transparent | Guard (rings); look (boxes) |
| Raw dropdown | One list looks like Windows, the next like VibeChem | Every dropdown is `@/ui/Select` | Guard |
| Gray of the bars inside content | White cards and tables look dirty by day | `--chrome-bg` is for bars only. Content is `--surface`, with lines and small steps | Look, by day |
| Text sizes 1 px apart | 11, 12 and 13 px side by side look like a fault | `text-xs`, `text-sm`, `text-base`, by role (docs/UI_GUIDE.md#3-typography) | Guard |
| Color written in the code | Right by day, unreadable at night | Colors come from `ui/tokens.css`. Only figures, which are also printed, have their own | Guard |
| No focus ring | Tab moves, and nothing shows where you are | `outline-none` also removes `focus-visible:outline-2` on the same element | `ui/focusRing.test.ts` |
| Text cut off or on top of other text | "Baseli…", clipped descenders (`g`, `y`), or text overlapping | Names wrap with safe line-height. Measure with the longest name and in all four languages | Look |
| **Non-hierarchy text** | Related values (`Index`, `Before`, `After`, unit) scattered across random columns | Group related readings together with clear primary/secondary visual hierarchy | Look (`ChartReadout`, modals, banners) |

## What it says
| Mistake | What a user sees | Rule | Caught by |
|---|---|---|---|
| **American English spelling** | "Normalise", "Centring", "Colours", "Favourites", "Neighbours" | Always use American English in EN copy (`normalize`, `centering`, `colors`, `favorites`, `neighbors`) | Guard (`en/common.json` & `en/learn.json`) |
| **AI slop text** | Vague phrasing like "ways to try here", "have a scale each", "Exact text to be shared" | Be direct and precise: say *what* happened and *why* in clear human language | Guard (known slop phrases); review |
| **Non-conventional names** | "Missing values" instead of "Imputation", "Explore" instead of "Exploratory analysis" | Use standard chemometrics/data-science names; full descriptive name in menu, clean abbreviation on canvas | Review & node checklist |
| A button repeats the choice beside it | PDF is chosen, and the button says "Export to PDF" | The button says what it does: "Export" | Guard (all 4 locales) |
| One general name for every port | "Features" in and out of every node | Name what this node takes and gives, on both sides | `canvas/connection.test.ts` |

## How it behaves
| Mistake | What a user sees | Rule | Caught by |
|---|---|---|---|
| **The issue of misclicking** | One wrong click, and the work is gone | One click never loses work. Keep the state before and after it, or make it one undo step. Ask only when neither is possible | `BlockPanel.test.tsx`, `validation.test.tsx`; look at every ×, Clear, Reset and untick |
| **Click-only `?` tooltips** | Hovering `?` shows nothing; clicking jumps the layout | Every `?` help trigger uses hover-intent (400 ms delay) + focus + click, floating over content | Look (`FieldRow`, `AllSettingsDialog`) |
| **Docking / pop-out scope mismatch** | Popping out Live Preview pulls out the entire Node Settings panel, or shows two `×` buttons | Element pop-out opens that element alone; pop-out header has `Dock back` only (no duplicate `×`) | `PopoutShell.test.tsx`, `popoutLink.test.ts` |
| **Inaccessible functions** | Double-clicking Dataset opens a sub-dialog and hides Dataset's own Node Settings | Every node's double-click opens its unified Node Settings panel; merge source pickers inside | `SkeletonCanvas.test.tsx`, `BlockPanel.test.tsx` |
| Number box that stays open | After a click elsewhere the box stays, or keeps wrong text | Enter or blur takes a valid value and closes; Esc or invalid text reverts (`NumberField`) | `panel/CuratedControls.test.tsx` |
| Two inputs for one number | A text box and a slider for the same setting | One control per setting. Clicking a slider readout lets you type it | Look |
| − and + that step once | Holding the button does nothing | `useHoldRepeat`, and the whole hold is one undo step | Guard |
| State lost on a move | Search, sort or zoom is gone after pop-out, Dock back, or tab switch | View state lives in `state/viewState.ts` under a key, not in the component | `state/viewState.test.ts`, `panel/popoutLink.test.ts` |

## How we work
| Mistake | What happened | Rule |
|---|---|---|
| "Done" said from tests alone | Packaged build missed `matplotlib.backends.backend_svg`; unit tests passed in `.venv` | Verify in the real/frozen build; list anything not visually checked |
| One case fixed, same fault left elsewhere | Quan reports it again from another window | Search the whole source for the same pattern and add it to the guard |

## Check list for every new node
Go through it for each new node, and for an old one when its settings change.

1. **References:** the paper is in `references` of the block and in `docs/references.bib`. Never invent one.
2. **Tuning:** which settings do chemometricians usually tune (`docs/METHODS.md`)? Mark them `essential` and tunable (including inside a method).
3. **Ports:** input and output are named for what this node does.
4. **Name & Grouping:** conventional American English name (full name in menu, standard abbreviation on canvas); keep methods together only when they share a principle and users tinker between them; organize multi-method tooltips as 1-line summary + bullets.
5. **Short notation:** at most three settings as symbols (`p = 2`) in `canvas/cardSummary.ts`, hidden while Tuning is active.
6. **Control:** one control per setting (docs/UI_GUIDE.md#63-which-control-a-setting-gets), tested as single value and in Tune.
7. **Report:** exported report names the node, settings, and paper in EN/JA/VI/ZH.
8. **Learn page:** text, settings, and animation translated, with no label cut off.
9. **Look & access:** put on canvas, double-click opens unified Node Settings, run, inspect panel and results in Day and Night.
