import { z } from "zod";
import { asc, eq } from "drizzle-orm";
import { createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { projects, virtualUserAuthTypes, virtualUsers } from "@db/schema";

const virtualUserInput = z.object({
  name: z.string().trim().min(1).max(100),
  authType: z.enum(virtualUserAuthTypes),
  bearerToken: z.string().nullable(),
  basicUsername: z.string().nullable(),
  basicPassword: z.string().nullable(),
});

export const virtualUsersRouter = createRouter({
  list: publicQuery
    .input(z.object({ projectId: z.number().optional() }).optional())
    .query(({ input }) => {
      const query = getDb()
        .select({
          id: virtualUsers.id,
          projectId: virtualUsers.projectId,
          projectName: projects.name,
          name: virtualUsers.name,
          authType: virtualUsers.authType,
          bearerToken: virtualUsers.bearerToken,
          basicUsername: virtualUsers.basicUsername,
          basicPassword: virtualUsers.basicPassword,
          createdAt: virtualUsers.createdAt,
        })
        .from(virtualUsers)
        .innerJoin(projects, eq(virtualUsers.projectId, projects.id))
        .$dynamic();
      return input?.projectId == null
        ? query.orderBy(asc(virtualUsers.projectId), asc(virtualUsers.id))
        : query.where(eq(virtualUsers.projectId, input.projectId)).orderBy(asc(virtualUsers.id));
    }),
  create: publicQuery
    .input(z.object({ projectId: z.number(), ...virtualUserInput.shape }))
    .mutation(async ({ input }) => {
      const [user] = await getDb().insert(virtualUsers).values(input).returning();
      return user;
    }),
  update: publicQuery
    .input(z.object({ id: z.number(), ...virtualUserInput.shape }))
    .mutation(async ({ input }) => {
      const { id, ...data } = input;
      await getDb().update(virtualUsers).set(data).where(eq(virtualUsers.id, id));
    }),
  delete: publicQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      await getDb().delete(virtualUsers).where(eq(virtualUsers.id, input.id));
    }),
});
