import { useState } from "react";
import { createPortal } from "react-dom";
import { Search } from "lucide-react";
import { prettyBody } from "@/lib/format";

/** Lens icon that shows the instance's effective payload in a modal for as long as it is hovered. */
export function InstancePayloadLens({ name, url, body }: { name: string; url: string; body: string | null }) {
  const [open, setOpen] = useState(false);
  return <>
    <button
      type="button"
      title="Hover to preview the effective payload"
      aria-label={`Preview payload of ${name}`}
      className="shrink-0 text-zinc-500 hover:text-violet-400 focus:text-violet-400"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onClick={(event) => event.stopPropagation()}
    >
      <Search className="h-3 w-3" />
    </button>
    {open && createPortal(
      <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-black/50 p-6">
        <div role="dialog" aria-label={`Effective payload of ${name}`} className="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 text-zinc-100 shadow-2xl">
          <div className="border-b border-zinc-800 px-4 py-3">
            <p className="truncate text-sm font-medium">{name}</p>
            <p className="truncate font-mono text-xs text-zinc-500">{url}</p>
          </div>
          <pre className="min-h-0 flex-1 overflow-auto p-4 font-mono text-xs leading-5 text-violet-200">{body?.trim() ? prettyBody(body) : "This instance has no payload."}</pre>
        </div>
      </div>,
      document.body,
    )}
  </>;
}
