import { describe, expect, it } from "vitest";
import {
  interpolateVariables,
  parseMultipartEntries,
  parseProjectVariables,
} from "./requestPayload";
import { effectiveProjectVariables } from "../src/lib/projectVariables";

describe("project variable interpolation", () => {
  const variables = [
    { key: "baseUrl", value: "https://api.example.com", enabled: true },
    { key: "token", value: "secret", enabled: true },
    { key: "disabled", value: "ignored", enabled: false },
  ];

  it("replaces repeated placeholders in request text", () => {
    expect(
      interpolateVariables(
        '{"url":"{{ baseUrl }}/users","again":"{{baseUrl}}"}',
        variables,
        "request body",
      ),
    ).toBe(
      '{"url":"https://api.example.com/users","again":"https://api.example.com"}',
    );
  });

  it("reports every unresolved variable with its request location", () => {
    expect(() =>
      interpolateVariables("{{missing}}/{{disabled}}", variables, "URL"),
    ).toThrow("Undefined project variables in URL: {{missing}}, {{disabled}}.");
  });

  it("resolves built-ins, which project variables can override", () => {
    expect(interpolateVariables('{"protocol":"json","version":1}{{$rs}}', [])).toBe('{"protocol":"json","version":1}\u001e');
    expect(interpolateVariables("{{$rs}}", [{ key: "$rs", value: "x", enabled: true }])).toBe("x");
  });

  it("ignores malformed stored variable data", () => {
    expect(parseProjectVariables("not-json")).toEqual([]);
  });
});

describe("multipart request bodies", () => {
  it("parses text and file fields", () => {
    const fields = [
      { id: "1", enabled: true, name: "caption", kind: "text", value: "hello" },
      {
        id: "2",
        enabled: true,
        name: "asset",
        kind: "file",
        fileName: "hello.txt",
        mimeType: "text/plain",
        data: "aGVsbG8=",
        size: 5,
      },
    ];
    expect(parseMultipartEntries(JSON.stringify(fields))).toEqual(fields);
  });

  it("rejects corrupted multipart storage", () => {
    expect(() => parseMultipartEntries("not-json")).toThrow(
      "Multipart body data is invalid",
    );
  });
});

describe("project environments", () => {
  it("lets the active environment's enabled variables override the project's", () => {
    const project = {
      variables: JSON.stringify([
        { key: "baseUrl", value: "https://dev", enabled: true },
        { key: "token", value: "base", enabled: true },
      ]),
      environments: JSON.stringify([
        {
          name: "Prod",
          variables: [
            { key: "baseUrl", value: "https://prod", enabled: true },
            { key: "token", value: "off", enabled: false },
          ],
        },
      ]),
      activeEnvironment: "Prod",
    };
    const resolve = (p: typeof project) =>
      interpolateVariables("{{baseUrl}} {{token}}", effectiveProjectVariables(p));
    expect(resolve(project)).toBe("https://prod base");
    expect(resolve({ ...project, activeEnvironment: "Gone" })).toBe("https://dev base");
    expect(interpolateVariables("{{baseUrl}}", effectiveProjectVariables(project, null))).toBe("https://dev");
    expect(
      interpolateVariables("{{baseUrl}}", effectiveProjectVariables({ ...project, activeEnvironment: null }, "Prod")),
    ).toBe("https://prod");
    expect(effectiveProjectVariables(project)[0].environment).toEqual({ name: "Prod", color: "#8b5cf6" });
  });
});
