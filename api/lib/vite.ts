import type { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import fs from "fs";
import path from "path";

type App = Hono<{ Bindings: HttpBindings }>;

function resolveIndexPath(distPath: string): string {
  const base = (process.env.LIGHTYEAR_BASE_PATH || "/").replace(/^\/|\/$/g, "");
  if (base) {
    const nested = path.resolve(distPath, base, "index.html");
    if (fs.existsSync(nested)) return nested;
  }
  const rootIndex = path.resolve(distPath, "index.html");
  if (fs.existsSync(rootIndex)) return rootIndex;
  const lightyearIndex = path.resolve(distPath, "lightyear/index.html");
  if (fs.existsSync(lightyearIndex)) return lightyearIndex;
  return rootIndex;
}

export function serveStaticFiles(app: App) {
  const distPath = path.resolve(import.meta.dirname, "../dist/public");

  app.use("*", serveStatic({ root: "./dist/public" }));

  app.notFound((c) => {
    const accept = c.req.header("accept") ?? "";
    if (!accept.includes("text/html")) {
      return c.json({ error: "Not Found" }, 404);
    }
    const indexPath = resolveIndexPath(distPath);
    const content = fs.readFileSync(indexPath, "utf-8");
    return c.html(content);
  });
}
