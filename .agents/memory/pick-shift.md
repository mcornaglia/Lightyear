# pick-shift agent memory (append-only bullets; newest last)
- vitest.config.ts include is api/**/*.test.ts only; no jsdom/happy-dom installed, so DOM tests impossible — tested pure shiftRange() export instead via temp config (`npx vitest run --config <tmp>`), then deleted temp file.
- boxes[] pushed inside-out, so shift range must recompute visual order from DOM (`input[data-k]` order) each change; shiftRange(visual, anchor, keyIndex) returns box indices inclusive, [] on stale anchor.
- Click listener records pendingShift for input[data-k] OR label.pzp-pick child (label clicks bubble, target is label not input); pendingShift=false on every click, anchor only updated on non-range (plain) click; search input clears anchor.
