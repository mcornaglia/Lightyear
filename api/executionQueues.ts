export type ExecStage = {
  itemIds: number[]; mode: "parallel" | "sequential"; repeat: number; name?: string;
  // Per-stage overrides of the list's run settings; unset = the list's value.
  users?: number; rounds?: number; testType?: TestType; rampDelayMs?: number;
};

/** Default schema: every API once, one after another, in list order. */
export function defaultStages(itemIds: readonly number[]): ExecStage[] {
  return [{ itemIds: [...itemIds], mode: "sequential", repeat: 1 }];
}

/** True when the stages are just the APIs one after another with no customization, i.e. the list uses no stages. */
export function isStageless(stages: readonly ExecStage[], itemIds: readonly number[]): boolean {
  const plain = stages.every((stage) =>
    stage.mode === "sequential" && stage.repeat === 1 && !stage.name?.trim()
    && stage.users == null && stage.rounds == null && stage.testType == null && stage.rampDelayMs == null);
  const flat = stages.flatMap((stage) => stage.itemIds);
  return plain && flat.length === itemIds.length && flat.every((id, i) => id === itemIds[i]);
}

/**
 * Build one independent execution queue per simulated user. A queue is a list
 * of steps; every call in a step runs concurrently, steps run one after another.
 * Each user walks the whole schema once per round.
 */
export function buildExecutionQueues<T>(
  stages: readonly ExecStage[],
  requestsById: ReadonlyMap<number, T>,
  users: number,
  rounds: number,
  tag: (req: T, stage: ExecStage) => T = (req) => req,
): T[][][] {
  const safeUsers = Math.min(Math.max(1, users), 200);
  const safeRounds = Math.min(Math.max(1, rounds), 20);
  const steps: T[][] = [];
  for (const stage of stages) {
    const reqs = stage.itemIds.flatMap((id) => {
      const req = requestsById.get(id);
      return req ? [tag(req, stage)] : [];
    });
    if (reqs.length === 0) continue;
    for (let r = 0; r < Math.max(1, stage.repeat); r++) {
      if (stage.mode === "parallel") steps.push(reqs);
      else for (const req of reqs) steps.push([req]);
    }
  }
  return Array.from({ length: safeUsers }, () =>
    Array.from({ length: safeRounds }, () => steps).flat(),
  );
}

export type TestType = "ramp" | "concurrent" | "sequential";

/** Start entire user queues together, stagger their starts, or await each user. */
export async function executeUserQueues<T>(
  queues: T[][],
  testType: TestType,
  rampDelayMs: number,
  worker: (queue: T[], userIndex: number) => Promise<void>,
): Promise<void> {
  if (testType === "sequential") {
    for (let index = 0; index < queues.length; index++) {
      await worker(queues[index], index);
    }
    return;
  }
  await Promise.all(queues.map(async (queue, index) => {
    if (testType === "ramp" && index > 0 && rampDelayMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, index * rampDelayMs));
    }
    await worker(queue, index);
  }));
}
