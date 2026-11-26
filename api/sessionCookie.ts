import { fetch as undiciFetch } from "undici";
import { getRequestDispatcher } from "./tlsConfig";
import { interpolateVariables, type ProjectVariable } from "./requestPayload";
import type { SessionLogin } from "../src/lib/sessionLogin";

const LOGIN_TIMEOUT_MS = 30_000;

// One sign-in per distinct login (not per call), shared by concurrent callers such as virtual users.
const sessions = new Map<string, Promise<string>>();

async function signIn(login: SessionLogin, variables: ProjectVariable[], signal: AbortSignal) {
  const url = interpolateVariables(login.url.trim(), variables, "login URL");
  const body =
    login.method !== "GET" && login.bodyType !== "none" && login.body
      ? interpolateVariables(login.body, variables, "login body")
      : undefined;
  const headers: Record<string, string> = {};
  if (body != null) {
    headers["Content-Type"] = login.bodyType === "json" ? "application/json" : "application/x-www-form-urlencoded";
  }
  const res = await undiciFetch(url, {
    method: login.method,
    headers,
    body,
    // Login pages usually redirect after setting the cookie: the cookie is on this response.
    redirect: "manual",
    signal: AbortSignal.any([signal, AbortSignal.timeout(LOGIN_TIMEOUT_MS)]),
    dispatcher: await getRequestDispatcher(),
  });
  await res.arrayBuffer();
  if (res.status >= 400) throw new Error(`Login to ${url} answered HTTP ${res.status}.`);

  const cookies = new Map<string, string>();
  for (const line of res.headers.getSetCookie()) {
    const pair = line.split(";")[0].trim();
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq);
    // An empty value is the server clearing the cookie.
    if (pair.length === eq + 1) cookies.delete(name);
    else cookies.set(name, pair.slice(eq + 1));
  }
  if (cookies.size === 0) throw new Error(`Login to ${url} answered HTTP ${res.status} but set no cookie.`);
  return [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
}

/** The Cookie header value of a session login, signing in first when needed. */
export function loginCookie(
  login: SessionLogin,
  variables: ProjectVariable[],
  signal: AbortSignal,
  refresh = false,
) {
  const key = JSON.stringify([
    login.method,
    interpolateVariables(login.url.trim(), variables, "login URL"),
    login.bodyType,
    login.body ? interpolateVariables(login.body, variables, "login body") : "",
  ]);
  if (refresh) sessions.delete(key);
  let session = sessions.get(key);
  if (!session) {
    session = signIn(login, variables, signal);
    sessions.set(key, session);
    // A failed sign-in must not be remembered.
    session.catch(() => sessions.get(key) === session && sessions.delete(key));
  }
  return session;
}

/** A response that says the session is missing or expired: 401, or a redirect to a login page. */
export function looksLoggedOut(statusCode: number | null, location: string | null | undefined) {
  if (statusCode === 401) return true;
  return statusCode != null && statusCode >= 300 && statusCode < 400 && /log-?in|sign-?in/i.test(location ?? "");
}
