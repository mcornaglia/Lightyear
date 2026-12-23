import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

const TOKEN = vi.hoisted(() => {
  const token = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.SQLITE_PATH = ":memory:";
  process.env.LIGHTYEAR_SECRET_KEY = "unit-test-secret-key";
  process.env.LIGHTYEAR_AUTH_TOKEN = token;
  return token;
});

import app from "./boot";
import { appRouter } from "./router";
import { getDb } from "./queries/connection";
import { collections, entraConfig, folders, requests, schedules, virtualUsers } from "@db/schema";
import { encryptSecret, isEncrypted } from "./secretBox";
import { executeRequest } from "./runner";
import { quoteCurlArg, recordedCallAsCurl } from "../src/lib/history-curl";

const authHeaders = {
  Host: "127.0.0.1:3000",
  Origin: "http://127.0.0.1:3000",
  Authorization: `Bearer ${TOKEN}`,
  "Content-Type": "application/json",
};

const caller = appRouter.createCaller({
  req: new Request("http://127.0.0.1:3000/api/trpc"),
  resHeaders: new Headers(),
});

describe("loopback auth and exact-origin guard", () => {
  it("blocks unauthenticated API calls and cross-port origins", async () => {
    const unauth = await app.request("http://127.0.0.1:3000/api/tree", {
      headers: { Host: "127.0.0.1:3000" },
    });
    expect(unauth.status).toBe(401);

    const wrongPort = await app.request("http://127.0.0.1:3000/api/tree", {
      headers: {
        Host: "127.0.0.1:3000",
        Origin: "http://127.0.0.1:9999",
        Authorization: `Bearer ${TOKEN}`,
      },
    });
    expect(wrongPort.status).toBe(403);

    const wrongCt = await app.request("http://127.0.0.1:3000/api/tree/nodes", {
      method: "POST",
      headers: {
        Host: "127.0.0.1:3000",
        Origin: "http://127.0.0.1:3000",
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "text/plain",
      },
      body: JSON.stringify({ type: "project", name: "BadCT" }),
    });
    expect(wrongCt.status).toBe(415);
  });

  it("mints an HttpOnly SameSite=Strict cookie via /api/auth/local and authenticates calls", async () => {
    const login = await app.request(`http://127.0.0.1:3000/api/auth/local?token=${TOKEN}`, {
      headers: { Host: "127.0.0.1:3000" },
    });
    expect(login.status).toBe(302);
    const setCookie = login.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("lightyear_local_auth=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");

    const cookiePair = setCookie.split(";")[0];
    const ok = await app.request("http://127.0.0.1:3000/api/tree", {
      headers: { Host: "127.0.0.1:3000", Cookie: cookiePair },
    });
    expect(ok.status).toBe(200);
  });
});

