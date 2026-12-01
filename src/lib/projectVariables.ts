export type ProjectVariable = {
  key: string;
  value: string;
  enabled: boolean;
  /** Set by effectiveProjectVariables on values the active environment supplies (fields tint them). */
  environment?: { name: string; color: string };
};

export type EnvironmentAuth = {
  authType: "none" | "basic" | "bearer" | "entra" | "session" | "browser";
  bearerToken: string | null;
  basicUsername: string | null;
  basicPassword: string | null;
  authScope: string | null;
};

export type ProjectEnvironment = {
  name: string;
  /** #rrggbb, shown on the project's environment flag. */
  color?: string;
  /** Ask "are you sure?" before every request sent with this environment. */
  confirmSend?: boolean;
  /** Overrides the project's own authentication while this environment is in use; absent = use the project's. */
  auth?: EnvironmentAuth;
  variables: ProjectVariable[];
};

/** Always defined, for characters a field cannot hold. A project variable with the same key wins. */
export const BUILT_IN_VARIABLES: Array<ProjectVariable & { description: string }> = [
  { key: "$rs", value: "\u001e", enabled: true, description: "Record separator (0x1E): ends each SignalR message" },
];

/** A variable named $$name (or $name$) is a secret: masked in the editor and blanked in recorded runs. Used as {{$$name}}. */
export const SECRET_PREFIX = "$$";
export const isSecretKey = (key: string) => {
  const k = key.trim();
  return (k.startsWith(SECRET_PREFIX) || (k.startsWith("$") && k.endsWith("$"))) && k.length > SECRET_PREFIX.length;
};
/** What the API returns in place of a secret's value; sending it back keeps the stored value. */
export const SECRET_UNCHANGED = "\u0000unchanged";

export const ENVIRONMENT_COLOR = "#8b5cf6";
/** The flag's look for an environment color: tinted background, colored text. */
export const environmentStyle = (color: string) => ({ color, backgroundColor: `${color}26` });

const isVariable = (item: unknown): item is ProjectVariable =>
  item != null &&
  typeof item === "object" &&
  typeof (item as ProjectVariable).key === "string" &&
  typeof (item as ProjectVariable).value === "string" &&
  typeof (item as ProjectVariable).enabled === "boolean";

function parseArray(raw: string | null | undefined): unknown[] {
  try {
    const parsed = JSON.parse(raw ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function parseProjectVariables(raw: string | null | undefined) {
  return parseArray(raw).filter(isVariable);
}

const ENVIRONMENT_AUTH_TYPES = ["none", "basic", "bearer", "entra", "session", "browser"];

function parseEnvironmentAuth(raw: unknown): EnvironmentAuth | undefined {
  if (raw == null || typeof raw !== "object") return undefined;
  const auth = raw as Record<string, unknown>;
  if (typeof auth.authType !== "string" || !ENVIRONMENT_AUTH_TYPES.includes(auth.authType)) return undefined;
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    authType: auth.authType as EnvironmentAuth["authType"],
    bearerToken: text(auth.bearerToken),
    basicUsername: text(auth.basicUsername),
    basicPassword: text(auth.basicPassword),
    authScope: text(auth.authScope),
  };
}

export function parseProjectEnvironments(raw: string | null | undefined) {
  return parseArray(raw)
    .filter(
      (item): item is ProjectEnvironment =>
        item != null &&
        typeof item === "object" &&
        typeof (item as ProjectEnvironment).name === "string" &&
        Array.isArray((item as ProjectEnvironment).variables),
    )
    .map((env) => {
      const auth = parseEnvironmentAuth(env.auth);
      return {
        name: env.name,
        ...(typeof env.color === "string" && { color: env.color }),
        ...(env.confirmSend === true && { confirmSend: true }),
        ...(auth && { auth }),
        variables: env.variables.filter(isVariable),
      };
    });
}

/**
 * The authentication a project hands down: the environment's own when it sets one, otherwise the project's.
 * `environmentName` undefined means the active environment, null none.
 */
export function projectAuthOf(
  project: {
    authType: string;
    bearerToken: string | null;
    basicUsername: string | null;
    basicPassword: string | null;
    authScope: string | null;
    environments?: string | null;
    activeEnvironment?: string | null;
  },
  environmentName?: string | null,
) {
  const name = environmentName === undefined ? project.activeEnvironment : environmentName;
  const env = parseProjectEnvironments(project.environments).find((item) => item.name === name);
  return env?.auth ?? project;
}

/**
 * The variables every request under a project resolves against: the project
 * variables, with the active environment's enabled variables taking precedence.
 * Shared by the editor (src) and the runner (api).
 */
export function effectiveProjectVariables(
  project:
    | { variables?: string | null; environments?: string | null; activeEnvironment?: string | null }
    | null
    | undefined,
  /** Send with another environment than the active one (null: none). */
  environmentName?: string | null,
): ProjectVariable[] {
  const base = parseProjectVariables(project?.variables);
  const name = environmentName === undefined ? project?.activeEnvironment : environmentName;
  const env = parseProjectEnvironments(project?.environments).find(
    (item) => item.name === name,
  );
  if (!env) return base;
  const environment = { name: env.name, color: env.color ?? ENVIRONMENT_COLOR };
  const overrides = env.variables
    .filter((variable) => variable.enabled)
    .map((variable) => ({ ...variable, environment }));
  const keys = new Set(overrides.map((variable) => variable.key));
  return [...overrides, ...base.filter((variable) => !keys.has(variable.key))];
}
