import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMockWebSocketServer } from "./mockWebSocketServer";
import { wsExchange } from "./websocketExchange";
import { executeRequest } from "./runner";

// Everything runs against the local mock server: it greets with {"type":"welcome"} and echoes (or pushes) after 60 ms.
let mock: Awaited<ReturnType<typeof startMockWebSocketServer>>;
beforeAll(async () => {
  mock = await startMockWebSocketServer(0, 60);
});
afterAll(() => mock.close());

const exchange = (message: string | null, match: string, timeoutMs = 2_000) =>
  wsExchange({ url: mock.url, headers: {}, message, match, timeoutMs });

describe("WebSocket exchange", () => {
  it("skips messages until one contains the awaited text and times the reply", async () => {
    const result = await exchange("ping", '"echo"');
    expect(JSON.parse(result.reply)).toEqual({ type: "echo", data: "ping" });
    expect(result.messages).toHaveLength(2);
    expect(result.firstMessageMs).toBeLessThan(result.replyMs);
    expect(result.replyMs).toBeGreaterThanOrEqual(50);
    expect(result.connectMs).toBeGreaterThanOrEqual(0);
  });

  it("takes the first message when nothing is awaited", async () => {
    const result = await exchange(null, "");
    expect(JSON.parse(result.reply).type).toBe("welcome");
  });

  it("fails when the awaited reply does not arrive in time", async () => {
    await expect(exchange("silent", "echo", 300)).rejects.toThrow('No message containing "echo" within 300 ms.');
  });

  it("fails when the server closes before replying", async () => {
    await expect(exchange("close", "echo")).rejects.toThrow("The server closed the connection");
  });

  it("fails clearly when nothing listens", async () => {
    await expect(
      wsExchange({ url: "ws://127.0.0.1:1", headers: {}, message: null, match: "", timeoutMs: 2_000 }),
    ).rejects.toThrow(/WebSocket connection failed|closed the connection/);
  });

  it("reports what the server answered when it refuses the handshake", async () => {
    const at = (path: string) =>
      wsExchange({ url: `${mock.url}${path}`, headers: {}, message: null, match: "", timeoutMs: 2_000 });
    await expect(at("/denied")).rejects.toThrow(
      "WebSocket connection failed: the server answered HTTP 401 instead of 101 Switching Protocols (Token expired).",
    );
    await expect(at("/moved")).rejects.toThrow("HTTP 302 redirecting to /elsewhere instead of 101");
  });
});

describe("WS requests in the runner", () => {
  it("interpolates variables, sends auth headers and reports the timings", async () => {
    const outcome = await executeRequest(
      {
        method: "WS",
        url: "{{wsUrl}}",
        headers: "[]",
        body: '{"op":"{{op}}"}',
        bodyType: "json",
        timeoutMs: 0,
        authType: "bearer",
        bearerToken: "mock-token",
        basicUsername: null,
        basicPassword: null,
        authScope: null,
        wsMatch: "echo",
      },
      [
        { key: "wsUrl", value: mock.url, enabled: true },
        { key: "op", value: "subscribe", enabled: true },
      ],
    );
    expect(outcome.error).toBeNull();
    expect(outcome.statusCode).toBe(101);
    expect(JSON.parse(outcome.responseSnippet!)).toEqual({ type: "echo", data: '{"op":"subscribe"}' });
    expect(outcome.latencyMs).toBe(Number(outcome.responseHeaders!["ws-reply-ms"]));
    const log = JSON.parse(outcome.responseHeaders!["ws-message-log"]);
    expect(JSON.parse(log[0].data).authorization).toBe("Bearer mock-token");
  });

  it("puts the bearer token in the socket URL when asked", async () => {
    const run = (authType: "bearer" | "none") =>
      executeRequest({
        method: "WS", url: `${mock.url}/hub?x=1`, headers: "[]", body: null, bodyType: "none", timeoutMs: 2_000,
        authType, bearerToken: "a b+c", basicUsername: null, basicPassword: null, authScope: null, wsMatch: "welcome",
        wsTokenInUrl: true,
      });
    const outcome = await run("bearer");
    expect(outcome.error).toBeNull();
    expect(JSON.parse(outcome.responseSnippet!).url).toBe("/hub?x=1&access_token=a+b%2Bc");
    expect((await run("none")).error).toContain("needs a bearer token");
  });

  it("negotiates a SignalR connection id, following Azure's redirect", async () => {
    const run = (path: string) =>
      executeRequest({
        method: "WS", url: `${mock.url}${path}`, headers: "[]", body: null, bodyType: "none", timeoutMs: 2_000,
        authType: "bearer", bearerToken: "app-token", basicUsername: null, basicPassword: null, authScope: null,
        wsMatch: "welcome", wsSignalR: true, wsTokenInUrl: true,
      });
    const direct = await run("/signalr?id=stale");
    expect(direct.error).toBeNull();
    expect(JSON.parse(direct.responseSnippet!).url).toBe("/signalr?id=tok-1&access_token=app-token");
    const azure = JSON.parse((await run("/azure")).responseSnippet!);
    expect(azure.url).toBe("/signalr?hub=chat&id=tok-1&access_token=azure-token");
    expect(azure.authorization).toBe("Bearer azure-token");
  });

  it("reports a missing reply as a failed run", async () => {
    const outcome = await executeRequest(
      {
        method: "WS", url: mock.url, headers: "[]", body: "silent", bodyType: "text", timeoutMs: 300,
        authType: "none", bearerToken: null, basicUsername: null, basicPassword: null, authScope: null, wsMatch: "echo",
      },
    );
    expect(outcome.statusCode).toBeNull();
    expect(outcome.error).toContain('No message containing "echo"');
  });
});