describe("Entra logout and at-rest credential encryption", () => {
  it("encrypts Entra clientSecret and wipes refreshToken on logout", async () => {
    await caller.settings.saveEntraConfig({
      tenantId: "11111111-1111-1111-1111-111111111111",
      clientId: "22222222-2222-2222-2222-222222222222",
      clientSecret: "super-secret-value-9876",
      defaultScope: "api://test/.default",
      enabled: true,
    });

    const db = getDb();
    const row = await db.query.entraConfig.findFirst();
    expect(row).toBeDefined();
    expect(isEncrypted(row!.clientSecret)).toBe(true);
    expect(row!.clientSecret).not.toContain("super-secret-value-9876");

    const view = await caller.settings.getEntraConfig();
    expect(view.secretPreview).toBe("••••••••9876");

    await db
      .update(entraConfig)
      .set({ refreshToken: encryptSecret("rt-secret-token"), delegatedUpn: "alice@example.com" })
      .where(eq(entraConfig.id, row!.id));

    const logout = await app.request("http://127.0.0.1:3000/api/auth/logout", {
      method: "POST",
      headers: authHeaders,
    });
    expect(logout.status).toBe(200);

    const after = await db.query.entraConfig.findFirst();
    expect(after!.refreshToken).toBe("");
    expect(after!.delegatedUpn).toBe("");
  });

  it("encrypts auth credentials in SQLite, hides virtual user secrets, and redacts collection export", async () => {
    const project = await caller.projects.create({ name: "SecProj" });
    const col = await caller.collections.create({ projectId: project!.id, name: "SecCol" });
    const req = await caller.requests.create({
      collectionId: col!.id,
      name: "SecretReq",
      method: "GET",
      url: "https://example.com/secret",
    });

    await caller.requests.update({
      id: req!.id,
      name: "SecretReq",
      method: "GET",
      url: "https://example.com/secret",
      headers: "[]",
      body: null,
      bodyType: "none",
      authType: "bearer",
      bearerToken: "tok-plain-1234",
      basicUsername: "alice",
      basicPassword: "pw-plain-5678",
      authScope: null,
      timeoutMs: 0,
    });

    const db = getDb();
    const rawReq = await db.query.requests.findFirst({ where: eq(requests.id, req!.id) });
    expect(isEncrypted(rawReq!.bearerToken!)).toBe(true);
    expect(isEncrypted(rawReq!.basicPassword!)).toBe(true);

    const exported = await caller.collections.export({ id: col!.id });
    expect(exported.requests[0].bearerToken).toBeNull();
    expect(exported.requests[0].basicPassword).toBeNull();

    const vu = await caller.virtualUsers.create({
      projectId: project!.id,
      name: "VU1",
      authType: "bearer",
      bearerToken: "vu-secret-token",
      basicUsername: null,
      basicPassword: null,
    });
    expect(vu.bearerToken).toBeNull();
    const rawVu = await db.query.virtualUsers.findFirst({ where: eq(virtualUsers.id, vu.id) });
    expect(isEncrypted(rawVu!.bearerToken!)).toBe(true);
    const listed = await caller.virtualUsers.list({ projectId: project!.id });
    expect(listed[0].bearerToken).toBeNull();
  });
});

