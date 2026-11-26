import { getDb } from "./queries/connection";
import { schedules } from "@db/schema";
import { and, eq, isNotNull, lte } from "drizzle-orm";
import { runCollection, runSingleRequest, startExecList } from "./runner";

const TICK_MS = 5_000;
const runningNow = new Set<number>();

async function tick() {
  const db = getDb();
  const now = new Date();
  let due;
  try {
    due = await db
      .select()
      .from(schedules)
      .where(
        and(
          eq(schedules.enabled, true),
          isNotNull(schedules.nextRunAt),
          lte(schedules.nextRunAt, now),
        ),
      );
  } catch (err) {
    console.error("[scheduler] query failed:", err);
    return;
  }

  for (const sched of due) {
    if (runningNow.has(sched.id)) continue;
    runningNow.add(sched.id);

    // Advance nextRunAt immediately so a long run never double-fires.
    const next = new Date(now.getTime() + sched.intervalSec * 1000);
    await db
      .update(schedules)
      .set({ lastRunAt: now, nextRunAt: next })
      .where(eq(schedules.id, sched.id));

    try {
      if (sched.targetType === "execList") {
        await startExecList(sched.targetId, 1, 1, "schedule", [], sched.id);
      } else if (sched.targetType === "collection") {
        await runCollection(sched.targetId, "schedule", sched.id);
      } else {
        await runSingleRequest(sched.targetId, "schedule", sched.id);
      }
    } catch (err) {
      console.error(`[scheduler] schedule ${sched.id} run failed:`, err);
    } finally {
      runningNow.delete(sched.id);
    }
  }
}

const globalState = globalThis as unknown as {
  __apiRelayScheduler?: { interval: ReturnType<typeof setInterval> };
};

/** Starts the in-process scheduler loop, replacing a stale dev-server interval. */
export function startScheduler() {
  if (globalState.__apiRelayScheduler) {
    clearInterval(globalState.__apiRelayScheduler.interval);
  }
  const interval = setInterval(() => {
    tick().catch((err) => console.error("[scheduler] tick error:", err));
  }, TICK_MS);
  globalState.__apiRelayScheduler = { interval };
  console.log(`[scheduler] started, tick every ${TICK_MS / 1000}s`);
}
