import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createHash, randomBytes } from "node:crypto";
import { getDb } from "./queries/connection";
import { entraConfig, sessions, users } from "@db/schema";
import { eq } from "drizzle-orm";

const SESSION_COOKIE = "api_relay_session";
const STATE_COOKIE = "api_relay_oauth_state";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

type EntraConfig = typeof entraConfig.$inferSelect;

async function getEntraConfig(): Promise<EntraConfig | undefined> {
  return getDb().query.entraConfig.findFirst();
}

function baseUrl(req: Request): string {
  const url = new URL(req.url);
  return url.origin;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

export const authApp = new Hono<{ Bindings: HttpBindings }>();

// Current identity: { user } when signed in via Entra, otherwise local mode.
authApp.get("/me", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return c.json({ user: null, mode: "local" });

  const db = getDb();
  const session = await db.query.sessions.findFirst({
    where: eq(sessions.token, token),
  });
  if (!session || session.expiresAt < new Date()) {
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ user: null, mode: "local" });
  }
  const user = await db.query.users.findFirst({
    where: eq(users.id, session.userId),
  });
  if (!user) return c.json({ user: null, mode: "local" });
  return c.json({
    user: { id: user.id, name: user.name, email: user.email },
    mode: "entra",
  });
});

// Start the Entra OIDC authorization-code flow.
authApp.get("/entra/login", async (c) => {
  const config = await getEntraConfig();
  if (!config || !config.enabled || !config.tenantId || !config.clientId) {
    return c.redirect("/settings?error=entra_not_configured");
  }
  const state = randomBytes(16).toString("hex");
  // PKCE: a per-login random secret replaces the static client secret, so the
  // flow works with public-client app registrations (no secret configured).
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  setCookie(c, STATE_COOKIE, `${state}.${codeVerifier}`, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: 600,
  });

  // Sign-in scopes plus the configured API scope (delegated flows cannot use
  // the app-only ".default" form) so the refresh token can mint API tokens.
  const scopes = ["openid", "profile", "email", "offline_access"];
  const apiScope = config.defaultScope.trim();
  if (apiScope && !apiScope.endsWith("/.default")) scopes.push(apiScope);

  const redirectUri = `${baseUrl(c.req.raw)}/api/auth/entra/callback`;
  const params = new URLSearchParams({
    client_id: config.clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    response_mode: "query",
    scope: scopes.join(" "),
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });
  // ?silent=1 attempts a zero-interaction sign-in via the existing Entra
  // browser session; Entra answers login_required if there is none.
  if (c.req.query("silent") === "1") params.set("prompt", "none");
  const authorizeUrl = `https://login.microsoftonline.com/${encodeURIComponent(
    config.tenantId,
  )}/oauth2/v2.0/authorize?${params.toString()}`;
  return c.redirect(authorizeUrl);
});

// Entra redirects back here with the authorization code.
authApp.get("/entra/callback", async (c) => {
  const error = c.req.query("error");
  if (error) {
    deleteCookie(c, STATE_COOKIE, { path: "/" });
    // A silent (prompt=none) attempt failed because no usable Entra session
    // exists — fall back to a normal interactive sign-in automatically.
    if (error === "login_required" || error === "interaction_required") {
      return c.redirect("/api/auth/entra/login");
    }
    return c.redirect(
      `/settings?error=${encodeURIComponent(c.req.query("error_description") ?? error)}`,
    );
  }
  const code = c.req.query("code");
  const state = c.req.query("state");
  const stored = getCookie(c, STATE_COOKIE);
  deleteCookie(c, STATE_COOKIE, { path: "/" });
  const [storedState, codeVerifier] = (stored ?? "").split(".");
  if (!code || !state || !storedState || !codeVerifier || state !== storedState) {
    return c.redirect("/settings?error=invalid_state");
  }

  const config = await getEntraConfig();
  if (!config || !config.enabled) {
    return c.redirect("/settings?error=entra_not_configured");
  }

  const redirectUri = `${baseUrl(c.req.raw)}/api/auth/entra/callback`;
  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(
    config.tenantId,
  )}/oauth2/v2.0/token`;

  const scopes = ["openid", "profile", "email", "offline_access"];
  const apiScope = config.defaultScope.trim();
  if (apiScope && !apiScope.endsWith("/.default")) scopes.push(apiScope);

  const tokenBody = new URLSearchParams({
    client_id: config.clientId,
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    scope: scopes.join(" "),
    code_verifier: codeVerifier,
  });
  // Confidential clients additionally authenticate with their secret; public
  // clients (no secret configured) rely on the PKCE verifier alone.
  if (config.clientSecret) tokenBody.set("client_secret", config.clientSecret);

  const tokenRes = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody,
  });
  if (!tokenRes.ok) {
    const detail = await tokenRes.text();
    console.error("[entra] token exchange failed:", detail);
    return c.redirect("/settings?error=token_exchange_failed");
  }
  const tokenJson = (await tokenRes.json()) as {
    id_token?: string;
    refresh_token?: string;
  };
  if (!tokenJson.id_token) {
    return c.redirect("/settings?error=no_id_token");
  }

  // The id_token arrives directly from the Entra token endpoint over TLS in
  // exchange for our client secret; validate audience, expiry and issuer host.
  const payload = decodeJwtPayload(tokenJson.id_token);
  const now = Math.floor(Date.now() / 1000);
  const iss = typeof payload?.iss === "string" ? payload.iss : "";
  if (
    !payload ||
    payload.aud !== config.clientId ||
    typeof payload.exp !== "number" ||
    payload.exp < now ||
    !iss.startsWith("https://login.microsoftonline.com/")
  ) {
    return c.redirect("/settings?error=invalid_id_token");
  }

  const oid = String(payload.oid ?? payload.sub ?? "");
  const email = String(
    payload.preferred_username ?? payload.email ?? "",
  );
  const name = String(payload.name ?? email ?? "Entra user");
  if (!oid) return c.redirect("/settings?error=missing_oid");

  const db = getDb();
  let user = await db.query.users.findFirst({
    where: eq(users.entraOid, oid),
  });
  if (user) {
    await db
      .update(users)
      .set({ name, email, lastLoginAt: new Date() })
      .where(eq(users.id, user.id));
  } else {
    const [{ id }] = await db
      .insert(users)
      .values({ entraOid: oid, name, email })
      .returning({ id: users.id });
    user = await db.query.users.findFirst({ where: eq(users.id, id) });
  }
  if (!user) return c.redirect("/settings?error=user_create_failed");

  // Persist the delegated refresh token so API requests can mint access
  // tokens without a client secret (used when SSO runs in public-client mode).
  if (tokenJson.refresh_token) {
    await db
      .update(entraConfig)
      .set({ refreshToken: tokenJson.refresh_token, delegatedUpn: email })
      .where(eq(entraConfig.id, config.id));
  }

  const token = randomBytes(32).toString("hex");
  await db.insert(sessions).values({
    token,
    userId: user.id,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
  return c.redirect("/settings?signedin=1");
});

authApp.post("/logout", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await getDb().delete(sessions).where(eq(sessions.token, token));
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});
