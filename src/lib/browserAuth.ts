/** A site signed in through a browser window; its cookies are then sent with every request using this auth. */
export type BrowserAuth = {
  /** The page to open to sign in. May use {{variables}}, so each environment opens its own site. */
  url: string;
  /** Optional: a light GET Lightyear calls with the session, to spot an expired one before you do. */
  checkUrl?: string;
  /** Minutes between checks; unset means the check URL is never called. */
  checkEveryMin?: number;
};

/** The config is stored as JSON in the auth's authScope field. */
export function parseBrowserAuth(raw: string | null | undefined): BrowserAuth | null {
  try {
    const item = JSON.parse(raw ?? "") as Partial<BrowserAuth> | null;
    if (item && typeof item.url === "string") {
      const auth: BrowserAuth = { url: item.url };
      if (typeof item.checkUrl === "string" && item.checkUrl.trim()) auth.checkUrl = item.checkUrl;
      if (typeof item.checkEveryMin === "number" && item.checkEveryMin > 0) auth.checkEveryMin = item.checkEveryMin;
      return auth;
    }
  } catch {
    // not a browser auth
  }
  return null;
}

const EXPIRING_SOON_MS = 15 * 60_000;

export function formatRemaining(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "less than a minute";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return `${days} d ${hours} h`;
  return hours > 0 ? `${hours} h ${rest} min` : `${rest} min`;
}

export type SessionHealth = { level: "ok" | "session" | "soon" | "expired" | "signedOut"; text: string };

/** The last call to the check URL: whether the server still accepted the session. */
export type SessionCheck = { at: number; ok: boolean; detail: string; renewed: boolean };

/** How a stored browser session stands: drives the modal's notice and the badge on the tree's key icon. */
export function sessionHealth(
  status: { signedIn: boolean; expiresAt: number | null; expiresBy?: string | null; check?: SessionCheck | null } | null | undefined,
  now: number,
): SessionHealth {
  if (!status?.signedIn) return { level: "signedOut", text: "Not signed in: press Authenticate." };
  const check = status.check;
  const checkedAt = check && new Date(check.at).toLocaleTimeString();
  if (check && !check.ok) {
    return { level: "expired", text: `The server rejected the session at ${checkedAt} (${check.detail}): press Authenticate again.` };
  }
  const accepted = check ? ` Still accepted at ${checkedAt}${check.renewed ? " (renewed out of sight)" : ""}.` : "";
  if (status.expiresAt == null) {
    if (check) return { level: "ok", text: `Session cookies (no expiry date).${accepted}` };
    return {
      level: "session",
      text: "Session cookies only: they carry no expiry date, so the session lasts until the server ends it. Set a check URL and interval to be told when it does.",
    };
  }
  const by = status.expiresBy ? ` (${status.expiresBy})` : "";
  const at = new Date(status.expiresAt).toLocaleString();
  if (status.expiresAt <= now) return { level: "expired", text: `Expired at ${at}${by}: press Authenticate again.` };
  const text = `Expires in ${formatRemaining(status.expiresAt - now)}, at ${at}${by}.${accepted}`;
  return { level: status.expiresAt - now <= EXPIRING_SOON_MS ? "soon" : "ok", text };
}
