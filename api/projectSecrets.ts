import {
  SECRET_UNCHANGED,
  isSecretKey,
  parseProjectEnvironments,
  parseProjectVariables,
  type ProjectEnvironment,
  type ProjectVariable,
} from "../src/lib/projectVariables";
import { decryptSecret, encryptSecret, isEncrypted } from "./secretBox";

type VariableColumns = { variables: string; environments: string };

const mapSecrets = (variables: ProjectVariable[], fn: (variable: ProjectVariable) => string) =>
  variables.map((variable) => (isSecretKey(variable.key) ? { ...variable, value: fn(variable) } : variable));

function mapProject<T extends VariableColumns>(project: T, fn: (variable: ProjectVariable) => string): T {
  return {
    ...project,
    variables: JSON.stringify(mapSecrets(parseProjectVariables(project.variables), fn)),
    environments: JSON.stringify(
      parseProjectEnvironments(project.environments).map((env) => ({ ...env, variables: mapSecrets(env.variables, fn) })),
    ),
  };
}

/** The project as the client sees it: secret values are replaced, never sent (an empty one stays empty). */
export const maskSecrets = <T extends VariableColumns>(project: T): T =>
  mapProject(project, (v) => (v.value === "" ? "" : SECRET_UNCHANGED));

/** The project with its secrets decrypted, for running requests. */
export const openSecrets = <T extends VariableColumns>(project: T): T => mapProject(project, (v) => decryptSecret(v.value));

function seal(incoming: ProjectVariable[], stored: ProjectVariable[], where: string) {
  const storedByKey = new Map(stored.map((variable) => [variable.key, variable.value]));
  return incoming.map((variable) => {
    const unchanged = variable.value === SECRET_UNCHANGED;
    if (!isSecretKey(variable.key)) {
      if (unchanged) throw new Error(`Re-enter the value of ${variable.key}${where}: it is no longer a secret.`);
      return variable;
    }
    if (!unchanged) return { ...variable, value: variable.value === "" ? "" : encryptSecret(variable.value) };
    const kept = storedByKey.get(variable.key);
    if (kept == null) throw new Error(`Re-enter the value of ${variable.key}${where}: its name or environment changed.`);
    return { ...variable, value: kept === "" || isEncrypted(kept) ? kept : encryptSecret(kept) };
  });
}

/** Encrypts the secrets a save carries; ones sent back unchanged keep their stored value. */
export function sealVariables(incoming: ProjectVariable[], stored: string) {
  return seal(incoming, parseProjectVariables(stored), "");
}

export function sealEnvironments<E extends Pick<ProjectEnvironment, "name" | "variables">>(incoming: E[], stored: string) {
  const storedByName = new Map(parseProjectEnvironments(stored).map((env) => [env.name, env.variables]));
  return incoming.map((env) => ({ ...env, variables: seal(env.variables, storedByName.get(env.name) ?? [], ` in ${env.name}`) }));
}

const hasPlaintextSecret = (variables: ProjectVariable[]) =>
  variables.some((variable) => isSecretKey(variable.key) && variable.value !== "" && !isEncrypted(variable.value));

/** Secrets saved before encryption existed; null when there is nothing to convert. */
export function sealPlaintext<T extends VariableColumns>(project: T): T | null {
  const plaintext =
    hasPlaintextSecret(parseProjectVariables(project.variables)) ||
    parseProjectEnvironments(project.environments).some((env) => hasPlaintextSecret(env.variables));
  return plaintext ? mapProject(project, (v) => (v.value === "" || isEncrypted(v.value) ? v.value : encryptSecret(v.value))) : null;
}
