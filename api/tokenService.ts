import { getDb } from "./queries/connection";
import { entraConfig } from "@db/schema";
import { eq } from "drizzle-orm";

type CachedToken = { accessToken: string; expiresAt: number; scope: string };

// In-memory token cache, keyed by scope. Tokens are refreshed 60s early.
const cache = new Map<string, CachedToken>();

export class EntraConfigError extends Error {}

async function readConfig() {
  const config = await getDb().query.entraConfig.findFirst();
  if (!config || !config.enabled) {
    throw new EntraConfigError("Microsoft Entra SSO is not configured/enabled");
  }
  if (!config.tenantId || !config.clientId) {
    throw new EntraConfigError(
      "Entra configuration is incomplete (tenant and client id are required)",
    );
  }
  return config;
}

/**
 * Acquires an access token from Microsoft Entra. Two modes:
 * - client secret configured → app-only client-credentials flow;
 * - no secret (public client) → delegated token minted from the refresh token
 *   captured during the interactive PKCE sign-in.
 * Result is cached in memory until ~1 min before expiry.
 * `scopeOverride` wins over the configured default scope.
 */
export async function getEntraAccessToken(scopeOverride?: string | null) {
  const config = await readConfig();
  let scope = (scopeOverride ?? "").trim() || config.defaultScope.trim();
  if (!scope) {
    throw new EntraConfigError(
      "No scope set — set one on the request or a default scope in Settings",
    );
  }

  const cached = cache.get(scope);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.accessToken;
  }

  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(
    config.tenantId,
  )}/oauth2/v2.0/token`;

  let body: URLSearchParams;
  let storeRefreshToken = false;
  if (config.clientSecret) {
    body = new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: "client_credentials",
      scope,
    });
  } else {
    // Public-client mode: delegated tokens via the stored refresh token.
    if (scope.endsWith("/.default")) {
      throw new EntraConfigError(
        '"/.default" scopes need a client secret — in secretless (public-client) mode ' +
          "use a delegated scope like api://your-api/access_as_user",
      );
    }
    if (!config.refreshToken) {
      throw new EntraConfigError(
        "No client secret configured and no signed-in user — sign in via Settings " +
          "(Entra SSO) so a delegated token can be used",
      );
    }
    body = new URLSearchParams({
      client_id: config.clientId,
      grant_type: "refresh_token",
      refresh_token: config.refreshToken,
      scope: `${scope} openid profile email offline_access`,
    });
    storeRefreshToken = true;
  }

  const res = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!res.ok) {
    const detail = await res.text();
    if (storeRefreshToken && detail.includes("invalid_grant")) {
      // Refresh token expired/revoked — drop it so the next error is clear.
      const db = getDb();
      await db.update(entraConfig).set({ refreshToken: "", delegatedUpn: "" });
      throw new EntraConfigError(
        "The stored sign-in session expired — sign in again via Settings (Entra SSO)",
      );
    }
    throw new EntraConfigError(
      `Entra token request failed (${res.status}): ${detail.slice(0, 300)}`,
    );
  }

  const json = (await res.json()) as {
    access_token: string;
    expires_in: number;
    refresh_token?: string;
  };
  // Refresh tokens roll: Entra may return a new one that must replace the old.
  if (storeRefreshToken && json.refresh_token) {
    const db = getDb();
    await db
      .update(entraConfig)
      .set({ refreshToken: json.refresh_token })
      .where(eq(entraConfig.id, config.id));
  }
  cache.set(scope, {
    accessToken: json.access_token,
    expiresAt: Date.now() + json.expires_in * 1000,
    scope,
  });
  return json.access_token;
}

/** Snapshot of the token cache for the Settings UI (no secrets exposed). */
export function tokenCacheStatus() {
  const now = Date.now();
  return [...cache.values()].map((t) => ({
    scope: t.scope,
    expiresAt: new Date(t.expiresAt),
    valid: t.expiresAt > now,
  }));
}

/** Drop cached tokens (e.g. after the Entra config changes). */
export function clearTokenCache() {
  cache.clear();
}
