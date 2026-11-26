import { describe, expect, it } from "vitest";
import { parseCurl } from "./parseCurl";

describe("parseCurl", () => {
  it("uses the final URL path segment as the default request name", () => {
    const request = parseCurl("curl https://api.example.com/abcde/Cars?include=owner");

    expect(request.name).toBe("Cars");
    expect(request.authType).toBe("inherit");
  });

  it("uses the host when the URL has no path segment", () => {
    const request = parseCurl("curl https://api.example.com/");

    expect(request.name).toBe("api.example.com");
  });
});
