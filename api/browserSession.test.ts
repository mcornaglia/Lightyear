import { describe, expect, it } from "vitest";
import { parseBrowserAuth, sessionHealth } from "../src/lib/browserAuth";
import { browserSiteUrl, cookieHeaderFor, mergeCookies, sessionExpiry, sessionKey, type StoredCookie } from "./browserSession";

const cookie = (over: Partial<StoredCookie>): StoredCookie => ({
  name: "sid", value: "1", domain: "app.example.com", path: "/", expires: -1, secure: false, ...over,
});
const NOW = Date.UTC(2026, 0, 1);
const later = NOW / 1000 + 3600;

describe("cookieHeaderFor", () => {
  it("sends the cookies that apply to the host, path and scheme", () => {
    const cookies = [
      cookie({ name: "host", domain: "app.example.com" }),
      cookie({ name: "wide", domain: ".example.com" }),
      cookie({ name: "other", domain: "other.com" }),
      cookie({ name: "api", path: "/api" }),
      cookie({ name: "secure", secure: true }),
    ];
    expect(cookieHeaderFor(cookies, "http://app.example.com/data", NOW)).toBe("host=1; wide=1");
    expect(cookieHeaderFor(cookies, "https://app.example.com/api/x", NOW)).toBe("api=1; host=1; wide=1; secure=1");
    expect(cookieHeaderFor(cookies, "https://app.example.com/apix", NOW)).toBe("host=1; wide=1; secure=1");
  });

  it("matches a domain cookie on the bare domain but not on a look-alike host", () => {
    const cookies = [cookie({ domain: ".example.com" })];
    expect(cookieHeaderFor(cookies, "https://example.com/", NOW)).toBe("sid=1");
    expect(cookieHeaderFor(cookies, "https://badexample.com/", NOW)).toBe("");
  });

  it("skips expired cookies but keeps session ones", () => {
    const cookies = [cookie({ name: "old", expires: NOW / 1000 - 1 }), cookie({ name: "live", expires: later }), cookie({ name: "session" })];
    expect(cookieHeaderFor(cookies, "http://app.example.com/", NOW)).toBe("live=1; session=1");
  });
});

describe("mergeCookies", () => {
  it("replaces cookies of the same name and keeps the others", () => {
    const merged = mergeCookies([cookie({ name: "a", value: "old" }), cookie({ name: "b" })], [cookie({ name: "a", value: "new" })], NOW);
    expect(merged.map((c) => `${c.name}=${c.value}`).sort()).toEqual(["a=new", "b=1"]);
  });

  it("drops expired cookies", () => {
    expect(mergeCookies([cookie({ expires: NOW / 1000 - 1 })], [], NOW)).toEqual([]);
  });
});

describe("sessionKey", () => {
  it("keeps one session per level and site", () => {
    expect(sessionKey("folder:7", "https://app.example.com/home?x=1")).toBe("folder:7|https://app.example.com");
    expect(sessionKey("project:1", "https://app.example.com/")).not.toBe(sessionKey("folder:7", "https://app.example.com/"));
  });
});

describe("sessionExpiry", () => {
  it("is the earliest expiry of the cookies sent to the site", () => {
    const cookies = [
      cookie({ name: "a", expires: later }),
      cookie({ name: "b", expires: later + 60 }),
      cookie({ name: "session" }),
      cookie({ name: "elsewhere", domain: "other.com", expires: later - 60 }),
    ];
    expect(sessionExpiry(cookies, "https://app.example.com/", NOW)).toMatchObject({ cookieCount: 3, expiresAt: later * 1000, expiresBy: "a" });
  });

  it("reads the exp of a JWT cookie value", () => {
    const jwt = (exp: number) => `e30.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.sig`;
    const cookies = [cookie({ name: "long", expires: later + 600 }), cookie({ name: "token", value: jwt(later - 60) })];
    expect(sessionExpiry(cookies, "https://app.example.com/", NOW)).toMatchObject({ expiresAt: (later - 60) * 1000, expiresBy: "token" });
  });

  it("has no expiry when only session cookies are left", () => {
    expect(sessionExpiry([cookie({})], "https://app.example.com/", NOW)).toMatchObject({ cookieCount: 1, expiresAt: null });
    expect(sessionExpiry([], "https://app.example.com/", NOW)).toMatchObject({ cookieCount: 0, expiresAt: null });
  });
});

describe("parseBrowserAuth", () => {
  it("keeps the check interval only when it is a positive number", () => {
    expect(parseBrowserAuth('{"url":"https://a/","checkUrl":"https://a/me","checkEveryMin":5}')).toEqual({
      url: "https://a/",
      checkUrl: "https://a/me",
      checkEveryMin: 5,
    });
    expect(parseBrowserAuth('{"url":"https://a/","checkUrl":"https://a/me","checkEveryMin":0}')).toEqual({ url: "https://a/", checkUrl: "https://a/me" });
  });
});

describe("sessionHealth", () => {
  const signedIn = { signedIn: true, expiresAt: null };
  it("reports a session the check URL saw rejected as expired, whatever its cookies say", () => {
    const check = { at: NOW, ok: false, detail: "HTTP 401", renewed: false };
    expect(sessionHealth({ ...signedIn, expiresAt: NOW + 3_600_000, check }, NOW).level).toBe("expired");
  });

  it("treats session cookies as fine once a check accepted them", () => {
    expect(sessionHealth(signedIn, NOW).level).toBe("session");
    expect(sessionHealth({ ...signedIn, check: { at: NOW, ok: true, detail: "HTTP 200", renewed: false } }, NOW).level).toBe("ok");
  });

  it("warns shortly before the expiry date", () => {
    expect(sessionHealth({ signedIn: true, expiresAt: NOW + 10 * 60_000 }, NOW).level).toBe("soon");
    expect(sessionHealth({ signedIn: true, expiresAt: NOW - 1 }, NOW).level).toBe("expired");
  });
});

describe("browserSiteUrl", () => {
  it("fills in the variables and rejects other schemes", () => {
    const variables = [{ key: "URL", value: "app.example.com", enabled: true }];
    expect(browserSiteUrl({ url: "https://{{URL}}/home" }, variables)).toBe("https://app.example.com/home");
    expect(() => browserSiteUrl({ url: "ftp://x" }, [])).toThrow(/http/);
    expect(() => browserSiteUrl({ url: "" }, [])).toThrow(/not a valid URL/);
  });
});