describe("HTTP requests that listen on a socket", () => {
  // POST /push answers 202 at once and pushes {"type":"pushed"} on the socket 60 ms later.
  const listening = (overrides: Partial<Parameters<typeof executeRequest>[0]>) =>
    executeRequest({
      method: "POST", url: `${mock.httpUrl}/push`, headers: "[]", body: "job-1", bodyType: "text", timeoutMs: 2_000,
      authType: "none", bearerToken: null, basicUsername: null, basicPassword: null, authScope: null,
      wsListenUrl: mock.url, wsMatch: '"pushed"', ...overrides,
    });

  it("sends the call once the socket is open and times the pushed message", async () => {
    const outcome = await listening({ wsListenMessage: "subscribe" });
    expect(outcome.error).toBeNull();
    expect(outcome.statusCode).toBe(202);
    expect(outcome.responseSnippet).toBe('{"queued":true}');
    const headers = outcome.responseHeaders!;
    expect(outcome.latencyMs).toBe(Number(headers["ws-reply-ms"]));
    expect(outcome.latencyMs).toBeGreaterThanOrEqual(50);
    expect(Number(headers["ws-http-ms"])).toBeLessThan(outcome.latencyMs);
    const log = JSON.parse(headers["ws-message-log"]).map((m: { data: string }) => JSON.parse(m.data));
    expect(log.map((m: { type: string }) => m.type)).toEqual(["welcome", "echo", "pushed"]);
    expect(log[2].data).toBe("job-1");
  });

  it("records every message until the timeout when nothing is awaited", async () => {
    const outcome = await listening({ wsMatch: null, timeoutMs: 400 });
    expect(outcome.error).toBeNull();
    expect(outcome.statusCode).toBe(202);
    expect(outcome.responseHeaders!["ws-messages-received"]).toBe("2");
  });

  it("fails the run, keeping the HTTP response, when the awaited message never comes", async () => {
    const outcome = await listening({ wsMatch: "never", timeoutMs: 300 });
    expect(outcome.statusCode).toBeNull();
    expect(outcome.error).toMatch(/^HTTP 202 in \d+ ms, but the socket failed: No message containing "never" within 300 ms\.$/);
    expect(outcome.responseSnippet).toBe('{"queued":true}');
  });

  it("returns a failed call at once without waiting on the socket", async () => {
    const outcome = await listening({ url: `${mock.httpUrl}/fail`, timeoutMs: 5_000 });
    expect(outcome.statusCode).toBe(500);
    expect(outcome.error).toBeNull();
    expect(outcome.latencyMs).toBeLessThan(1_000);
  });
});
