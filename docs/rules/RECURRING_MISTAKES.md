# Mistakes that keep coming back

> v1 · 2027-01-02 · Quan: "remember when some problems just keep reappearing … do not make the same thing again and again."
> Read this before any work on the interface or on a node. When Quan reports something a second time, add it here in the same commit as the fix: the mistake, how a user sees it, the rule, and what catches it. Keep it under 80 lines.

"Guard" below is `app/renderer/src/ui/recurringMistakes.test.ts`. It reads the source, so it finds new cases too. Where it says "look", no test can see the mistake: build the app and look, in Day and in Night.

## How it looks
| Mistake | What a user sees | Rule | Caught by |
|---|---|---|---|
| White ring or box | A white edge round a slider thumb, or a white box behind a button on a grey bar | Nothing is cut out with the colour of the surface. A control without a fill is transparent | Guard (rings); look (boxes) |
| Raw dropdown | One list looks like Windows, the next like VibeChem | Every dropdown is `@/ui/Select` | Guard |
| Grey of the bars inside content | White cards and tables look dirty by day | `--chrome-bg` is for bars only. Content is `--surface`, with lines and small steps | Look, by day |
| Text sizes 1 px apart | 11, 12 and 13 px side by side look like a fault | `text-xs`, `text-sm`, `text-base`, by role (docs/UI_GUIDE.md#3-typography) | Guard |
| Colour written in the code | Right by day, unreadable at night | Colours come from `ui/tokens.css`. Only figures, which are also printed, have their own | Guard |
| No focus ring | Tab moves, and nothing shows where you are | `outline-none` also removes `focus-visible:outline-2` on the same element | `ui/focusRing.test.ts` |
| Text cut off or on top of other text | "Baseli…", or a number printed over another | Names wrap. Measure with the longest name and in all four languages | Look |

## What it says
| Mistake | What a user sees | Rule | Caught by |
|---|---|---|---|
| A button repeats the choice beside it | PDF is chosen, and the button says "Export to PDF" | The button says what it does: "Export" | Guard ("as" or "to" a chosen value); look |
| A short name that lost its meaning | "Baseline" for Baseline correction | Use the full name. Only acronyms every chemometrician knows (PLS, SNV, VIP) stand for a name | Look |
| One general name for every port | "Features" in and out of every node | Name what this node takes and gives, on both sides | `canvas/connection.test.ts` |

## How it behaves
| Mistake | What a user sees | Rule | Caught by |
|---|---|---|---|
| **The issue of misclicking** | One wrong click, and the work is gone | One click never loses work. Keep the state before and after it, or make it one undo step. Ask only when neither is possible | `BlockPanel.test.tsx` (a method unticked by mistake), `validation.test.tsx` (Tune closed); look at every new ×, Clear, Reset and untick |
| Number box that stays open | After a click elsewhere the box stays, or keeps a wrong text | Enter or a click elsewhere takes a good value and closes. Esc or a wrong text brings the old value back (`NumberField`) | `panel/CuratedControls.test.tsx` |
| Two inputs for one number | A text box and a slider for the same setting | One control per setting. A click on the value of a slider lets you type it | Look |
| − and + that step once | Holding the button does nothing | `useHoldRepeat`, and the whole hold is one undo step | Guard |
| State lost on a move | Search, sort or zoom is gone after a pop-out, Dock back or a change of tab | View state lives in `state/viewState.ts` under a key, not in the component | `state/viewState.test.ts`, `panel/popoutLink.test.ts`; look with real windows |

## How we work
| Mistake | What happened | Rule |
|---|---|---|
| "Done" said from tests alone | "All dropdowns replaced": four were left. Unticking a method erased its values, and every test passed | Use the changed thing in the real app before you say done. Say plainly what you did not look at |
| One case fixed, the same fault left elsewhere | Quan reports it again from another window | Search the whole source for the same pattern. If the source can show it, add it to the guard |

## Check list for every new node
Go through it for each new node, and for an old one when its settings change.

1. **References:** the paper is in `references` of the block and in `docs/references.bib`. Never invent one.
2. **Tuning:** which settings do chemometricians usually tune (`docs/METHODS.md`)? They are shown first (`essential`) and can be tuned, also inside a method.
3. **Ports:** input and output are named for what this node does.
4. **Name:** the full name is understandable and fits the card, in English, Japanese, Vietnamese and Chinese.
5. **Short notation:** at most three settings as symbols (`p = 2`) in `canvas/cardSummary.ts`. Leave out defaults nobody cares about.
6. **Control:** one control per setting, by the rule of 6 (docs/UI_GUIDE.md#63-which-control-a-setting-gets). See it as one value and with Tune on.
7. **Report:** the exported report names the node, its settings and its paper, in all four languages.
8. **Learn page:** text, settings and animation, translated, with no label cut off.
9. **Look:** put it on the canvas, run it, open its panel and its result, in Day and in Night.
