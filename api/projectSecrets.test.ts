import { beforeAll, describe, expect, it, vi } from "vitest";
import { SECRET_UNCHANGED, isSecretKey } from "../src/lib/projectVariables";
import { maskSecrets, openSecrets, sealEnvironments, sealPlaintext, sealVariables } from "./projectSecrets";
import { decryptSecret, encryptSecret, isEncrypted } from "./secretBox";

beforeAll(() => {
  vi.stubEnv("LIGHTYEAR_SECRET_KEY", "test-key");
});

const variable = (key: string, value: string) => ({ key, value, enabled: true });

describe("secret box", () => {
  it("round-trips and does not store the plain text", () => {
    const sealed = encryptSecret("hunter2");
    expect(isEncrypted(sealed)).toBe(true);
    expect(sealed).not.toContain("hunter2");
    expect(decryptSecret(sealed)).toBe("hunter2");
    expect(decryptSecret("legacy plain")).toBe("legacy plain");
  });

  it("refuses a tampered value", () => {
    expect(() => decryptSecret(encryptSecret("x").slice(0, -4) + "AAAA")).toThrow(/cannot be decrypted/);
  });
});

describe("project secrets", () => {
  it("recognizes $$name and $name$ but not built-ins or plain names", () => {
    expect(["$$pwd", "$pwd$", "$$pwd$$"].every(isSecretKey)).toBe(true);
    expect(["$rs", "$$", "$", "password", "a$b$"].some(isSecretKey)).toBe(false);
  });

  it("encrypts only $$ variables, masks them for the client and opens them for runs", () => {
    const stored = JSON.stringify(sealVariables([variable("$$pwd", "hunter2"), variable("user", "me")], "[]"));
    expect(stored).not.toContain("hunter2");
    const project = { variables: stored, environments: JSON.stringify(sealEnvironments([{ name: "Dev", variables: [variable("$$k", "kkk-1")] }], "[]")) };
    expect(project.environments).not.toContain("kkk-1");

    const masked = maskSecrets(project);
    expect(masked.variables).toContain(SECRET_UNCHANGED.replace("\u0000", "\\u0000"));
    expect(masked.variables).toContain('"user","value":"me"');

    const opened = openSecrets(project);
    expect(JSON.parse(opened.variables)).toEqual([variable("$$pwd", "hunter2"), variable("user", "me")]);
    expect(JSON.parse(opened.environments)[0].variables[0].value).toBe("kkk-1");
  });

  it("keeps the stored value of a secret sent back unchanged, and refuses an orphan", () => {
    const stored = JSON.stringify(sealVariables([variable("$$pwd", "hunter2")], "[]"));
    const kept = sealVariables([variable("$$pwd", SECRET_UNCHANGED)], stored);
    expect(decryptSecret(kept[0].value)).toBe("hunter2");
    expect(() => sealVariables([variable("$$renamed", SECRET_UNCHANGED)], stored)).toThrow(/Re-enter/);
  });

  it("converts secrets saved as plain text", () => {
    const empty = JSON.stringify(sealVariables([variable("$$none", "")], "[]"));
    expect(JSON.parse(empty)[0].value).toBe("");
    expect(JSON.parse(maskSecrets({ variables: empty, environments: "[]" }).variables)[0].value).toBe("");
    const legacy = { variables: JSON.stringify([variable("$$pwd", "hunter2")]), environments: "[]" };
    const sealed = sealPlaintext(legacy)!;
    expect(sealed.variables).not.toContain("hunter2");
    expect(JSON.parse(openSecrets(sealed).variables)[0].value).toBe("hunter2");
    expect(sealPlaintext(sealed)).toBeNull();
  });
});
