import { randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { WebSocket, type Dispatcher } from "undici";
import type { TlsSettings } from "./tlsConfig";

/** Waiting for a reply that never comes must end: a WS request with "no timeout" still stops after this. */
export const WS_DEFAULT_TIMEOUT_MS = 30_000;
const MAX_LOGGED_MESSAGES = 50;
const MAX_LOGGED_CHARS = 4_000;

export type WsExchangeResult = {
  /** Handshake: from the connect call until the socket is open. */
  connectMs: number;
  /** From the message being sent (or the socket opening) until the first message arrives. */
  firstMessageMs: number;
  /** From the message being sent (or the socket opening) until the awaited reply arrives. */
  replyMs: number;
  reply: string;
  /** Every message received until the reply, with its time since the message was sent (or the socket opened). */
  messages: Array<{ atMs: number; data: string }>;
};

/**
 * Undici never says why a handshake failed, so it is repeated with node:http to read what the server answered.
 * Returns the end of the error message: ": the server answered HTTP 401 ..." or "." when nothing more is known.
 */
export function describeHandshakeFailure(url: string, headers: Record<string, string>, tls?: TlsSettings): Promise<string> {
  return new Promise((resolve) => {
    try {
      const target = new URL(url);
      const secure = target.protocol === "wss:" || target.protocol === "https:";
      target.protocol = secure ? "https:" : "http:";
      const req = (secure ? httpsRequest : httpRequest)(target, {
        headers: {
          ...headers,
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Version": "13",
          "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        },
        rejectUnauthorized: tls?.validateCertificates ?? true,
        ca: tls?.caCert.trim() || undefined,
        timeout: 5_000,
      });
      req.on("response", (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => body.length < 300 && (body += chunk));
        res.on("end", () => {
          const location = res.headers.location ? ` redirecting to ${res.headers.location}` : "";
          const text = body.trim().slice(0, 300);
          resolve(`: the server answered HTTP ${res.statusCode}${location} instead of 101 Switching Protocols${text ? ` (${text})` : ""}.`);
        });
      });
      // It upgraded this time: whatever failed before is gone.
      req.on("upgrade", (_res, socket) => {
        socket.destroy();
        resolve(".");
      });
      req.on("timeout", () => req.destroy(new Error("no answer to the handshake within 5 s")));
      req.on("error", (error) => resolve(`: ${error.message}`));
      req.end();
    } catch (error) {
      resolve(error instanceof Error ? `: ${error.message}` : ".");
    }
  });
}

/**
 * One WebSocket round trip: connect, send `message` (if any), wait for the first message
 * containing `match` (any message when empty), then close.
 *
 * With `trigger` (the HTTP call that should make the server push), it runs right after
 * `message` and the exchange also waits for it to finish; when `match` is empty every
 * message is collected until the timeout instead, and the first one is the reply.
 */
export function wsExchange<T = undefined>(options: {
  url: string;
  headers: Record<string, string>;
  message: string | null;
  match: string;
  timeoutMs: number;
  signal?: AbortSignal;
  dispatcher?: Dispatcher;
  /** The dispatcher's TLS settings, used to repeat a failed handshake and report the server's answer. */
  tls?: TlsSettings;
  trigger?: () => Promise<T>;
}): Promise<WsExchangeResult & { triggered: T | undefined }> {
  const { url, headers, message, match, timeoutMs, signal, dispatcher, tls, trigger } = options;
  return new Promise((resolve, reject) => {
    const started = performance.now();
    let opened = started;
    const messages: WsExchangeResult["messages"] = [];
    let connectMs = 0;
    let reply: { atMs: number; data: string } | null = null;
    // Set once the trigger has finished (at once without one).
    let triggered: { value: T | undefined } | null = trigger ? null : { value: undefined };
    const collectAll = trigger != null && !match;
    let done = false;
    let wasOpen = false;
    // Set while a failed handshake is being repeated: the close event that follows the error must wait for it.
    let failing = false;

    const ws = new WebSocket(url, { headers, dispatcher });
    ws.binaryType = "arraybuffer";
    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) ws.close();
      settle();
    };
    const settleIfReady = () => {
      if (!reply || !triggered) return;
      const result = {
        connectMs,
        firstMessageMs: messages[0]?.atMs ?? reply.atMs,
        replyMs: reply.atMs,
        reply: reply.data,
        messages,
        triggered: triggered.value,
      };
      finish(() => resolve(result));
    };
    const awaited = match ? `a message containing "${match}"` : "a message";
    const timer = setTimeout(() => {
      if (collectAll && messages.length > 0 && triggered) {
        reply = messages[0];
        return settleIfReady();
      }
      finish(() => reject(new Error(`No ${awaited.slice(2)} within ${timeoutMs} ms.`)));
    }, timeoutMs);
    const onAbort = () => finish(() => reject(Object.assign(new Error("Stopped."), { name: "AbortError" })));
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });

    ws.addEventListener("open", () => {
      wasOpen = true;
      opened = performance.now();
      connectMs = Math.round(opened - started);
      if (message != null) ws.send(message);
      trigger?.().then(
        (value) => {
          triggered = { value };
          settleIfReady();
        },
        (error) => finish(() => reject(error)),
      );
    });
    ws.addEventListener("message", (event) => {
      const atMs = Math.round(performance.now() - opened);
      const data = typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data as ArrayBuffer);
      if (messages.length < MAX_LOGGED_MESSAGES) messages.push({ atMs, data: data.slice(0, MAX_LOGGED_CHARS) });
      if (collectAll || reply || (match && !data.includes(match))) return;
      // The pushed message can beat the HTTP response: keep it and wait for the trigger.
      reply = { atMs, data };
      settleIfReady();
    });
    ws.addEventListener("error", () => {
      if (done) return;
      if (wasOpen) {
        // The close event that follows reports the code, and keeps what was collected.
        return;
      }
      failing = true;
      clearTimeout(timer);
      void describeHandshakeFailure(url, headers, tls).then((detail) =>
        finish(() => reject(new Error(`WebSocket connection failed${detail}`))),
      );
    });
    ws.addEventListener("close", (event) => {
      if (failing) return;
      if (collectAll && messages.length > 0 && triggered) {
        reply = messages[0];
        return settleIfReady();
      }
      finish(() => reject(new Error(`The server closed the connection (code ${event.code}${event.reason ? `, ${event.reason}` : ""}) before ${awaited} arrived.`)));
    });
  });
}
