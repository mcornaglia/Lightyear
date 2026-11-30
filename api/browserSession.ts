import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { WebSocket, fetch as undiciFetch } from "undici";
import { dbPath } from "./queries/dbPath";
import { decryptSecret, encryptSecret } from "./secretBox";
import { interpolateVariables, type ProjectVariable } from "./requestPayload";
import { getRequestDispatcher } from "./tlsConfig";
import { looksLoggedOut } from "./sessionCookie";
import type { BrowserAuth, SessionCheck } from "../src/lib/browserAuth";

// Browser session auth: Lightyear keeps one Edge/Chrome with a profile of its own (data/browser-profiles/lightyear), so
// a sign-in survives restarts and later sign-ins reuse it. The user signs in there; the cookies are read over the
// DevTools protocol and stored encrypted for the hierarchy level that owns the auth, per site (one per environment).

export type StoredCookie = { name: string; value: string; domain: string; path: string; expires: number; secure: boolean };
type StoredSession = { capturedAt: number; cookies: StoredCookie[] };

const dataDir = dbPath === ":memory:" ? null : path.dirname(dbPath);
const SESSIONS_FILE = dataDir && path.join(dataDir, "browser-sessions.json");
const PROFILE_DIR = path.join(dataDir ?? path.resolve(process.cwd(), "data"), "browser-profiles", "lightyear");
const SIGN_IN_LIMIT_MS = 10 * 60_000;
const REFRESH_REUSE_MS = 30_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The page to sign in at, with the variables of the environment filled in. */
export function browserSiteUrl(auth: BrowserAuth, variables: ProjectVariable[]) {
  const raw = interpolateVariables(auth.url.trim(), variables, "browser sign-in URL");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`The browser sign-in URL is not a valid URL: ${raw || "(empty)"}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("The browser sign-in URL must start with http:// or https://.");
  return url.href;
}

/** owner: the level whose auth it is, e.g. "folder:7". Each site (environment) of a level keeps its own session. */
export const sessionKey = (owner: string | null | undefined, siteUrl: string) => `${owner ?? ""}|${new URL(siteUrl).origin}`;

// --- Stored sessions --------------------------------------------------------

let memoryStore: Record<string, string> = {};

function readStore(): Record<string, string> {
  if (!SESSIONS_FILE) return memoryStore;
  try {
    return JSON.parse(fs.readFileSync(SESSIONS_FILE, "utf8"));
  } catch {
    return {};
  }
}

function writeStore(store: Record<string, string>) {
  if (!SESSIONS_FILE) {
    memoryStore = store;
    return;
  }
  fs.mkdirSync(path.dirname(SESSIONS_FILE), { recursive: true });
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(store), { mode: 0o600 });
}

function loadSession(key: string): StoredSession | null {
  const sealed = readStore()[key];
  if (!sealed) return null;
  try {
    return JSON.parse(decryptSecret(sealed)) as StoredSession;
  } catch {
    // Sealed with another secret key: as good as signed out.
    return null;
  }
}

const cookieId = (cookie: StoredCookie) => `${cookie.name};${cookie.domain};${cookie.path}`;
const isExpired = (cookie: StoredCookie, now: number) => cookie.expires > 0 && cookie.expires * 1000 <= now;

/** Fresh cookies replace the stored ones of the same name; the other stored ones are kept (session cookies are not in a reopened profile). */
export function mergeCookies(stored: StoredCookie[], fresh: StoredCookie[], now = Date.now()) {
  const merged = new Map<string, StoredCookie>();
  for (const cookie of [...stored, ...fresh]) merged.set(cookieId(cookie), cookie);
  return [...merged.values()].filter((cookie) => !isExpired(cookie, now));
}

function saveSession(key: string, fresh: StoredCookie[]) {
  const cookies = mergeCookies(loadSession(key)?.cookies ?? [], fresh);
  writeStore({ ...readStore(), [key]: encryptSecret(JSON.stringify({ capturedAt: Date.now(), cookies } satisfies StoredSession)) });
  checks.delete(key);
}

const pathMatches = (requestPath: string, cookiePath: string) =>
  cookiePath === "/" || requestPath === cookiePath || requestPath.startsWith(cookiePath.endsWith("/") ? cookiePath : `${cookiePath}/`);

/** The cookies a browser would send to the URL: matching domain, path and security, not expired. */
export function cookiesFor(cookies: StoredCookie[], requestUrl: string, now = Date.now()) {
  const url = new URL(requestUrl);
  const host = url.hostname.toLowerCase();
  const secureScheme = url.protocol === "https:" || url.protocol === "wss:";
  return cookies
    .filter((cookie) => {
      if (isExpired(cookie, now) || (cookie.secure && !secureScheme)) return false;
      const domain = cookie.domain.toLowerCase();
      const domainMatches = domain.startsWith(".") ? host === domain.slice(1) || host.endsWith(domain) : host === domain;
      return domainMatches && pathMatches(url.pathname || "/", cookie.path || "/");
    })
    .sort((a, b) => b.path.length - a.path.length);
}

export function cookieHeaderFor(cookies: StoredCookie[], requestUrl: string, now = Date.now()) {
  return cookiesFor(cookies, requestUrl, now)
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
}

/** The Cookie header of the level's stored session on a site, for a request to requestUrl. */
export function browserCookieHeader(owner: string | null | undefined, siteUrl: string, requestUrl: string) {
  const session = loadSession(sessionKey(owner, siteUrl));
  if (!session) {
    throw new Error(`Not signed in to ${new URL(siteUrl).origin}: open the authentication and press Authenticate.`);
  }
  return cookieHeaderFor(session.cookies, requestUrl);
}

/** The exp of a cookie whose value is a JWT (in seconds), which can end the session before the cookie's own expiry. */
function jwtExpiry(value: string) {
  let raw = value;
  try {
    raw = decodeURIComponent(value);
  } catch {
    // Not URL-encoded.
  }
  const parts = raw.replace(/^Bearer\s+/i, "").split(".");
  if (parts.length !== 3) return null;
  try {
    const exp = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")).exp;
    return typeof exp === "number" && exp > 0 ? exp : null;
  } catch {
    return null;
  }
}

/**
 * When the session ends: the earliest expiry among the cookies sent to the site, from their Expires/Max-Age or a JWT
 * value's exp. Null when they are all session cookies, which last until the server drops the session.
 */
export function sessionExpiry(cookies: StoredCookie[], siteUrl: string, now = Date.now()) {
  const sent = cookiesFor(cookies, siteUrl, now);
  let expiresAt: number | null = null;
  let expiresBy: string | null = null;
  for (const cookie of sent) {
    for (const seconds of [cookie.expires > 0 ? cookie.expires : null, jwtExpiry(cookie.value)]) {
      if (seconds == null) continue;
      const at = Math.round(seconds * 1000);
      if (expiresAt == null || at < expiresAt) {
        expiresAt = at;
        expiresBy = cookie.name;
      }
    }
  }
  return { cookieCount: sent.length, cookieNames: sent.map((cookie) => cookie.name), expiresAt, expiresBy };
}

export function browserSessionStatus(owner: string, siteUrl: string, check?: { url: string; everyMs: number } | null) {
  const key = sessionKey(owner, siteUrl);
  const session = loadSession(key);
  const { cookieCount, cookieNames, expiresAt, expiresBy } = sessionExpiry(session?.cookies ?? [], siteUrl);
  if (check && cookieCount > 0) scheduleCheck(owner, siteUrl, check.url, check.everyMs);
  return {
    site: new URL(siteUrl).origin,
    authenticating: signIns.has(key),
    signedIn: cookieCount > 0,
    cookieCount,
    cookieNames,
    capturedAt: session?.capturedAt ?? null,
    expiresAt,
    expiresBy,
    check: (check && cookieCount > 0 && checks.get(key)?.checkUrl === check.url && checks.get(key)?.result) || null,
  };
}

// --- The browser ------------------------------------------------------------

function findBrowser() {
  const custom = process.env.LIGHTYEAR_BROWSER;
  if (custom) return custom;
  const env = process.env;
  const candidates =
    process.platform === "win32"
      ? [
          path.join(env["ProgramFiles(x86)"] ?? "", "Microsoft", "Edge", "Application", "msedge.exe"),
          path.join(env.ProgramFiles ?? "", "Microsoft", "Edge", "Application", "msedge.exe"),
          path.join(env.ProgramFiles ?? "", "Google", "Chrome", "Application", "chrome.exe"),
          path.join(env["ProgramFiles(x86)"] ?? "", "Google", "Chrome", "Application", "chrome.exe"),
          path.join(env.LOCALAPPDATA ?? "", "Google", "Chrome", "Application", "chrome.exe"),
        ]
      : process.platform === "darwin"
        ? [
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          ]
        : ["microsoft-edge", "google-chrome", "chromium", "chromium-browser"].flatMap((name) =>
            (env.PATH ?? "").split(path.delimiter).map((dir) => path.join(dir, name)),
          );
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error("No Edge or Chrome found. Install one, or set LIGHTYEAR_BROWSER to the browser's executable.");
  return found;
}

/** A minimal DevTools protocol client. */
class Cdp {
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private closeHandlers: Array<() => void> = [];
  private ws: WebSocket;
  closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string } };
      const call = message.id == null ? undefined : this.pending.get(message.id);
      if (!call) return;
      this.pending.delete(message.id!);
      if (message.error) call.reject(new Error(message.error.message));
      else call.resolve(message.result);
    });
    ws.addEventListener("close", () => {
      this.closed = true;
      for (const call of this.pending.values()) call.reject(new Error("The browser connection closed."));
      this.pending.clear();
      for (const handler of this.closeHandlers) handler();
    });
  }

  static connect(url: string) {
    return new Promise<Cdp>((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.addEventListener("open", () => resolve(new Cdp(ws)), { once: true });
      ws.addEventListener("error", () => reject(new Error("Could not connect to the browser.")), { once: true });
    });
  }

  send<T = unknown>(method: string, params: object = {}, sessionId?: string) {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`The browser did not answer ${method}.`)), 15_000);
      this.pending.set(id, {
        resolve: (value) => (clearTimeout(timer), resolve(value as T)),
        reject: (error) => (clearTimeout(timer), reject(error)),
      });
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  onClose(handler: () => void) {
    this.closeHandlers.push(handler);
  }

  close() {
    this.ws.close();
  }
}

const portFile = () => path.join(PROFILE_DIR, "DevToolsActivePort");

/** The browser on Lightyear's profile that is already running (also one started before a restart of Lightyear). */
async function attach() {
  try {
    const [port, socketPath] = fs.readFileSync(portFile(), "utf8").split("\n");
    if (!port || !socketPath) return null;
    return await Cdp.connect(`ws://127.0.0.1:${port.trim()}${socketPath.trim()}`);
  } catch {
    return null;
  }
}

