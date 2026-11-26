# Design System — Lightyear (LY)

## Visual Direction & Mode

Lightyear is an **Operate**-mode developer API workbench anchored in **deep space blue-purple tones**. Scanability, contrast precision, and calm structural hierarchy lead every view; brand character lives in the astral surface palette, cosmic violet actions, and the rubber-hose astronaut helmet mark.

## Color Architecture

### Brand vs. Semantic Split

- **Primary action, selection, active navigation, and focus:** Cosmic violet (`#7c3aed` / `#8b5cf6` dark, `#6d28d9` light) with crisp white button text (≥5.6:1 contrast).
- **Semantic HTTP & run status:** Emerald (`#34d399` dark, `#047857` light) is reserved strictly for HTTP `2xx`, passing runs, `faster` deltas, and active connection status — never competing with primary action buttons.
- **Warnings / 3xx–4xx:** Amber (`#fbbf24` dark, `#b45309` light).
- **Errors / 5xx / failures:** Rose-red (`#fb7185` / `#f87171` dark, `#dc2626` light).
- **Data visualization:** Periwinkle-violet (`#818cf8` / `#8b5cf6`) for latency series and volume bars, paired with semantic status dots.

### Deep Space Dark Theme (Default)

Every neutral surface and ink step carries a controlled midnight blue-violet hue (236°–240°) rather than flat neutral gray:

| Role | Hex | Usage |
|---|---|---|
| Astral Rail & Sidebar (`--pz-shell`) | `#080915` | Navigation rail, project hierarchy frame |
| Shell Raised (`--pz-shell-raised`) | `#141630` | Sidebar hover/selected rows, brand tile |
| Shell Border (`--pz-shell-border`) | `#26284f` | Structural frame hairlines |
| Canvas (`--pz-canvas`) | `#0c0d1c` | Main workbench background |
| Sunken Surface (`--pz-surface-sunken`) | `#131429` | Panels, editors, response wells |
| Elevated Surface (`--pz-surface`) | `#181a35` | Cards, dialogs, dropdowns |
| Raised Control (`--pz-surface-raised`) | `#212347` | Interactive badges, secondary buttons |
| Hairline Border (`--pz-border`) | `#2e315e` | Panel dividers and control outlines |
| Primary Ink (`--pz-text`) | `#eef0ff` | Primary labels, headings, values (>13:1) |
| Muted Ink (`--pz-text-muted`) | `#9aa0cb` | Secondary metadata, hints (>6:1) |

### Starlight Light Theme

A composed cool lavender-alabaster light mode — not a mechanical inversion — keeping the midnight astral rail and project sidebar as a stable frame:

| Role | Hex | Usage |
|---|---|---|
| Canvas (`--pz-canvas`) | `#f3f2fb` | Main workbench backdrop |
| Surface (`--pz-surface`) | `#ffffff` | Cards, editors, tables |
| Raised (`--pz-surface-raised`) | `#e8e6f7` | Hover/chip surfaces |
| Border (`--pz-border`) | `#d1cee8` | Panel and table dividers |
| Primary Ink (`--pz-text`) | `#15162c` | Primary body and headings (>14:1) |
| Muted Ink (`--pz-text-muted`) | `#585a82` | Secondary copy and labels (>5.5:1) |

## Brand Mark

- **Asset:** `public/brand/lightyear-logo.png` (512×512 transparent PNG) and `public/brand/lightyear-favicon.png` (256×256 center-zoomed crop focused on the planet, orbital ring, and rocket for crisp browser-tab readability).
- **Style:** Stylized Space Ranger winged-planet-rocket emblem (symmetrical 3-segment swept wings, cosmic violet planet with cyan-ice crescent, diagonal orbital ring, and tilted starlight-white rocket with deep-indigo outlines).
- **Placement:** Standalone emblem in the top navigation rail (no text label below it), browser favicon, and Workspace empty state.

## Browser Surfaces & Polish

- Text selection, caret color, keyboard focus rings (`2px solid`), and thin scrollbars are all themed in deep-space indigo/violet.
- Numeric columns, latencies, timestamps, and metrics tables enforce `font-variant-numeric: tabular-nums`.
