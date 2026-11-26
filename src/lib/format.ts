export function statusClassName(status: number | null): string {
  if (status == null) return "bg-zinc-500/15 text-zinc-400 border-zinc-500/30";
  if (status < 300) return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
  if (status < 400) return "bg-sky-500/15 text-sky-400 border-sky-500/30";
  if (status < 500) return "bg-amber-500/15 text-amber-400 border-amber-500/30";
  return "bg-red-500/15 text-red-400 border-red-500/30";
}

/** Hex color for a status code, used for chart dots. */
export function statusDotColor(status: number | null): string {
  if (status == null) return "#71717a"; // network error — gray
  if (status === 404) return "#f87171"; // red
  if (status < 300) return "#34d399"; // 2xx — green
  if (status < 400) return "#38bdf8"; // 3xx — sky
  if (status < 500) return "#fbbf24"; // other 4xx — yellow
  return "#f87171"; // 5xx — red
}

export function methodClassName(method: string): string {
  switch (method) {
    case "GET":
      return "text-emerald-400";
    case "POST":
      return "text-amber-400";
    case "PUT":
    case "PATCH":
      return "text-sky-400";
    case "DELETE":
      return "text-red-400";
    case "WS":
      return "text-violet-400";
    default:
      return "text-zinc-400";
  }
}

export function formatMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function prettyBody(raw: string | null): string {
  if (!raw) return "";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}
