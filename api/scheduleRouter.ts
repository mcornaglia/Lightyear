import { z } from "zod";
import { createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { execLists, schedules } from "@db/schema";
import { desc, eq } from "drizzle-orm";

export const schedulesRouter = createRouter({
  list: publicQuery.query(async () => {
    return getDb()
      .select()
      .from(schedules)
      .orderBy(desc(schedules.createdAt));
  }),

  create: publicQuery
    .input(
      z.object({
        name: z.string().min(1).max(255),
        targetType: z.enum(["collection", "request", "execList"]),
        targetId: z.number(),
        intervalSec: z.number().int().min(10).max(86400),
        scheduledAt: z.string().datetime(),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const nextRunAt = new Date(input.scheduledAt);
      if (Number.isNaN(nextRunAt.getTime())) {
        throw new Error("Scheduled time is invalid");
      }
      if (nextRunAt.getTime() <= Date.now()) {
        throw new Error("Scheduled time must be in the future");
      }
      if (input.targetType === "execList") {
        const list = await db.query.execLists.findFirst({
          where: eq(execLists.id, input.targetId),
        });
        if (!list) throw new Error("Execution list not found");
      }
      const [{ id }] = await db
        .insert(schedules)
        .values({
          name: input.name,
          targetType: input.targetType,
          targetId: input.targetId,
          intervalSec: input.intervalSec,
          enabled: true,
          nextRunAt,
        })
        .returning({ id: schedules.id });
      return db.query.schedules.findFirst({ where: eq(schedules.id, id) });
    }),

  update: publicQuery
    .input(
      z.object({
        id: z.number(),
        name: z.string().min(1).max(255),
        targetType: z.enum(["collection", "request", "execList"]),
        targetId: z.number(),
        intervalSec: z.number().int().min(10).max(86400),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      const existing = await db.query.schedules.findFirst({
        where: eq(schedules.id, input.id),
      });
      if (!existing) throw new Error("Schedule not found");
      if (input.targetType === "execList") {
        const list = await db.query.execLists.findFirst({
          where: eq(execLists.id, input.targetId),
        });
        if (!list) throw new Error("Execution list not found");
      }
      await db
        .update(schedules)
        .set({
          name: input.name.trim(),
          targetType: input.targetType,
          targetId: input.targetId,
          intervalSec: input.intervalSec,
          nextRunAt: new Date(Date.now() + input.intervalSec * 1000),
        })
        .where(eq(schedules.id, input.id));
      return db.query.schedules.findFirst({ where: eq(schedules.id, input.id) });
    }),

  setEnabled: publicQuery
    .input(z.object({ id: z.number(), enabled: z.boolean() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      const sched = await db.query.schedules.findFirst({
        where: eq(schedules.id, input.id),
      });
      if (!sched) throw new Error("Schedule not found");
      await db
        .update(schedules)
        .set({
          enabled: input.enabled,
          // Re-arm when re-enabled so it fires one full interval from now.
          nextRunAt: input.enabled
            ? new Date(Date.now() + sched.intervalSec * 1000)
            : sched.nextRunAt,
        })
        .where(eq(schedules.id, input.id));
    }),

  delete: publicQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      await getDb().delete(schedules).where(eq(schedules.id, input.id));
    }),
});
