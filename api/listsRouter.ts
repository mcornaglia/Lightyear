import { z } from "zod";
import { asc, eq, inArray } from "drizzle-orm";
import { createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import {
  execListItems,
  execLists,
  requestInstances,
  requests,
  virtualUsers,
} from "@db/schema";
import { startExecList } from "./runner";

/** One stage of an execution schema; `itemIds` index list items (create: positions). */
const stageInput = z.object({
  itemIds: z.array(z.number().int()).min(1).max(100),
  mode: z.enum(["parallel", "sequential"]),
  repeat: z.number().int().min(1).max(100),
  name: z.string().trim().max(80).optional(),
  users: z.number().int().min(1).max(200).optional(),
  rounds: z.number().int().min(1).max(20).optional(),
  testType: z.enum(["ramp", "concurrent", "sequential"]).optional(),
  rampDelayMs: z.number().int().min(0).max(60000).optional(),
});
const runInput = z.object({
  users: z.number().int().min(1).max(200),
  rounds: z.number().int().min(1).max(20),
  testType: z.enum(["ramp", "concurrent", "sequential"]),
  rampDelayMs: z.number().int().min(0).max(60000),
  virtualUserIds: z.array(z.number()).max(200),
});
// `run` is optional only so schemas saved before it existed still load; the UI always sends it.
const planInput = z.object({ stages: z.array(stageInput).min(1).max(100), run: runInput.optional() });

export const listsRouter = createRouter({
  /** All execution lists with their member APIs. */
  list: publicQuery.query(async () => {
    const db = getDb();
    const lists = await db
      .select()
      .from(execLists)
      .orderBy(asc(execLists.id));
    const items = await db
      .select()
      .from(execListItems)
      .orderBy(asc(execListItems.position), asc(execListItems.id));
    const reqRows =
      items.length === 0
        ? []
        : await db
            .select()
            .from(requests)
            .where(
              inArray(
                requests.id,
                items.map((i) => i.requestId),
              ),
            );
    const reqById = new Map(reqRows.map((r) => [r.id, r]));
    const instanceRows =
      items.filter((item) => item.instanceId != null).length === 0
        ? []
        : await db
            .select()
            .from(requestInstances)
            .where(
              inArray(
                requestInstances.id,
                items.flatMap((item) =>
                  item.instanceId == null ? [] : [item.instanceId],
                ),
              ),
            );
    const instanceById = new Map(instanceRows.map((instance) => [instance.id, instance]));

    return lists.map((l) => ({
      ...l,
      items: items
        .filter((i) => i.listId === l.id)
        .map((i) => {
          const r = reqById.get(i.requestId);
          const instance = i.instanceId == null ? undefined : instanceById.get(i.instanceId);
          return {
            itemId: i.id,
            requestId: i.requestId,
            instanceId: i.instanceId,
            // null when the underlying request was deleted
            name: instance?.name ?? r?.name ?? null,
            method: r?.method ?? null,
            url: instance?.url ?? r?.url ?? null,
            isInstance: i.instanceId != null,
          };
        }),
    }));
  }),

  create: publicQuery
    .input(
      z.object({
        name: z.string().min(1).max(255),
        items: z
          .array(
            z.object({
              requestId: z.number(),
              instanceId: z.number().nullable().optional(),
            }),
          )
          .min(1),
        // Stages reference `items` by their index in this array.
        plan: planInput.optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const db = getDb();
      if (input.plan?.stages.some((stage) => stage.itemIds.some((i) => !input.items[i])))
        throw new Error("Execution schema references an API outside the list");
      const selectedInstances = input.items.flatMap((item) =>
        item.instanceId == null ? [] : [item.instanceId],
      );
      if (selectedInstances.length > 0) {
        const instances = await db
          .select({ id: requestInstances.id, requestId: requestInstances.requestId })
          .from(requestInstances)
          .where(inArray(requestInstances.id, selectedInstances));
        const instanceById = new Map(instances.map((instance) => [instance.id, instance]));
        const mismatch = input.items.some((item) => {
          if (item.instanceId == null) return false;
          return instanceById.get(item.instanceId)?.requestId !== item.requestId;
        });
        if (mismatch)
          throw new Error("One or more selected request instances are unavailable");
      }
      const [list] = await db
        .insert(execLists)
        .values({ name: input.name.trim() })
        .returning();
      const inserted = await db.insert(execListItems).values(
        input.items.map((item, position) => ({
          listId: list.id,
          requestId: item.requestId,
          instanceId: item.instanceId ?? null,
          position,
        })),
      ).returning({ id: execListItems.id });
      if (!input.plan) return list;
      const plan = {
        ...input.plan,
        stages: input.plan.stages.map((stage) => ({
          ...stage,
          itemIds: stage.itemIds.map((i) => inserted[i].id),
        })),
      };
      await db.update(execLists).set({ plan }).where(eq(execLists.id, list.id));
      return { ...list, plan };
    }),

  /** Replace the execution schema; null restores plain list order. */
  updatePlan: publicQuery
    .input(z.object({ id: z.number(), plan: planInput.nullable() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      if (input.plan) {
        const owned = new Set(
          (await db.select({ id: execListItems.id }).from(execListItems)
            .where(eq(execListItems.listId, input.id))).map((row) => row.id),
        );
        if (input.plan.stages.some((stage) => stage.itemIds.some((id) => !owned.has(id))))
          throw new Error("Execution schema references an API outside the list");
      }
      await db.update(execLists).set({ plan: input.plan }).where(eq(execLists.id, input.id));
      return { ok: true };
    }),

  /** Copy a list with its APIs, order and execution schema under a new name. */
  clone: publicQuery
    .input(z.object({ id: z.number(), name: z.string().trim().min(1).max(255) }))
    .mutation(async ({ input }) => {
      const db = getDb();
      return db.transaction((tx) => {
        const source = tx.select().from(execLists).where(eq(execLists.id, input.id)).get();
        if (!source) throw new Error(`Execution list ${input.id} not found`);
        const items = tx.select().from(execListItems).where(eq(execListItems.listId, input.id))
          .orderBy(asc(execListItems.position), asc(execListItems.id)).all();
        const copy = tx.insert(execLists).values({ name: input.name }).returning().get();
        // Item ids are new, so the schema's references are remapped from the old ids.
        const newIds = new Map<number, number>();
        for (const item of items) {
          const created = tx.insert(execListItems).values({
            listId: copy.id, requestId: item.requestId, instanceId: item.instanceId, position: item.position,
          }).returning({ id: execListItems.id }).get();
          newIds.set(item.id, created.id);
        }
        if (!source.plan) return copy;
        const plan = {
          ...source.plan,
          stages: source.plan.stages.map((stage) => ({
            ...stage,
            itemIds: stage.itemIds.flatMap((id) => newIds.has(id) ? [newIds.get(id)!] : []),
          })),
        };
        tx.update(execLists).set({ plan }).where(eq(execLists.id, copy.id)).run();
        return { ...copy, plan };
      });
    }),

  delete: publicQuery
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const db = getDb();
      await db.delete(execListItems).where(eq(execListItems.listId, input.id));
      await db.delete(execLists).where(eq(execLists.id, input.id));
      return { ok: true };
    }),

  /**
   * Play the list. Returns immediately with the run id and planned number
   * of calls; execution continues in the background — poll `runs.progress`
   * with the run id for live status. Every user runs the whole list for every
   * round using the selected test type.
   */
  run: publicQuery
    .input(
      z.object({
        id: z.number(),
        users: z.number().int().min(1).max(200).default(1),
        rounds: z.number().int().min(1).max(20).default(1),
        virtualUserIds: z.array(z.number()).max(200).default([]),
        testType: z.enum(["ramp", "concurrent", "sequential"]).default("concurrent"),
        rampDelayMs: z.number().int().min(0).max(60000).default(1000),
      }),
    )
    .mutation(async ({ input }) => {
      const profiles = input.virtualUserIds.length
        ? await getDb().select().from(virtualUsers).where(inArray(virtualUsers.id, input.virtualUserIds))
        : [];
      if (profiles.length !== input.virtualUserIds.length)
        throw new Error("One or more selected virtual users no longer exist");
      const profilesById = new Map(profiles.map((profile) => [profile.id, profile]));
      const orderedProfiles = input.virtualUserIds.map((id) => profilesById.get(id)!);
      return startExecList(input.id, input.users, input.rounds, "manual", orderedProfiles,
        undefined, { testType: input.testType, rampDelayMs: input.rampDelayMs });
    }),
});
