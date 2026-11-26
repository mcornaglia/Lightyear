import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { HttpBindings } from "@hono/node-server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { eq } from "drizzle-orm";
import { projects } from "@db/schema";
import { appRouter } from "./router";
import { createContext } from "./context";
import { authApp } from "./auth";
import { startScheduler } from "./scheduler";
import { env } from "./lib/env";
import { getDb } from "./queries/connection";
import { createNode, readTree, updateNode } from "./treeStore";
import { isProjectZHosted, removeTreeNode, syncTree } from "./tree";
import type { NodeType } from "../shared/tree";

const app = new Hono<{ Bindings: HttpBindings }>();

// Only this machine may call Lightyear (it sends requests with stored credentials): a loopback Host stops
// DNS-rebinding pages and a foreign Origin (another website posting here) is refused.
const loopback = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
app.use(async (c, next) => {
  const origin = c.req.header("origin");
  let originHost: string | null = null;
  try {
    originHost = origin ? new URL(origin).hostname : null;
  } catch {
    return c.text("Forbidden", 403);
  }
  const host = (c.req.header("host") ?? "").replace(/:\d+$/, "");
  if (!loopback.has(host) || (origin && !loopback.has(originHost!))) {
    return c.text("Forbidden", 403);
  }
  await next();
});

app.use(bodyLimit({ maxSize: 50 * 1024 * 1024 }));

// Runtime mode info (standalone vs hosted in Project Z)
app.get("/api/runtime", (c) =>
  c.json({
    hostMode: isProjectZHosted() ? "project-z" : "standalone",
    basePath: (process.env.LIGHTYEAR_BASE_PATH || "/").replace(/\/+$/, "") || "/",
  }),
);

// Entra SSO endpoints (interactive sign-in + session): /api/auth/*
app.route("/api/auth", authApp);

// Local hierarchy API (used in standalone mode)
app.get("/api/tree", async (c) => {
  await syncTree();
  return c.json({ nodes: readTree().nodes });
});

app.post("/api/tree/nodes", async (c) => {
  try {
    const body = await c.req.json<{ parentId?: string | null; type: NodeType; name: string }>();
    const node = createNode({
      parentId: body.parentId ?? null,
      type: body.type,
      name: body.name,
    });
    await syncTree();
    return c.json({ node }, 201);
  } catch (error) {
    const err = error as Error & { status?: number };
    return c.json({ error: err.message || "Could not create node." }, (err.status ?? 400) as 400);
  }
});

app.patch("/api/tree/nodes/:id", async (c) => {
  try {
    const body = await c.req.json<{ name?: string; parentId?: string | null; sortOrder?: number }>();
    const node = updateNode(c.req.param("id"), body);
    await syncTree();
    return c.json({ node });
  } catch (error) {
    const err = error as Error & { status?: number };
    return c.json({ error: err.message || "Could not update node." }, (err.status ?? 400) as 400);
  }
});

app.delete("/api/tree/nodes/:id", async (c) => {
  try {
    const deleted = await removeTreeNode(c.req.param("id"));
    await syncTree();
    return c.json({ deleted });
  } catch (error) {
    const err = error as Error & { status?: number };
    return c.json({ error: err.message || "Could not delete node." }, (err.status ?? 400) as 400);
  }
});

// Project Z internal bridge: mirrors shared /projects CRUD into Lightyear's numeric projects table.
app.post("/api/platform-projects", async (c) => {
  if (c.req.header("x-project-z-internal") !== "1") {
    return c.json({ error: "Manage projects from /projects." }, 403);
  }
  const body = await c.req.json<{ name?: string; nodeId?: string }>();
  const name = String(body.name ?? "").trim().slice(0, 255);
  const nodeId = String(body.nodeId ?? "").trim() || null;
  if (!name) return c.json({ error: "Provide a project name." }, 400);
  const existing = await getDb().query.projects.findFirst({
    where: nodeId ? eq(projects.nodeId, nodeId) : eq(projects.name, name),
  });
  if (existing) return c.json({ id: existing.id }, 200);
  const [{ id }] = await getDb().insert(projects).values({ name, nodeId }).returning({ id: projects.id });
  return c.json({ id }, 201);
});

app.patch("/api/platform-projects/:id", async (c) => {
  if (c.req.header("x-project-z-internal") !== "1") {
    return c.json({ error: "Manage projects from /projects." }, 403);
  }
  const body = await c.req.json<{ name?: string }>();
  const name = String(body.name ?? "").trim().slice(0, 255);
  if (!name) return c.json({ error: "Provide a project name." }, 400);
  await getDb().update(projects).set({ name }).where(eq(projects.id, Number(c.req.param("id"))));
  return c.json({ ok: true });
});

app.delete("/api/platform-projects/:id", async (c) => {
  if (c.req.header("x-project-z-internal") !== "1") {
    return c.json({ error: "Manage projects from /projects." }, 403);
  }
  await getDb().delete(projects).where(eq(projects.id, Number(c.req.param("id"))));
  return c.json({ ok: true });
});

app.use("/api/trpc/*", async (c) => {
  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req: c.req.raw,
    router: appRouter,
    createContext,
  });
});

app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

startScheduler();

export default app;

if (env.isProduction) {
  const { serve } = await import("@hono/node-server");
  const { serveStaticFiles } = await import("./lib/vite");
  serveStaticFiles(app);

  const port = parseInt(process.env.PORT || "3000", 10);
  serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () => {
    console.log(
      `Lightyear (LY) running on http://127.0.0.1:${port}${process.env.LIGHTYEAR_BASE_PATH || "/"} (${isProjectZHosted() ? "Project Z host mode" : "standalone"})`,
    );
  });
}
