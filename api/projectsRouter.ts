import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { asc, eq, inArray } from "drizzle-orm";
import { createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { maskSecrets, sealEnvironments, sealPlaintext, sealVariables } from "./projectSecrets";
import { parseProjectEnvironments } from "../src/lib/projectVariables";
import {
  authTypes,
  projects,
  collections,
  folders,
  requests,
  virtualUsers,
} from "@db/schema";

const projectVariableInput = z.object({
  key: z.string().trim().min(1).max(128),
  value: z.string().max(1_000_000),
  enabled: z.boolean().default(true),
});

function normalizeVariables(variables: z.infer<typeof projectVariableInput>[]) {
  const normalized = variables.map((variable) => ({
    ...variable,
    key: variable.key.trim(),
  }));
  if (normalized.some((variable) => /[{}]/.test(variable.key))) {
    throw new Error("Variable names cannot contain braces.");
  }
  const keys = normalized.map((variable) => variable.key);
  if (new Set(keys).size !== keys.length) {
    throw new Error("Variable names must be unique within a project.");
  }
  return normalized;
}

// Zod schema for the auth config carried by every level of the hierarchy
// (project / collection / folder / request).
export const authConfigInput = {
  authType: z.enum(authTypes),
  bearerToken: z.string().nullable(),
  basicUsername: z.string().nullable(),
  basicPassword: z.string().nullable(),
  authScope: z.string().nullable(),
};

/**
 * Projects are optional top-level groupings that sit above collections.
 * Collections without a project are "ungrouped" and still fully usable.
 */
export const projectsRouter = createRouter({
  list: publicQuery.query(async () => {
    const db = getDb();
    const rows = await db
      .select()
      .from(projects)
      .orderBy(asc(projects.sortOrder), asc(projects.id));
    // Secrets saved as plain text (before they were marked as such) are encrypted as soon as they are seen.
    for (const row of rows) {
      const sealed = sealPlaintext(row);
      if (!sealed) continue;
      await db.update(projects).set({ variables: sealed.variables, environments: sealed.environments }).where(eq(projects.id, row.id));
      Object.assign(row, sealed);
    }
    return rows.map(maskSecrets);
  }),

  create: publicQuery
    .input(z.object({ name: z.string().min(1).max(255) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const [{ id }] = await db
        .insert(projects)
        .values({ name: input.name.trim() })
        .returning({ id: projects.id });
      return db.query.projects.findFirst({ where: eq(projects.id, id) });
    }),

  rename: publicQuery
    .input(z.object({ id: z.number(), name: z.string().min(1).max(255) }))
    .mutation(async ({ input }) => {
      await getDb()
        .update(projects)
        .set({ name: input.name.trim() })
        .where(eq(projects.id, input.id));
    }),

  /**
   * Sets the project-level auth config. Requests/folders/collections below
   * inherit it unless they define their own.
   */
  setAuth: publicQuery
    .input(z.object({ id: z.number(), ...authConfigInput }))
    .mutation(async ({ input }) => {
      const { id, ...auth } = input;
      await getDb().update(projects).set(auth).where(eq(projects.id, id));
    }),

  /** Saves the project variables, its environments and which one is active. */
  setVariables: publicQuery
    .input(
      z.object({
        id: z.number(),
        variables: z.array(projectVariableInput).max(200),
        environments: z
          .array(
            z.object({
              name: z.string().trim().min(1).max(64),
              color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
              confirmSend: z.boolean().optional(),
              auth: z
                .object({ ...authConfigInput, authType: z.enum(authTypes).exclude(["inherit"]) })
                .optional(),
              variables: z.array(projectVariableInput).max(200),
            }),
          )
          .max(50)
          .optional(),
        activeEnvironment: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const stored = await getDb().query.projects.findFirst({ where: eq(projects.id, input.id) });
      if (!stored) throw new TRPCError({ code: "NOT_FOUND", message: "Project not found." });
      const variables = sealVariables(normalizeVariables(input.variables), stored.variables);
      const environments = sealEnvironments(
        (input.environments ?? []).map((env) => ({
          name: env.name,
          color: env.color,
          confirmSend: env.confirmSend || undefined,
          auth: env.auth,
          variables: normalizeVariables(env.variables),
        })),
        stored.environments,
      );
      const names = environments.map((env) => env.name);
      if (new Set(names).size !== names.length) {
        throw new Error("Environment names must be unique within a project.");
      }
      const active =
        input.activeEnvironment && names.includes(input.activeEnvironment)
          ? input.activeEnvironment
          : null;
      await getDb()
        .update(projects)
        .set({
          variables: JSON.stringify(variables),
          ...(input.environments && {
            environments: JSON.stringify(environments),
          }),
          ...(input.activeEnvironment !== undefined && { activeEnvironment: active }),
        })
        .where(eq(projects.id, input.id));
    }),

  /** Sets one environment's own auth ("inherit" removes it: the project's auth applies again). */
  setEnvironmentAuth: publicQuery
    .input(z.object({ id: z.number(), environment: z.string(), ...authConfigInput }))
    .mutation(async ({ input }) => {
      const { id, environment, authType, ...rest } = input;
      const stored = await getDb().query.projects.findFirst({ where: eq(projects.id, id) });
      if (!stored) throw new TRPCError({ code: "NOT_FOUND", message: "Project not found." });
      const environments = parseProjectEnvironments(stored.environments);
      if (!environments.some((env) => env.name === environment)) {
        throw new TRPCError({ code: "NOT_FOUND", message: `Environment "${environment}" not found.` });
      }
      const updated = environments.map((env) => {
        if (env.name !== environment) return env;
        const { auth: _removed, ...without } = env;
        return authType === "inherit" ? without : { ...without, auth: { authType, ...rest } };
      });
      await getDb().update(projects).set({ environments: JSON.stringify(updated) }).where(eq(projects.id, id));
    }),

  /** Picks the environment whose variables override the project's (null: none). */
  setActiveEnvironment: publicQuery
    .input(z.object({ id: z.number(), name: z.string().nullable() }))
    .mutation(async ({ input }) => {
      await getDb()
        .update(projects)
        .set({ activeEnvironment: input.name })
        .where(eq(projects.id, input.id));
    }),

  /** Deletes the project together with all of its collections and their contents. */
  delete: publicQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const memberIds = (
        await db
          .select({ id: collections.id })
          .from(collections)
          .where(eq(collections.projectId, input.id))
      ).map((m) => m.id);
      if (memberIds.length > 0) {
        await db
          .delete(requests)
          .where(inArray(requests.collectionId, memberIds));
        await db
          .delete(folders)
          .where(inArray(folders.collectionId, memberIds));
        await db.delete(collections).where(inArray(collections.id, memberIds));
      }
      await db.delete(virtualUsers).where(eq(virtualUsers.projectId, input.id));
      await db.delete(projects).where(eq(projects.id, input.id));
    }),
});