async function launch(url: string, headless: boolean): Promise<{ cdp: Cdp; child: ChildProcess }> {
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  fs.rmSync(portFile(), { force: true });
  const child = spawn(
    findBrowser(),
    [
      `--user-data-dir=${PROFILE_DIR}`,
      // The browser picks the port and reports it in DevToolsActivePort; it listens on localhost only.
      "--remote-debugging-port=0",
      "--no-first-run",
      "--no-default-browser-check",
      ...(headless ? ["--headless=new"] : []),
      url,
    ],
    { stdio: "ignore" },
  );
  let spawnError: Error | null = null;
  child.once("error", (error) => (spawnError = error));

  for (const deadline = Date.now() + 20_000; Date.now() < deadline; await sleep(200)) {
    if (spawnError) throw spawnError;
    if (child.exitCode != null) throw new Error("The browser closed right after starting.");
    const cdp = await attach();
    if (cdp) return { cdp, child };
  }
  child.kill();
  throw new Error("The browser did not start in time.");
}

type Target = { targetId: string; type: string; url: string };
const pages = async (cdp: Cdp) =>
  (await cdp.send<{ targetInfos: Target[] }>("Target.getTargets")).targetInfos.filter((target) => target.type === "page");

async function firstPage(cdp: Cdp) {
  for (const deadline = Date.now() + 10_000; Date.now() < deadline; await sleep(200)) {
    const [page] = await pages(cdp);
    if (page) return page.targetId;
  }
  throw new Error("The browser opened no window.");
}

