// Lightyear hierarchy picker wrapper for places that choose requests or tree nodes.
import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { mountPick, type PickOptions } from "@/lib/tree-pick";
import type { TreeNode } from "../../shared/tree";

export function TreePick({ className, ...options }: PickOptions & { className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const tree = trpc.tree.sync.useQuery(undefined, { retry: false, enabled: !options.nodes });
  const onChange = useRef(options.onChange);
  const nodes = options.nodes ?? ((tree.data?.nodes ?? []) as TreeNode[]);
  useEffect(() => {
    onChange.current = options.onChange;
    // Wait for the tree so the first mount can reveal what is already picked.
    if (host.current && !tree.isLoading) {
      mountPick(host.current, { ...options, nodes, onChange: (ids) => onChange.current?.(ids) });
    }
  });
  return <div ref={host} className={className} />;
}

/** A select-sized trigger opening a TreePick; single-pick modes close on choice. Unchecking clears the choice. */
export function TreeSelect({
  label,
  placeholder,
  className,
  align = "left",
  ...options
}: PickOptions & {
  label?: string;
  placeholder: string;
  className?: string;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !box.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    addEventListener("pointerdown", close);
    addEventListener("keydown", close);
    return () => {
      removeEventListener("pointerdown", close);
      removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={box} className={`relative ${className ?? ""}`}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-8 w-full items-center justify-between gap-2 rounded-md border border-input bg-zinc-900 px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className={`truncate ${label ? "" : "text-muted-foreground"}`}>{label || placeholder}</span>
        <ChevronDown className="size-4 shrink-0 opacity-50" />
      </button>
      {open && (
        <TreePick
          {...options}
          className={`absolute ${align === "right" ? "right-0" : "left-0"} top-full z-50 mt-1 w-80 max-w-[90vw] rounded-md border border-zinc-800 bg-zinc-950 text-zinc-200 shadow-lg`}
          onChange={(ids) => {
            options.onChange?.(ids);
            if (options.mode !== "many") setOpen(false);
          }}
        />
      )}
    </div>
  );
}
