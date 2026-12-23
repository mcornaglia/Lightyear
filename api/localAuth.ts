import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { dbPath } from "./queries/dbPath";
import { isProjectZHosted } from "./tree";

export const LOCAL_AUTH_COOKIE = "lightyear_local_auth";

let cachedToken: string | undefined;

function loadToken(): string {
  const fromEnv = process.env.LIGHTYEAR_AUTH_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  if (dbPath === ":memory:") return crypto.randomBytes(32).toString("hex");
  const file = path.join(path.dirname(dbPath), "auth.token");
  const read = () => fs.readFileSync(file, "utf8").trim();
  let token: string;
  try {
    token = read();
  } catch {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      fs.writeFileSync(file, crypto.randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
    } catch {
      // Another process created it first.
    }
    token = read();
  }
  if (token.length < 32) {
    throw new Error(`The local auth token file ${file} is invalid (expected at least 32 characters).`);
  }
  return token;
}

export function getLocalAuthToken(): string {
  return (cachedToken ??= loadToken());
}

/**
 * Local token auth is always enforced in standalone mode, and in Project Z
 * hosted mode whenever LIGHTYEAR_AUTH_TOKEN is explicitly configured.
 */
export function isLocalAuthRequired(): boolean {
  return !isProjectZHosted() || Boolean(process.env.LIGHTYEAR_AUTH_TOKEN?.trim());
}

function digest(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

export function verifyLocalAuthToken(candidate: string | null | undefined): boolean {
  if (!candidate) return false;
  const expected = getLocalAuthToken();
  return crypto.timingSafeEqual(digest(candidate), digest(expected));
}

export function isRequestAuthenticated(c: Context): boolean {
  if (!isLocalAuthRequired()) return true;
  const cookieToken = getCookie(c, LOCAL_AUTH_COOKIE);
  if (verifyLocalAuthToken(cookieToken)) return true;

  const headerToken = c.req.header("x-lightyear-token")?.trim();
  if (verifyLocalAuthToken(headerToken)) return true;

  const auth = c.req.header("authorization")?.trim();
  const bearer = auth?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (verifyLocalAuthToken(bearer)) return true;

  return false;
}

export function setLocalAuthCookie(c: Context, token: string): void {
  setCookie(c, LOCAL_AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "Strict",
    path: "/",
    maxAge: 365 * 24 * 60 * 60,
  });
}

export function isJsonContentType(c: Context): boolean {
  const ct = (c.req.header("content-type") ?? "").toLowerCase().split(";", 1)[0].trim();
  return ct === "application/json";
}