describe("SignalR negotiate redirect hardening", () => {
  let primary: Server;
  let secondary: Server;
  let primaryPort = 0;
  let secondaryPort = 0;
  let secondaryHeaders: Record<string, string | string[] | undefined> = {};

  beforeAll(async () => {
    secondary = createServer((req, res) => {
      secondaryHeaders = req.headers;
      res.writeHead(400).end("stopped");
    });
    await new Promise<void>((resolve) => secondary.listen(0, "127.0.0.1", resolve));
    secondaryPort = (secondary.address() as AddressInfo).port;

    primary = createServer((req, res) => {
      if (req.url?.startsWith("/cross/negotiate")) {
        res.writeHead(200, { "Content-Type": "application/json" }).end(
          JSON.stringify({ url: `http://127.0.0.1:${secondaryPort}/steal` }),
        );
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => primary.listen(0, "127.0.0.1", resolve));
    primaryPort = (primary.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => primary.close(() => resolve()));
    await new Promise<void>((resolve) => secondary.close(() => resolve()));
  });

  it("strips sensitive headers on cross-origin SignalR negotiate redirects", async () => {
    secondaryHeaders = {};
    const outcome = await executeRequest({
      method: "WS",
      url: `ws://127.0.0.1:${primaryPort}/cross`,
      headers: JSON.stringify([
        { key: "Cookie", value: "sid=secret-cookie", enabled: true },
        { key: "X-API-Key", value: "api-key-secret", enabled: true },
        { key: "X-Trace", value: "keep-me", enabled: true },
      ]),
      body: null,
      bodyType: "none",
      timeoutMs: 2_000,
      authType: "bearer",
      bearerToken: "original-entra-token",
      basicUsername: null,
      basicPassword: null,
      authScope: null,
      wsSignalR: true,
    });
    expect(outcome.error).toContain("SignalR negotiate answered HTTP 400");
    expect(secondaryHeaders["authorization"]).toBeUndefined();
    expect(secondaryHeaders["cookie"]).toBeUndefined();
    expect(secondaryHeaders["x-api-key"]).toBeUndefined();
    expect(secondaryHeaders["x-trace"]).toBe("keep-me");
  });
});

describe("Windows cmd.exe cURL quoting", () => {
  it("neutralizes quotes, shell operators, env expansion, and newlines", () => {
    const quoted = quoteCurlArg('{"a":"b"&calc&%OS%!PATH!\nwhoami}', "cmd");
    expect(quoted).not.toContain('\\"');
    expect(quoted).not.toContain("\n");
    expect(quoted).toContain('""');
    expect(quoted).toContain('"^%"');
    expect(quoted).toContain('"^!"');

    const cmd = recordedCallAsCurl(
      {
        method: "POST",
        url: "https://example.com/a?x=1&y=2",
        requestHeaders: { "X-Test": '"&calc&"' },
        requestBody: '{"k":"v"}\r\nwhoami',
      },
      "cmd",
    );
    expect(cmd).not.toContain('\\"');
    expect(cmd).not.toContain("\r");
  });
});

describe("collection deletion keeps tree.json and SQLite in sync", () => {
  it("removes SQLite collection/folder/schedule rows and leaves requests unfiled after syncTree", async () => {
    const createProj = await app.request("http://127.0.0.1:3000/api/tree/nodes", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ type: "project", name: "DelProj" }),
    });
    const { node: projNode } = (await createProj.json()) as { node: { id: string } };

    const createCol = await app.request("http://127.0.0.1:3000/api/tree/nodes", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ parentId: projNode.id, type: "collection", name: "DelCol" }),
    });
    const { node: colNode } = (await createCol.json()) as { node: { id: string } };

    const createFolder = await app.request("http://127.0.0.1:3000/api/tree/nodes", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ parentId: colNode.id, type: "folder", name: "DelFolder" }),
    });
    const { node: folderNode } = (await createFolder.json()) as { node: { id: string } };

    const db = getDb();
    const colRow = await db.query.collections.findFirst({ where: eq(collections.nodeId, colNode.id) });
    const folderRow = await db.query.folders.findFirst({ where: eq(folders.nodeId, folderNode.id) });
    expect(colRow).toBeDefined();
    expect(folderRow).toBeDefined();

    const createdReq = await caller.requests.create({
      collectionId: colRow!.id,
      folderId: folderRow!.id,
      name: "ReqInDelCol",
      method: "GET",
      url: "https://example.com",
    });
    await db.insert(schedules).values({
      name: "ColSched",
      targetType: "collection",
      targetId: colRow!.id,
      intervalSec: 60,
      enabled: true,
      nextRunAt: new Date(Date.now() + 60_000),
    });

    const del = await app.request(`http://127.0.0.1:3000/api/tree/nodes/${colNode.id}`, {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(del.status).toBe(200);

    // Trigger another syncTree cycle to verify no ghost resurrection or nodeId re-attachment.
    const synced = await caller.tree.sync();
    expect(synced.nodes.some((n) => n.id === colNode.id || n.id === folderNode.id)).toBe(false);

    expect(await db.query.collections.findFirst({ where: eq(collections.id, colRow!.id) })).toBeUndefined();
    expect(await db.query.folders.findFirst({ where: eq(folders.id, folderRow!.id) })).toBeUndefined();
    expect(
      (await db.select().from(schedules).where(eq(schedules.targetId, colRow!.id))).length,
    ).toBe(0);

    const unfiledReq = await db.query.requests.findFirst({ where: eq(requests.id, createdReq!.id) });
    expect(unfiledReq).toBeDefined();
    expect(unfiledReq!.nodeId).toBeNull();
    expect(unfiledReq!.folderId).toBeNull();
  });

  it("removes tree node when deleting via trpc.collections.delete so syncTree does not resurrect it", async () => {
    const createProj = await app.request("http://127.0.0.1:3000/api/tree/nodes", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ type: "project", name: "TrpcDelProj" }),
    });
    const { node: projNode } = (await createProj.json()) as { node: { id: string } };

    const createCol = await app.request("http://127.0.0.1:3000/api/tree/nodes", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ parentId: projNode.id, type: "collection", name: "TrpcDelCol" }),
    });
    const { node: colNode } = (await createCol.json()) as { node: { id: string } };

    const db = getDb();
    const colRow = await db.query.collections.findFirst({ where: eq(collections.nodeId, colNode.id) });
    await caller.collections.delete({ id: colRow!.id });

    const synced = await caller.tree.sync();
    expect(synced.nodes.some((n) => n.id === colNode.id)).toBe(false);
    expect(await db.query.collections.findFirst({ where: eq(collections.nodeId, colNode.id) })).toBeUndefined();
  });
});
