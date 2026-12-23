// Lightyear hierarchy picker: renders the workspace tree (projects, collections, views, topics, folders)
// with collapsible containers, optional search, and single/multi-select checkboxes.
import type { NodeType, PickItem, TreeNode } from "../../shared/tree";

export type { PickItem };

export interface PickOptions {
  nodes?: TreeNode[];
  items?: PickItem[];
  mode?: "one" | "many" | "node";
  nodeTypes?: NodeType[];
  value?: string[];
  onChange?: (ids: string[]) => void;
  remember?: string;
  empty?: string;
  search?: boolean;
}

const svg = (path: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;

export const ICONS: Record<string, string> = {
  project: svg('<path d="M4 8h16v11H4zM9 8V5h6v3"/>'),
  collection: svg('<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>'),
  view: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M6.5 6.5h.01M9.5 6.5h.01"/>'),
  topic: svg('<path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16"/>'),
  folder: svg('<path d="M3 7h7l2 2h9v10H3z"/>'),
  item: svg('<path d="M6 3h8l4 4v14H6zM14 3v5h4"/>'),
  caret: svg('<path d="m9 6 6 6-6 6"/>'),
};

const css = `
  .pzp { max-height: var(--pzp-height, 300px); overflow: auto; padding: 4px; font-size: 13px; line-height: 1.3; text-align: left; }
  .pzp svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; flex: none; }
  .pzp-row { display: flex; align-items: center; gap: 4px; min-height: 28px; padding: 0 6px 0 calc(2px + var(--d, 0) * 16px); border-radius: 6px; user-select: none; }
  .pzp-row:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
  .pzp-row:has(> .pzp-pick > input:checked) { background: color-mix(in srgb, var(--pz-grid-edge, #8b5cf6) 18%, transparent); }
  .pzp .pzp-caret { display: inline-grid; place-items: center; width: 20px; height: 20px; min-height: 0; flex: none; margin: 0; padding: 0;
    border: 0; border-radius: 4px; background: none; color: inherit; opacity: .6; cursor: pointer; }
  .pzp .pzp-caret:hover { opacity: 1; background: color-mix(in srgb, currentColor 12%, transparent); }
  .pzp-caret svg { width: 14px; height: 14px; transition: transform 160ms; }
  .pzp-node:not(.pzp-closed) > .pzp-row .pzp-caret svg { transform: rotate(90deg); }
  .pzp-closed > .pzp-kids { display: none; }
  .pzp .pzp-pick { display: flex; flex-direction: row; align-items: center; gap: 6px; flex: 1; min-width: 0; margin: 0; cursor: pointer; font-weight: 400; }
  .pzp input[type="checkbox"] { width: 15px; height: 15px; min-height: 0; flex: none; margin: 0; padding: 0; accent-color: var(--pz-grid-edge, #8b5cf6); cursor: pointer; }
  .pzp :focus-visible { outline: 2px solid var(--pz-shell-focus, #a78bfa); outline-offset: 1px; }
  .pzp-kind { display: inline-grid; place-items: center; }
  .pzp-kind img { width: 15px; height: 15px; object-fit: contain; }
  .pzp-row[data-type="project"] .pzp-kind { color: #8b5cf6; }
  .pzp-row[data-type="collection"] .pzp-kind { color: #0ea5e9; }
  .pzp-row[data-type="view"] .pzp-kind { color: #ec4899; }
  .pzp-row[data-type="topic"] .pzp-kind { color: #14b8a6; }
  .pzp-row[data-type="folder"] .pzp-kind { color: #f59e0b; }
  .pzp-row[data-type="unfiled"] .pzp-kind { opacity: .6; }
  .pzp-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pzp-node > .pzp-row .pzp-name { font-weight: 500; }
  .pzp-hint, .pzp-count { flex: none; font-size: 11px; opacity: .55; }
  .pzp-empty { margin: 0; padding: 10px 8px; opacity: .6; }
  .pzp-search { display: block; box-sizing: border-box; width: calc(100% - 8px); margin: 4px 4px 0; padding: 5px 8px; border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
    border-radius: 6px; background: transparent; color: inherit; font: inherit; font-size: 13px; }
  @media (prefers-reduced-motion: reduce) { .pzp-caret svg { transition: none; } }`;

// Inclusive slice of visual order between anchor and target box indices (shift+click range).
export function shiftRange(visual: number[], anchor: number, keyIndex: number): number[] {
  const a = visual.indexOf(anchor);
  const b = visual.indexOf(keyIndex);
  if (a < 0 || b < 0) return [];
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return visual.slice(lo, hi + 1);
}

const esc = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

type PickHandle = { update(options: Partial<PickOptions>): void };
type PickHost = HTMLElement & { lyPick?: PickHandle };

export function mountPick(host: PickHost, options: PickOptions): PickHandle {
  if (host.lyPick) {
    host.lyPick.update(options);
    return host.lyPick;
  }

  let o: Required<Pick<PickOptions, "mode" | "nodes" | "items" | "value">> & PickOptions = {
    mode: "one",
    nodes: [],
    items: [],
    value: [],
    ...options,
  };
  let boxes: string[][] = [];
  let collapsed = new Set<string>();
  let query = "";
  let list: HTMLElement = host;
  let anchor: number | null = null; // box index of last plain click (shift+click range start)
  let pendingShift = false;

  if (o.search) {
    host.innerHTML =
      '<input type="search" class="pzp-search" placeholder="Search project, collection, folder, API" aria-label="Search"><div></div>';
    list = host.lastElementChild as HTMLElement;
    (host.firstElementChild as HTMLInputElement).addEventListener("input", (event) => {
      query = (event.target as HTMLInputElement).value.trim().toLowerCase();
      anchor = null; // filtering changes the box set; stale anchors would misfire
      render();
    });
  }

  try {
    collapsed = new Set(o.remember ? JSON.parse(localStorage.getItem(o.remember) || "[]") : []);
  } catch {
    /* ignore */
  }

  // Keep what is already chosen in view.
  const byId = new Map(o.nodes.map((n) => [n.id, n]));
  for (const v of o.value.map(String)) {
    const item = o.items.find(
      (i) => String(i.id) === v || i.children?.some((c) => String(c.id) === v),
    );
    if (item) {
      ["unfiled", `item:${item.id}`, item.nodeId].forEach((id) => {
        if (id) collapsed.delete(id);
      });
    }
    for (
      let n = byId.get(item?.nodeId ?? v);
      n;
      n = n.parentId ? byId.get(n.parentId) : undefined
    ) {
      if (n.parentId) collapsed.delete(n.parentId);
    }
  }

  const row = ({
    id = "",
    type = "",
    d,
    icon,
    name,
    hint,
    count,
    keys,
    body,
  }: {
    id?: string;
    type?: string;
    d: number;
    icon: string;
    name: string;
    hint?: string;
    count?: number;
    keys?: string[] | null;
    body?: string;
  }) => {
    const value = new Set(o.value.map(String));
    const k = keys ? boxes.push(keys) - 1 : -1;
    const on = keys ? keys.filter((x) => value.has(x)).length : 0;
    const box = keys
      ? `<input type="checkbox" data-k="${k}"${on && on === keys.length ? " checked" : ""}${on && on < keys.length ? " data-mixed" : ""}>`
      : "";
    const open = Boolean(query) || !collapsed.has(id);
    const tag = box ? "label" : "span";
    const head = `<div class="pzp-row" style="--d:${d}" data-type="${type}">${
      body
        ? `<button type="button" class="pzp-caret" data-toggle="${esc(id)}" aria-expanded="${open}" aria-label="${open ? "Collapse" : "Expand"} ${esc(name)}">${ICONS.caret}</button>`
        : '<span class="pzp-caret" aria-hidden="true"></span>'
    }<${tag} class="pzp-pick"${box ? "" : ` data-toggle="${esc(id)}"`}>${box}<span class="pzp-kind">${icon}</span><span class="pzp-name" title="${esc(name)}">${esc(name)}</span>${hint ? `<span class="pzp-hint">${esc(hint)}</span>` : ""}${count ? `<span class="pzp-count">${count}</span>` : ""}</${tag}></div>`;
    return body
      ? `<div class="pzp-node${open ? "" : " pzp-closed"}" role="treeitem" aria-expanded="${open}">${head}<div class="pzp-kids" role="group">${body}</div></div>`
      : head;
  };

  const keysOf = (item: PickItem) => [
    String(item.id),
    ...(item.children || []).map((c) => String(c.id)),
  ];

  const itemRow = (item: PickItem, d: number) => {
    const icon = item.icon || ICONS.item;
    const kids = (item.children || [])
      .map((c) =>
        row({
          d: d + 1,
          icon: c.icon || ICONS.item,
          name: c.label,
          hint: c.hint,
          keys: [String(c.id)],
        }),
      )
      .join("");
    return row({
      id: `item:${item.id}`,
      d,
      icon,
      name: item.label,
      hint: item.hint,
      keys: [String(item.id)],
      body: kids,
    });
  };

  const kids = (parentId: string | null) =>
    o.nodes
      .filter((n) => n.parentId === parentId)
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || a.name.localeCompare(b.name));

  const has = (text: unknown) =>
    String(text ?? "")
      .replace(/<[^>]*>/g, "")
      .toLowerCase()
      .includes(query);

  const fit = (item: PickItem, hit: boolean): PickItem | null => {
    if (!query || hit || has(item.label) || has(item.icon) || has(item.hint)) return item;
    const children = (item.children || []).filter((c) => has(c.label) || has(c.hint));
    return children.length ? { ...item, children } : null;
  };

  type RenderedNode = { keys: string[]; count: number; html: string };

  const nodeHtml = (n: TreeNode, d: number, hit = false): RenderedNode | null => {
    const self = hit || (Boolean(query) && has(n.name));
    const parts = kids(n.id)
      .map((k) => nodeHtml(k, d + 1, self))
      .filter((p): p is RenderedNode => Boolean(p));
    const items =
      o.mode === "node"
        ? []
        : o.items
            .filter((i) => i.nodeId === n.id)
            .map((i) => fit(i, self))
            .filter((i): i is PickItem => Boolean(i));
    const own =
      o.mode === "node" && (!o.nodeTypes || o.nodeTypes.includes(n.type)) && (!query || self)
        ? [n.id]
        : [];
    const keys = [...own, ...items.flatMap(keysOf), ...parts.flatMap((p) => p.keys)];
    if (!keys.length) return null;
    const count = items.length + parts.reduce((sum, p) => sum + p.count, 0);
    const body = items.map((i) => itemRow(i, d + 1)).join("") + parts.map((p) => p.html).join("");
    return {
      keys,
      count,
      html: row({
        id: n.id,
        type: n.type,
        d,
        icon: ICONS[n.type] || ICONS.folder,
        name: n.name,
        count,
        body,
        keys: o.mode === "many" ? keys : own.length ? own : null,
      }),
    };
  };

  function render() {
    const root = host.getRootNode() as Document | ShadowRoot;
    const styleRoot = "head" in root && root.head ? root.head : root;
    if (!styleRoot.querySelector("#ly-pick-css")) {
      styleRoot.append(
        Object.assign(host.ownerDocument.createElement("style"), {
          id: "ly-pick-css",
          textContent: css,
        }),
      );
    }
    const active = root.activeElement as HTMLElement | null;
    const focused =
      active && host.contains(active) ? (active.dataset.k ?? active.dataset.toggle ?? null) : null;
    boxes = [];
    const ids = new Set(o.nodes.map((n) => n.id));
    const tops = kids(null)
      .map((n) => nodeHtml(n, 0))
      .filter((t): t is RenderedNode => Boolean(t));
    const loose =
      o.mode === "node"
        ? []
        : o.items
            .filter((i) => !i.nodeId || !ids.has(i.nodeId))
            .map((i) => fit(i, false))
            .filter((i): i is PickItem => Boolean(i));
    const unfiled = loose.length
      ? row({
          id: "unfiled",
          type: "unfiled",
          d: 0,
          icon: ICONS.folder,
          name: "Unfiled",
          count: loose.length,
          keys: o.mode === "many" ? loose.flatMap(keysOf) : null,
          body: loose.map((i) => itemRow(i, 1)).join(""),
        })
      : "";
    list.innerHTML = `<div class="pzp" role="tree">${unfiled}${tops.map((t) => t.html).join("")}${
      unfiled || tops.length
        ? ""
        : `<p class="pzp-empty">${esc(query ? "No matches." : o.empty || "Nothing to choose yet.")}</p>`
    }</div>`;
    host.querySelectorAll<HTMLInputElement>("[data-mixed]").forEach((input) => {
      input.indeterminate = true;
    });
    if (focused != null) {
      host
        .querySelector<HTMLElement>(
          `[data-k="${CSS.escape(focused)}"], button[data-toggle="${CSS.escape(focused)}"]`,
        )
        ?.focus();
    }
  }

  host.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    const box =
      target?.closest<HTMLInputElement>("input[data-k]") ||
      target?.closest("label.pzp-pick")?.querySelector<HTMLInputElement>("input[data-k]");
    pendingShift = Boolean(box && host.contains(box)) && event.shiftKey;
    const toggle = target?.closest<HTMLElement>("[data-toggle]");
    if (!toggle || !host.contains(toggle)) return;
    event.preventDefault();
    const id = toggle.dataset.toggle!;
    if (collapsed.has(id)) collapsed.delete(id);
    else collapsed.add(id);
    try {
      if (o.remember) localStorage.setItem(o.remember, JSON.stringify([...collapsed]));
    } catch {
      /* ignore */
    }
    render();
  });

  host.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement | null;
    const keyIndex = input?.dataset?.k;
    if (!input || keyIndex == null) return;
    const keys = boxes[Number(keyIndex)];
    if (!keys) return;
    event.stopPropagation();
    const value = new Set(o.value.map(String));
    const on = input.checked;
    if (o.mode === "many") {
      const idx = Number(keyIndex);
      // boxes[] is pushed inside-out; recompute visual order from the DOM each time.
      const visual = [...host.querySelectorAll<HTMLInputElement>("input[data-k]")].map((el) =>
        Number(el.dataset.k),
      );
      const range = pendingShift && anchor != null ? shiftRange(visual, anchor, idx) : [];
      if (range.length) {
        // container boxes participate as one unit
        range.flatMap((i) => boxes[i]).forEach((k) => (on ? value.add(k) : value.delete(k)));
      } else {
        keys.forEach((k) => (on ? value.add(k) : value.delete(k)));
        anchor = idx;
      }
    }
    pendingShift = false;
    o.value = o.mode === "many" ? [...value] : on ? [keys[0]] : [];
    render();
    o.onChange?.(o.value);
  });

  render();
  return (host.lyPick = {
    update(next) {
      o = { ...o, ...next };
      render();
    },
  });
}
