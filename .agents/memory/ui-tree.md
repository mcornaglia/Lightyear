# ui-tree agent memory (append-only bullets; newest last)
- ui-tree: Lists page now tree-grouped. .ly-tree-* CSS lives in index.css (copied from .pzp rules; .pzp CSS only mounts with TreePick). Reuse ICONS from src/lib/tree-pick.ts via dangerouslySetInnerHTML.
- Pitfall: `.ly-tree svg` global rule would shrink lucide icons (CSS beats Tailwind attrs); scope svg rules to .ly-tree-kind/.ly-tree-caret only.
- Pitfall: interactive elements inside a clickable row need an onClick stopPropagation wrapper (run-summary + action buttons); caret has no own onClick — it bubbles to the row toggle (double-toggle otherwise).
- collapsed/open state persisted under "ly.lists-tree.collapsed" as {closed:[],open:[]}; legacy plain-array fallback = closed.
- Working tree had pre-existing uncommitted src/lib/tree-pick.ts + untracked tree-pick.test.ts (shift+click WIP, another role) — git diff --stat shows it; not ours, do not revert. vitest include is api/** only; src tests skipped.
- 2026-12-23: tree.sync returns { nodes: TreeNode[] }, NOT a bare array — first run did `const nodes = treeQuery.data` and iterated the object → blank page "Y is not iterable" (tsc missed it, typing is loose here). Always check the router's actual return shape (api/router.ts) and copy a consumer's usage (Workspace.tsx treeNodesList) before iterating query data.
