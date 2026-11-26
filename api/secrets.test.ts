import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeRequest } from "./runner";

let server: Server;
let base = "";
let received = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      received = `${req.headers["x-key"]} ${body}`;
      res.writeHead(200).end("ok");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

describe("secret variables", () => {
  it("are sent as-is but blanked in the recorded request", async () => {
    const outcome = await executeRequest(
      {
        method: "POST",
        url: `${base}/x`,
        headers: JSON.stringify([{ key: "X-Key", value: "{{$$apiKey}}", enabled: true }]),
        body: '{"password":"{{$$pwd}}","user":"{{user}}"}',
        bodyType: "json",
        timeoutMs: 0,
        authType: "none",
        bearerToken: null,
        basicUsername: null,
        basicPassword: null,
        authScope: null,
      },
      [
        { key: "$$apiKey", value: "k-12345", enabled: true },
        { key: "$$pwd", value: "hunter2", enabled: true },
        { key: "user", value: "me", enabled: true },
      ],
    );
    expect(received).toBe('k-12345 {"password":"hunter2","user":"me"}');
    expect(outcome.requestHeaders["X-Key"]).toBe("[secret]");
    expect(outcome.requestBody).toBe('{"password":"[secret]","user":"me"}');
  });
});