type CdpCookie = { name: string; value: string; domain: string; path: string; expires: number; secure: boolean };

async function readCookies(cdp: Cdp): Promise<StoredCookie[]> {
  const { cookies } = await cdp.send<{ cookies: CdpCookie[] }>("Storage.getCookies");
  return cookies.map(({ name, value, domain, path, expires, secure }) => ({ name, value, domain, path, expires, secure }));
}

// The visible browser, kept open between sign-ins.
let visible: Cdp | null = null;
// An out-of-sight renewal holding the profile, which only one browser can use at a time.
let headlessRun: Promise<unknown> | null = null;

async function visibleBrowser() {
  if (visible && !visible.closed) return visible;
  await headlessRun?.catch(() => undefined);
  const cdp = await attach();
  if (cdp) {
    cdp.onClose(() => visible === cdp && (visible = null));
    return (visible = cdp);
  }
  return null;
}

/** Opens a window on the site: a new one in the running browser, or the browser itself. */
async function openWindow(url: string) {
  const running = await visibleBrowser();
  if (running) {
    const { targetId } = await running.send<{ targetId: string }>("Target.createTarget", { url, newWindow: true });
    return { cdp: running, targetId };
  }
  const { cdp } = await launch(url, false);
  cdp.onClose(() => visible === cdp && (visible = null));
  visible = cdp;
  return { cdp, targetId: await firstPage(cdp) };
}

