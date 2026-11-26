import { trpc } from "@/providers/trpc";

export type HostMode = "standalone" | "project-z";

/** Resolves a public asset path under the active Vite base path (/ standalone, /lightyear/ in Project Z). */
export function assetUrl(relativePath: string): string {
  const base = import.meta.env.BASE_URL || "/";
  const cleanBase = base.endsWith("/") ? base : `${base}/`;
  return `${cleanBase}${relativePath.replace(/^\/+/, "")}`;
}

export function useRuntime() {
  const query = trpc.runtime.useQuery(undefined, {
    staleTime: Infinity,
    retry: false,
  });
  const hostMode: HostMode = query.data?.hostMode ?? "standalone";
  return {
    hostMode,
    isProjectZ: hostMode === "project-z",
    isLoaded: !query.isLoading,
    basePath: query.data?.basePath ?? (import.meta.env.BASE_URL || "/"),
  };
}

let pzScriptsLoaded = false;

/** Loads Project Z's shared <pz-shell> rail and <pz-report> drawer from the gateway origin when hosted. */
export function ensureProjectZScripts() {
  if (pzScriptsLoaded || typeof document === "undefined") return;
  pzScriptsLoaded = true;
  for (const src of [
    "/platform/tokens/shell/pz-shell.js",
    "/platform/tokens/shell/pz-report.js",
  ]) {
    if (document.querySelector(`script[src="${src}"]`)) continue;
    const script = document.createElement("script");
    script.type = "module";
    script.src = src;
    document.head.appendChild(script);
  }
}

export type SharedAppId = "lightyear" | "cosmoman" | "winston" | "echo" | "remio" | "point-tracker";

export const PROJECT_Z_APPS: Record<
  SharedAppId,
  { name: string; href: string; mark: string; param: string }
> = {
  lightyear: { name: "Lightyear", href: "/lightyear", mark: "/brand/lightyear-logo.png", param: "request" },
  cosmoman: { name: "Lightyear", href: "/lightyear", mark: "/brand/lightyear-logo.png", param: "request" },
  winston: { name: "Winston", href: "/winston", mark: "/brand/winston-eye.png", param: "plan" },
  echo: { name: "Echo", href: "/echo", mark: "/brand/echo-logo.svg", param: "recording" },
  remio: { name: "Remio", href: "/remio", mark: "/brand/remio-mark.svg", param: "plan" },
  "point-tracker": {
    name: "TrackerBuster",
    href: "/point-tracker",
    mark: "/brand/trackerbuster-mark.svg",
    param: "tracker",
  },
};

export interface SharedItem {
  app: SharedAppId;
  id: string;
  nodeId: string | null | undefined;
  label: string;
}

const OTHERS_KEY = "pz-tree.showOthers";

export const showOthers = () => {
  try {
    return localStorage.getItem(OTHERS_KEY) === "1";
  } catch {
    return false;
  }
};

export const setShowOthers = (on: boolean) => {
  try {
    localStorage.setItem(OTHERS_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
};

export const sharedItemUrl = (item: SharedItem) =>
  `${PROJECT_Z_APPS[item.app].href}?${PROJECT_Z_APPS[item.app].param}=${encodeURIComponent(item.id)}`;

export async function loadSharedProjectZItems(): Promise<SharedItem[]> {
  let items: SharedItem[] = [];
  try {
    const res = await fetch("/api/platform/items");
    if (res.ok) {
      const data = (await res.json()) as { items?: SharedItem[] };
      items = data.items || [];
    }
  } catch {
    /* ignore */
  }
  try {
    const trackers = JSON.parse(localStorage.getItem("pointTracker.trackers") || "[]") as Array<{
      id: string;
      nodeId?: string;
      name: string;
    }>;
    items = items.concat(
      trackers.map((t) => ({
        app: "point-tracker" as const,
        id: String(t.id),
        nodeId: t.nodeId,
        label: t.name,
      })),
    );
  } catch {
    /* ignore */
  }
  return items.filter(
    (item) => item.app !== "lightyear" && item.app !== "cosmoman" && Boolean(PROJECT_Z_APPS[item.app]),
  );
}
