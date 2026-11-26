import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeRequest } from "./runner";

let server: Server;
let base = "";
let logins = 0;
const seen: Array<string | undefined> = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/login") {
      logins++;
      res.writeHead(302, { "Set-Cookie": [`sid=s${logins}; Path=/; HttpOnly`, "other=1"], Location: "/home" }).end();
      return;
    }
    seen.push(req.headers.cookie);
    if (!req.headers.cookie?.includes("sid=s")) return void res.writeHead(302, { Location: "/api/Account/Login?ReturnUrl=%2Fdata" }).end();
    // The first session is rejected, as if it had expired.
    if (req.headers.cookie.includes("sid=s1")) return void res.writeHead(401).end();
    res.writeHead(200).end("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const request = (url: string, login?: object) => ({
  method: "GET" as const,
  url,
  headers: "[]",
  body: "",
  bodyType: "none" as const,
  timeoutMs: 0,
  authType: login ? ("session" as const) : ("none" as const),
  bearerToken: null,
  basicUsername: null,
  basicPassword: null,
  authScope: login ? JSON.stringify(login) : null,
});

describe("session login auth", () => {
  it("signs in, sends the cookie, and signs in again when the session is rejected", async () => {
    const login = { url: "{{base}}/login", method: "POST" as const, bodyType: "json" as const, body: '{"u":"{{user}}"}' };
    const variables = [
      { key: "base", value: base, enabled: true },
      { key: "user", value: "me", enabled: true },
    ];
    const outcome = await executeRequest(request(`${base}/data`, login), variables);
    expect(outcome.statusCode).toBe(200);
    expect(logins).toBe(2);
    expect(seen).toEqual(["sid=s1; other=1", "sid=s2; other=1"]);

    // The fresh session is reused, not signed in again.
    expect((await executeRequest(request(`${base}/data`, login), variables)).statusCode).toBe(200);
    expect(logins).toBe(2);
  });

  it("does not sign in without a login", async () => {
    const outcome = await executeRequest(request(`${base}/data`));
    expect(outcome.statusCode).toBe(302);
    expect(outcome.responseHeaders?.location).toContain("/api/Account/Login");
  });
});