// --- Signing in -------------------------------------------------------------

const signIns = new Map<string, { finish: () => Promise<void> }>();

const looksLikeSignIn = (url: URL) => /log-?in|sign-?in|log-?on|oauth|saml|\bsso\b/i.test(url.pathname + url.hash);

/**
 * Opens a window on the site. The sign-in is complete once the window is back on the site, off any sign-in page, with
 * cookies for it, for two checks in a row: they are stored then and the window stays open. Done (or closing the
 * window) stores what it has.
 */
export async function startBrowserSignIn(owner: string, siteUrl: string) {
  const key = sessionKey(owner, siteUrl);
  if (signIns.has(key)) return;
  const site = new URL(siteUrl);
  const { cdp, targetId } = await openWindow(siteUrl);

  let latest: StoredCookie[] = [];
  let settled = 0;
  let polling = false;
  let concluded = false;
  const conclude = async (readNow: boolean) => {
    if (concluded) return;
    concluded = true;
    clearInterval(timer);
    clearTimeout(limit);
    if (readNow) latest = await readCookies(cdp).catch(() => latest);
    if (cookiesFor(latest, siteUrl).length > 0) saveSession(key, latest);
    signIns.delete(key);
  };
  const timer = setInterval(async () => {
    if (polling || concluded) return;
    polling = true;
    try {
      latest = await readCookies(cdp);
      const page = (await pages(cdp)).find((target) => target.targetId === targetId);
      // The window was closed: keep what it had.
      if (!page) return void (await conclude(false));
      let at: URL | null = null;
      try {
        at = new URL(page.url);
      } catch {
        // about:blank while loading
      }
      const done = at?.host === site.host && !looksLikeSignIn(at) && cookiesFor(latest, siteUrl).length > 0;
      settled = done ? settled + 1 : 0;
      if (settled >= 2) await conclude(false);
    } catch {
      // The connection dropped: the close handler concludes.
    } finally {
      polling = false;
    }
  }, 1_500);
  const limit = setTimeout(() => void conclude(true), SIGN_IN_LIMIT_MS);
  cdp.onClose(() => void conclude(false));
  signIns.set(key, { finish: () => conclude(true) });
}

/** "I'm signed in": stores the window's cookies now. */
export async function finishBrowserSignIn(owner: string, siteUrl: string) {
  await signIns.get(sessionKey(owner, siteUrl))?.finish();
}

/** Forgets the level's stored session on the site (the browser profile, shared by every level, stays). */
export function forgetBrowserSession(owner: string, siteUrl: string) {
  const key = sessionKey(owner, siteUrl);
  if (signIns.has(key)) throw new Error("Finish the sign-in first: press Done or close its window.");
  const store = readStore();
  delete store[key];
  writeStore(store);
  checks.delete(key);
}

// --- Checking ---------------------------------------------------------------

const CHECK_TIMEOUT_MS = 15_000;
const checks = new Map<string, { checkUrl: string; result: SessionCheck | null; running: boolean }>();

