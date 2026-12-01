import { describe, expect, it } from "vitest";
import { parseProjectEnvironments, projectAuthOf } from "../src/lib/projectVariables";

const project = {
  authType: "bearer",
  bearerToken: "project-token",
  basicUsername: null,
  basicPassword: null,
  authScope: null,
  activeEnvironment: "Prod",
  environments: JSON.stringify([
    { name: "Dev", variables: [] },
    { name: "Prod", variables: [], auth: { authType: "basic", basicUsername: "u", basicPassword: "p" } },
    { name: "Broken", variables: [], auth: { authType: "inherit" } },
  ]),
};

describe("environment authentication", () => {
  it("uses the active environment's own auth, else the project's", () => {
    expect(projectAuthOf(project).authType).toBe("basic");
    expect(projectAuthOf({ ...project, activeEnvironment: "Dev" }).bearerToken).toBe("project-token");
    expect(projectAuthOf({ ...project, activeEnvironment: null }).authType).toBe("bearer");
  });

  it("honors an explicit environment override, including none", () => {
    expect(projectAuthOf(project, "Dev").authType).toBe("bearer");
    expect(projectAuthOf(project, null).authType).toBe("bearer");
  });

  it("drops auth that is not a concrete type", () => {
    expect(parseProjectEnvironments(project.environments).map((env) => env.auth?.authType)).toEqual([undefined, "basic", undefined]);
  });
});
