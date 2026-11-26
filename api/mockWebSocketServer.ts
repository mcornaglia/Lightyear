// A tiny WebSocket server for tests and manual checks, with no dependency (RFC 6455 handshake and text frames).
// On connect it sends {"type":"welcome"}; every text message gets {"type":"echo","data":<message>} after
// `delayMs`. The message "close" makes it close the connection; "silent" gets no reply.
// Over HTTP, POST /push answers 202 and, after `delayMs`, pushes {"type":"pushed","data":<body>} to every
// open socket (the way an application reports work an HTTP call started); /fail answers 500.
// Socket handshakes on /denied get 401 and on /moved a 302, the way a gateway refuses them.
// SignalR: POST /signalr/negotiate hands out the id "tok-1", which /signalr sockets need; /azure/negotiate
// redirects there with a token, as Azure SignalR Service does.
// Run it alone: node api/mockWebSocketServer.ts [port] [delayMs]  (defaults 3999, 50).
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { pathToFileURL } from "node:url";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function frame(opcode: number, payload: Buffer) {
  const length = payload.length;
  const head =
    length < 126
      ? Buffer.from([0x80 | opcode, length])
      : length < 65_536
        ? Buffer.from([0x80 | opcode, 126, length >> 8, length & 255])
        : Buffer.concat([Buffer.from([0x80 | opcode, 127]), Buffer.alloc(8)]);
  if (length >= 65_536) head.writeBigUInt64BE(BigInt(length), 2);
  return Buffer.concat([head, payload]);
}

// Client frames are always masked. Returns the complete frames and the bytes still waiting for more data.
function readFrames(buffer: Buffer) {
  const frames: Array<{ opcode: number; payload: Buffer }> = [];
  let offset = 0;
  while (buffer.length - offset >= 6) {
    const opcode = buffer[offset] & 0x0f;
    let length = buffer[offset + 1] & 0x7f;
    let cursor = offset + 2;
    if (length === 126) { length = buffer.readUInt16BE(cursor); cursor += 2; }
    else if (length === 127) { length = Number(buffer.readBigUInt64BE(cursor)); cursor += 8; }
    if (buffer.length < cursor + 4 + length) break;
    const mask = buffer.subarray(cursor, cursor + 4);
    const payload = Buffer.from(buffer.subarray(cursor + 4, cursor + 4 + length));
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    frames.push({ opcode, payload });
    offset = cursor + 4 + length;
  }
  return { frames, rest: buffer.subarray(offset) };
}

export async function startMockWebSocketServer(port = 0, delayMs = 50) {
  const sockets = new Set<Duplex>();
  const server = createServer((req, res) => {
    if (req.url === "/fail") return res.writeHead(500).end("Failed on purpose");
    if (req.method === "POST" && req.url?.startsWith("/signalr/negotiate")) {
      return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
        negotiateVersion: 1, connectionId: "c-1", connectionToken: "tok-1",
        availableTransports: [{ transport: "WebSockets", transferFormats: ["Text", "Binary"] }],
      }));
    }
    if (req.method === "POST" && req.url?.startsWith("/azure/negotiate")) {
      const { port } = server.address() as AddressInfo;
      return res.writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ url: `http://127.0.0.1:${port}/signalr?hub=chat`, accessToken: "azure-token" }));
    }
    if (req.url !== "/push") return res.writeHead(404).end("Not found");
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      res.writeHead(202, { "Content-Type": "application/json" }).end('{"queued":true}');
      const pushed = frame(0x1, Buffer.from(JSON.stringify({ type: "pushed", data: body })));
      setTimeout(() => sockets.forEach((socket) => socket.writable && socket.write(pushed)), delayMs);
    });
  });
  server.on("upgrade", (req, socket) => {
    if (req.url === "/denied") return socket.end("HTTP/1.1 401 Unauthorized\r\nContent-Length: 13\r\n\r\nToken expired");
    if (req.url === "/moved") return socket.end("HTTP/1.1 302 Found\r\nLocation: /elsewhere\r\nContent-Length: 0\r\n\r\n");
    if (req.url?.startsWith("/signalr") && !req.url.includes("id=tok-1")) {
      return socket.end("HTTP/1.1 404 Not Found\r\nContent-Length: 25\r\n\r\nNo Connection with that ID");
    }
    const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}${GUID}`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    const send = (text: string) => socket.writable && socket.write(frame(0x1, Buffer.from(text)));
    send(JSON.stringify({ type: "welcome", authorization: req.headers.authorization ?? null, url: req.url }));
    let pending: Buffer = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      const { frames, rest } = readFrames(Buffer.concat([pending, chunk]));
      pending = rest;
      for (const { opcode, payload } of frames) {
        if (opcode === 0x8) { socket.end(frame(0x8, payload)); return; }
        if (opcode !== 0x1) continue;
        const text = payload.toString();
        if (text === "close") { socket.end(frame(0x8, Buffer.from([0x03, 0xe8]))); return; }
        if (text !== "silent") setTimeout(() => send(JSON.stringify({ type: "echo", data: text })), delayMs);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const { port: boundPort } = server.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${boundPort}`,
    httpUrl: `http://127.0.0.1:${boundPort}`,
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mock = await startMockWebSocketServer(Number(process.argv[2] ?? 3999), Number(process.argv[3] ?? 50));
  console.log(`Mock WebSocket server on ${mock.url} (HTTP push: POST ${mock.httpUrl}/push)`);
}
