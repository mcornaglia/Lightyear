You are the UI specialist refactoring ONE view of Lightyear (React 19 + Vite + tRPC + Drizzle + Tailwind/shadcn, dark zinc theme) in C:\Users\Mattia\Homelab\tools\Lightyear.

You own exactly these files: src/pages/Lists.tsx and src/index.css. Do not touch anything else. Do not run npm run build, do not start servers, do not restart apps.

TASK: Replace the Execution Lists card grid with an expandable tree, grouped by project/collection. Keep the app's existing visual language exactly (zinc-900 surfaces, zinc-800 borders, violet/emerald accents, text-xs/[11px] meta, the same Button/Badge variants, h-6 px-2 compact controls).

STEPS:
1. Read src/pages/Lists.tsx fully (it is ~1280 lines), the `.execution-list-grid` block in src/index.css, src/lib/tree-pick.ts (for the `.pzp-*` tree CSS and the ICONS svg map you may reuse), and shared/tree.ts (`pathOf(nodes, nodeId)` returns ancestors-first path).
2. In the Lists() page component: add `const treeQuery = trpc.tree.sync.useQuery(undefined, { retry: false });` (returns TreeNode[]). Build grouping with useMemo:
   - For each list, walk its items; take the first item whose requestId maps (via the existing `nodeOf` map from requestsQuery) to a nodeId; `pathOf(nodes, nodeId)`; the `project` entry is the project, the `collection` or `view` entry is the group level.
   - Lists whose items resolve to nothing (deleted requests / tree not loaded) go to an "Unfiled" group. While treeQuery.data is undefined, render lists flat (no grouping) to avoid a flash.
   - Render groups in tree order: projects as top rows, their collections/view as child rows, lists under the resolved collection (or directly under the project when the request hangs off the project/collection itself). Sort projects/collections by sortOrder then name (same as tree-pick's kids()).
3. Group rows: caret button (rotates when open) + type icon + name + count badge, muted zinc styling, indent per depth. Expanded state: page-level Set of collapsed ids, default ALL EXPANDED except lists; persist collapsed ids to localStorage key "ly.lists-tree.collapsed".
4. Convert ListCard from Card/CardHeader/CardContent into an expandable tree row, keeping EVERY feature and control: Play (run.mutate), run summary chip (runSummaryLabel), History button, Clone dialog, Export/Import, Delete confirm, the schema chips (list.items.map) and live progress + history table (these move into the expanded body, indented under the row). Row layout: caret + ListChecks violet icon + list name + "N APIs" + run summary + the action buttons on the right (same buttons as today). Clicking the row (or caret) toggles the expanded body. Default collapsed per list.
5. Tree row styling: mirror the `.pzp-row` look from src/lib/tree-pick.ts (copy the needed rules into src/index.css as `.ly-tree-*` classes — do NOT rely on the .pzp CSS being present, it is only injected when a TreePick dialog mounts). Rows: 12px font, hover bg zinc-800/60, caret svg 14px muted, indent via padding-left on depth.
6. Delete the now-unused `.execution-list-grid` CSS block and the Card/CardHeader/CardTitle/CardContent import if no longer used in the file.

MEMORY: Start by reading .agents/memory/ui-tree.md — your accumulated memory from previous runs of this role; apply whatever is relevant. Before printing DONE, append 1-3 concise bullets to that file (create it if missing): pitfalls you hit and how you fixed them, decisions you made, anything a future run of this role should know. Deduplicated and short; no prose essays.

SELF-CHECK (must pass before you print DONE):
- npx tsc --noEmit
- npx vitest run src/ (if any src tests exist; otherwise skip)
Read-only sanity: `git diff --stat` must show ONLY src/pages/Lists.tsx and src/index.css.

Print DONE when finished, with a 3-line summary of what changed.