/** Calls the check URL with the stored session: false when the server answers like a logged-out one. */
async function sessionAccepted(owner: string, siteUrl: string, checkUrl: string) {
  const cookie = browserCookieHeader(owner, siteUrl, checkUrl);
  const res = await undiciFetch(checkUrl, {
    headers: cookie ? { Cookie: cookie } : {},
    redirect: "manual",
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    dispatcher: await getRequestDispatcher(),
  });
  await res.body?.cancel();
  const location = res.headers.get("location");
  return { ok: !looksLoggedOut(res.status, location), detail: `HTTP ${res.status}${location ? ` → ${location.slice(0, 80)}` : ""}` };
}

/** Checks the session in the background every everyMs; a rejected one is renewed out of sight before it is reported. */
function scheduleCheck(owner: string, siteUrl: string, checkUrl: string, everyMs: number) {
  const key = sessionKey(owner, siteUrl);
  const entry = checks.get(key);
  if (entry?.running || signIns.has(key)) return;
  const previous = entry?.checkUrl === checkUrl ? entry.result : null;
  if (previous && Date.now() - previous.at < everyMs) return;
  checks.set(key, { checkUrl, result: previous, running: true });
  void (async (): Promise<SessionCheck | null> => {
    try {
      const first = await sessionAccepted(owner, siteUrl, checkUrl);
      if (first.ok) return { at: Date.now(), ...first, renewed: false };
      if (await refreshBrowserSession(owner, siteUrl)) {
        const again = await sessionAccepted(owner, siteUrl, checkUrl);
        if (again.ok) return { at: Date.now(), ...again, renewed: true };
      }
      return { at: Date.now(), ...first, renewed: false };
    } catch {
      // Unreachable or misconfigured: no verdict on the session, the next poll tries again.
      return previous;
    }
  })().then((result) => checks.set(key, { checkUrl, result, running: false }));
}

// --- Renewing ---------------------------------------------------------------

/** Waits for a page to stop moving: redirects (single sign-on) keep changing it until it is loaded where it stays. */
async function pageHasSettled(cdp: Cdp, targetId: string) {
  const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
  let previous = "";
  for (const deadline = Date.now() + 25_000; Date.now() < deadline; await sleep(500)) {
    const { result } = await cdp.send<{ result: { value?: string } }>(
      "Runtime.evaluate",
      { expression: "document.readyState + ' ' + location.href" },
      sessionId,
    );
    const state = result.value ?? "";
    if (state.startsWith("complete ") && state === previous) return;
    previous = state;
  }
}

/** Loads the site in the browser (single sign-on renews the session there) and stores its cookies. */
async function silentRefresh(key: string, siteUrl: string) {
  if (signIns.has(key)) return false;
  const store = (cookies: StoredCookie[]) => {
    if (cookiesFor(cookies, siteUrl).length === 0) return false;
    saveSession(key, cookies);
    return true;
  };
  const running = await visibleBrowser();
  if (running) {
    // A background tab of the open browser, closed right after.
    const { targetId } = await running.send<{ targetId: string }>("Target.createTarget", { url: siteUrl, background: true });
    try {
      await pageHasSettled(running, targetId);
      return store(await readCookies(running));
    } finally {
      await running.send("Target.closeTarget", { targetId }).catch(() => undefined);
    }
  }
  const run = (async () => {
    const { cdp, child } = await launch(siteUrl, true);
    try {
      await pageHasSettled(cdp, await firstPage(cdp));
      return store(await readCookies(cdp));
    } finally {
      await cdp.send("Browser.close").catch(() => undefined);
      cdp.close();
      // Let the profile go before anything else opens it.
      for (let i = 0; i < 25 && child.exitCode == null; i++) await sleep(200);
      if (child.exitCode == null) child.kill();
    }
  })();
  headlessRun = run;
  return run.finally(() => headlessRun === run && (headlessRun = null));
}

const refreshes = new Map<string, Promise<boolean>>();

/**
 * Reloads the site in Lightyear's browser so a still-valid single sign-on renews the cookies. True when cookies were
 * stored. Concurrent callers share one attempt, and a finished one is reused for a short while.
 */
export function refreshBrowserSession(owner: string | null | undefined, siteUrl: string) {
  const key = sessionKey(owner, siteUrl);
  let attempt = refreshes.get(key);
  if (!attempt) {
    attempt = silentRefresh(key, siteUrl).catch(() => false);
    refreshes.set(key, attempt);
    void attempt.then(() => setTimeout(() => refreshes.delete(key), REFRESH_REUSE_MS).unref());
  }
  return attempt;
}
