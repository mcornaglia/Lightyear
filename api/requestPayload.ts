import { BUILT_IN_VARIABLES } from "../src/lib/projectVariables";

export type ProjectVariable = {
  key: string;
  value: string;
  enabled: boolean;
};

export type MultipartEntry = {
  id?: string;
  enabled: boolean;
  name: string;
  kind: "text" | "file";
  value?: string;
  fileName?: string;
  mimeType?: string;
  data?: string;
  size?: number;
};

export function parseProjectVariables(raw: string | null | undefined) {
  try {
    const parsed = JSON.parse(raw ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ProjectVariable =>
        item != null &&
        typeof item === "object" &&
        typeof item.key === "string" &&
        typeof item.value === "string" &&
        typeof item.enabled === "boolean",
    );
  } catch {
    return [];
  }
}

export function interpolateVariables(
  input: string,
  variables: ProjectVariable[],
  location = "request",
) {
  const values = new Map<string, string>([
    ...BUILT_IN_VARIABLES.map((variable) => [variable.key, variable.value] as const),
    ...variables
      .filter((variable) => variable.enabled)
      .map((variable) => [variable.key, variable.value] as const),
  ]);
  const missing = new Set<string>();
  const resolved = input.replace(/{{\s*([^{}]+?)\s*}}/g, (match, rawKey) => {
    const key = String(rawKey).trim();
    const value = values.get(key);
    if (value == null) {
      missing.add(key);
      return match;
    }
    return value;
  });
  if (missing.size > 0) {
    throw new Error(
      `Undefined project variable${missing.size === 1 ? "" : "s"} in ${location}: ${[
        ...missing,
      ]
        .map((key) => `{{${key}}}`)
        .join(", ")}.`,
    );
  }
  return resolved;
}

export function parseMultipartEntries(raw: string | null | undefined) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? "[]");
  } catch {
    throw new Error(
      "Multipart body data is invalid. Re-add its fields and save the request.",
    );
  }
  if (!Array.isArray(parsed)) {
    throw new Error(
      "Multipart body data is invalid. Re-add its fields and save the request.",
    );
  }
  return parsed.filter(
    (item): item is MultipartEntry =>
      item != null &&
      typeof item === "object" &&
      typeof item.name === "string" &&
      (item.kind === "text" || item.kind === "file") &&
      typeof item.enabled === "boolean",
  );
}
