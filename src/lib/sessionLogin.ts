/** A request that signs in; the cookies it sets are then sent with every request using this auth. */
export type SessionLogin = {
  /** May use {{variables}}. */
  url: string;
  method: "POST" | "PUT" | "GET";
  bodyType: "none" | "json" | "form";
  /** May use {{variables}}. */
  body: string;
};

export const EMPTY_SESSION_LOGIN: SessionLogin = { url: "", method: "POST", bodyType: "json", body: "" };

/** The login is stored as JSON in the auth's authScope field. */
export function parseSessionLogin(raw: string | null | undefined): SessionLogin | null {
  try {
    const item = JSON.parse(raw ?? "") as Partial<SessionLogin> | null;
    if (
      item &&
      typeof item.url === "string" &&
      ["POST", "PUT", "GET"].includes(item.method as string) &&
      ["none", "json", "form"].includes(item.bodyType as string) &&
      typeof item.body === "string"
    ) {
      return item as SessionLogin;
    }
  } catch {
    // not a session login
  }
  return null;
}
