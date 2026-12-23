You are the interaction specialist adding ONE feature to Lightyear (React + Vite + tRPC, tests via vitest) in C:\Users\Mattia\Homelab\tools\Lightyear.

You own exactly these files: src/lib/tree-pick.ts (plus a new test file if you add one). Do not touch anything else. Do not run npm run build, do not start servers.

TASK: Shift+Click range selection in the TreePick checkbox picker (mode "many"). Clicking a checkbox selects as today; Shift+Clicking a checkbox must select/deselect the contiguous visual range between the last plain-clicked checkbox and the shifted one, inclusive.

READ FIRST: src/lib/tree-pick.ts (~340 lines). Key facts:
- `boxes: string[][]` is rebuilt every render by row(); NOTE boxes are pushed inside-out (children before parents), so boxes[] order is NOT visual order.
- Checkboxes are `input[data-k]` inside `label.pzp-pick`; selection is applied in the host "change" listener; the host "click" listener currently only handles [data-toggle] collapse.
- render() re-renders innerHTML on every change; `o.value` holds selected keys; `o.onChange?.(o.value)` notifies.

IMPLEMENTATION GUIDANCE:
- In the host "click" listener, when the target is (or is inside) an `input[type=checkbox]`, record `pendingShift = event.shiftKey` and the clicked box index (Number(input.dataset.k)). The existing data-toggle branch must keep working (checkbox rows in mode "many" have no data-toggle; label clicks bubble to the host).
- In the "change" listener: compute visual order fresh each time: `[...host.querySelectorAll("input[data-k]")].map(el => Number(el.dataset.k))`. Keep `anchor: number | null` = box index of the last PLAIN click. If pendingShift and anchor != null and anchor !== keyIndex: range = the slice of visual order between anchor and keyIndex inclusive; apply checked/unchecked to every key of every box in the range (flatten). Else: single-box behavior as today. After a plain click set anchor = keyIndex; after a shift click keep the anchor. Clear pendingShift.
- Clear `anchor` in the search input handler (filtering changes the box set, stale anchors would misfire).
- Add `user-select: none` to the `.pzp-row` CSS in the same file so shift-clicking does not highlight text.
- Container checkboxes (a group box with many keys) participate as one unit in ranges.

TEST: check package.json + vitest config for a DOM environment (jsdom/happy-dom). If one exists, add src/lib/tree-pick.test.ts covering: plain click selects one; shift+click selects the range; shift+click again from a new anchor; search resets the anchor. If no DOM test infra exists, extract the range computation into a small pure exported function and unit-test that in a node-environment test file — do NOT add new devDependencies.

MEMORY: Start by reading .agents/memory/pick-shift.md — your accumulated memory from previous runs of this role; apply whatever is relevant. Before printing DONE, append 1-3 concise bullets to that file (create it if missing): pitfalls you hit and how you fixed them, decisions you made, anything a future run of this role should know. Deduplicated and short.

SELF-CHECK (must pass): npx tsc --noEmit, and npx vitest run on your test file. `git diff --stat` must show ONLY src/lib/tree-pick.ts (+ your new test file).

Print DONE when finished, with a 3-line summary.